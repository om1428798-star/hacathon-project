import { db } from './db.js';
import { sha256Buffer, sha256Text } from './crypto.js';

/**
 * Extracts readable text from an uploaded buffer (TXT/JSON/UTF-8 or PDF printable ASCII runs)
 */
export function extractReadableText(buffer, filename = '') {
  if (!buffer || buffer.length === 0) return '';
  const lower = filename.toLowerCase();
  const raw = buffer.toString('utf8');

  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.json') || !raw.startsWith('%PDF')) {
    return raw.replace(/\0/g, ' ').slice(0, 12000);
  }

  // Lightweight PDF text stream extractor: pull readable ASCII sequences & parenthesized PDF text literals
  const parens = [];
  const regex = /\(([^()\\]{3,140})\)/g;
  let match;
  while ((match = regex.exec(raw)) !== null && parens.length < 300) {
    const cleaned = match[1].replace(/[^\x20-\x7E]/g, ' ').trim();
    if (cleaned.length >= 3) parens.push(cleaned);
  }
  if (parens.length >= 3) {
    return parens.join(' ').slice(0, 12000);
  }

  return raw.replace(/[^\x20-\x7E\n]/g, ' ').replace(/\s+/g, ' ').slice(0, 12000);
}

/**
 * Smart OCR/NLP Parser: extracts structured compensation and company fields from offer letter text.
 */
export function parseOfferFieldsFromText(text) {
  const src = String(text || '');
  const extracted = {};

  // Offer ID pattern (prioritize VO-YYYY-XXXX before generic OFFER-prefixed codes with digits)
  const offerIdMatch =
    src.match(/\b(VO-\d{4}-\d{3,6})\b/i) ||
    src.match(/\bOFFER[-_#:]+\s*([A-Z0-9-]{4,16})\b/i);
  if (offerIdMatch) extracted.offerCode = offerIdMatch[1].trim().toUpperCase();

  // Company name
  const compMatch = src.match(/(?:Company|Organization|Employer|From)\s*[:\-]\s*([^\n\r,;]{2,60})/i);
  if (compMatch) extracted.companyName = compMatch[1].trim();

  // Role / Designation
  const roleMatch = src.match(/(?:Role|Position|Designation|Title)\s*[:\-]\s*([^\n\r,;]{2,60})/i);
  if (roleMatch) extracted.roleTitle = roleMatch[1].trim();

  // Location
  const locMatch = src.match(/(?:Location|Work Location|City)\s*[:\-]\s*([^\n\r,;]{2,40})/i);
  if (locMatch) extracted.location = locMatch[1].trim();

  // Joining Date
  const joinMatch = src.match(/(?:Joining Date|Start Date|DOJ)\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[\/\-][0-9]{1,2}[\/\-][0-9]{2,4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})/i);
  if (joinMatch) extracted.joiningDate = joinMatch[1].trim();

  // Currency amounts (supports INR/LPA/numeric)
  const parseAmount = (pattern) => {
    const m = src.match(pattern);
    if (!m) return null;
    const rawNum = Number(m[1].replace(/,/g, ''));
    if (Number.isNaN(rawNum)) return null;
    const unit = (m[2] || '').toLowerCase();
    if (unit.includes('lpa') || unit.includes('lakh')) return Math.round(rawNum * 100000);
    return Math.round(rawNum);
  };

  const ctc = parseAmount(/(?:Total\s*CTC|Annual\s*CTC|CTC|Total\s*Compensation)\s*[:\-]?\s*(?:INR|Rs\.?|₹|\$)?\s*([\d,]+(?:\.\d+)?)\s*(LPA|Lakhs?)?/i);
  const fixed = parseAmount(/(?:Fixed\s*(?:Pay|Salary|Base|Component)|Base\s*Salary)\s*[:\-]?\s*(?:INR|Rs\.?|₹|\$)?\s*([\d,]+(?:\.\d+)?)\s*(LPA|Lakhs?)?/i);
  const variable = parseAmount(/(?:Variable\s*(?:Pay|Bonus|Component)|Performance\s*Bonus)\s*[:\-]?\s*(?:INR|Rs\.?|₹|\$)?\s*([\d,]+(?:\.\d+)?)\s*(LPA|Lakhs?)?/i);

  if (ctc !== null) extracted.ctcAmount = ctc;
  if (fixed !== null) extracted.fixedAmount = fixed;
  if (variable !== null) extracted.variableAmount = variable;

  // Email mention
  const emailMatch = src.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch) extracted.detectedEmail = emailMatch[0].toLowerCase();

  return extracted;
}

/**
 * Multi-signal AI Fraud & Duplicate Risk Analyzer
 */
export function analyzeOfferRisk({
  companyName,
  roleTitle,
  ctcAmount,
  fixedAmount,
  variableAmount,
  candidateEmail,
  documentHash,
  extractedText = '',
  sourceType = 'candidate_uploaded',
}) {
  const flags = [];
  let riskScore = 0;

  const ctc = Number(ctcAmount) || 0;
  const fixed = Number(fixedAmount) || 0;
  const variable = Number(variableAmount) || 0;
  const textLower = String(extractedText || '').toLowerCase();
  const compLower = String(companyName || '').toLowerCase().trim();

  // 1. Check Organization verification & blacklist status
  const matchedOrg = db.prepare(`
    SELECT * FROM organizations WHERE lower(name) LIKE ? OR lower(domain) LIKE ? LIMIT 1
  `).get(`%${compLower}%`, `%${compLower.replace(/\s+/g, '')}%`);

  if (!matchedOrg) {
    riskScore += sourceType === 'company_issued' ? 0 : 24;
    flags.push('Employer organization is not yet registered/verified on VeriOffer.');
  } else if (matchedOrg.is_blacklisted) {
    riskScore += 55;
    flags.push(`CRITICAL: Employer "${matchedOrg.name}" is on the VeriOffer Blacklist.`);
  } else if (matchedOrg.verification_status !== 'Verified') {
    riskScore += 18;
    flags.push(`Employer "${matchedOrg.name}" verification status is "${matchedOrg.verification_status}".`);
  }

  // 2. Check Candidate blacklist status
  const matchedCand = db.prepare('SELECT id, is_blacklisted FROM users WHERE lower(email) = ?').get(String(candidateEmail || '').toLowerCase());
  if (matchedCand?.is_blacklisted) {
    riskScore += 40;
    flags.push('Candidate account has an active blacklist record requiring coordinator clearance.');
  }

  // 3. Compensation math consistency check
  const sumComp = fixed + variable;
  if (ctc <= 0 || fixed <= 0) {
    riskScore += 20;
    flags.push('Missing or non-positive CTC / Fixed salary breakdown.');
  } else if (Math.abs(sumComp - ctc) / ctc > 0.08) {
    riskScore += 28;
    flags.push(`Compensation discrepancy: Fixed (${fixed.toLocaleString()}) + Variable (${variable.toLocaleString()}) = ${sumComp.toLocaleString()} differs from stated CTC (${ctc.toLocaleString()}).`);
  }

  // 4. Suspicious variable pay ratio or extreme outlier
  if (ctc > 0 && variable / ctc > 0.55) {
    riskScore += 16;
    flags.push(`Unusually high variable pay component (${Math.round((variable / ctc) * 100)}% of CTC).`);
  }
  if (ctc > 12000000) {
    riskScore += 14;
    flags.push('Compensation exceeds typical campus/early-career threshold (> 1.2 Cr); manual verification advised.');
  }

  // 5. Fraudulent keywords / free-mail HR heuristics in document text
  const scamPatterns = [
    { re: /security deposit|registration fee|processing fee|refundable fee|pay via upi/i, msg: 'Suspicious upfront payment/deposit wording detected in offer text.', weight: 45 },
    { re: /@(gmail\.com|yahoo\.com|hotmail\.com|outlook\.com)/i, msg: 'Personal webmail address detected in offer letter instead of corporate domain.', weight: 22 },
    { re: /whatsapp only|telegram hr|no interview/i, msg: 'Unconventional communication channel / instant-offer red flag detected.', weight: 25 },
  ];
  for (const pat of scamPatterns) {
    if (pat.re.test(textLower)) {
      riskScore += pat.weight;
      flags.push(pat.msg);
    }
  }

  // 6. Duplicate Document Hash Check
  const hashDup = documentHash
    ? db.prepare('SELECT id, offer_code, company_name, candidate_email FROM offers WHERE document_hash = ? LIMIT 1').get(documentHash)
    : null;
  let duplicateOfOfferId = null;
  if (hashDup) {
    riskScore += 35;
    duplicateOfOfferId = hashDup.id;
    flags.push(`Duplicate document fingerprint detected! Matches existing offer ${hashDup.offer_code} (${hashDup.company_name}).`);
  }

  // 7. Semantic Duplicate Offer Check (same candidate + company + role)
  const semanticDup = db.prepare(`
    SELECT id, offer_code, verification_status FROM offers
    WHERE lower(candidate_email) = ? AND lower(company_name) = ? AND lower(role_title) = ? AND verification_status != 'Rejected'
    LIMIT 1
  `).get(String(candidateEmail || '').toLowerCase(), compLower, String(roleTitle || '').toLowerCase().trim());

  if (semanticDup && (!hashDup || semanticDup.id !== hashDup.id)) {
    riskScore += 22;
    if (!duplicateOfOfferId) duplicateOfOfferId = semanticDup.id;
    flags.push(`Duplicate active offer detected for same candidate, company, and role (${semanticDup.offer_code}).`);
  }

  if (flags.length === 0) {
    flags.push('No fraud anomalies detected; compensation math, domain, and fingerprint are consistent.');
    riskScore = sourceType === 'company_issued' ? 4 : 12;
  }

  riskScore = Math.min(100, Math.max(0, riskScore));

  return {
    riskScore,
    riskLevel: riskScore >= 60 ? 'High' : riskScore >= 25 ? 'Medium' : 'Low',
    flags,
    duplicateOfOfferId,
    matchedOrgId: matchedOrg ? matchedOrg.id : null,
  };
}

export function computeDocumentHash(fileBuffer, fallbackPayloadString) {
  if (fileBuffer && fileBuffer.length > 0) {
    return sha256Buffer(fileBuffer);
  }
  return sha256Text(fallbackPayloadString);
}
