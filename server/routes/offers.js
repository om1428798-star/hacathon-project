import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, VAULT_PATH, appendLedgerEntry, verifyLedgerChain, createNotification } from '../db.js';
import { signOfferPayload, encryptBuffer, decryptBuffer } from '../crypto.js';
import { extractReadableText, parseOfferFieldsFromText, analyzeOfferRisk, computeDocumentHash } from '../analyzer.js';
import { sendAlertEmail } from '../mailer.js';
import { authMiddleware, requireRole, generateOfferCode, maskName } from '../middleware/auth.js';
import { createRateLimiter, parsePagination, safeVaultPath, sanitizeFilename, upload } from '../middleware/security.js';

const verifyLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  message: 'Verification rate limit reached. Please wait a moment.',
});

export function createOffersRouter() {
  const router = Router();

  // Smart AI / OCR Preview Analyzer
  router.post('/offers/analyze-preview', authMiddleware, upload.single('file'), (req, res) => {
    const fileBuf = req.file ? req.file.buffer : null;
    const filename = req.file ? req.file.originalname : '';
    const pastedText = req.body?.rawText || '';
    const extractedText = [extractReadableText(fileBuf, filename), pastedText].filter(Boolean).join('\n');
    const parsed = parseOfferFieldsFromText(extractedText);

    const companyName = req.body?.companyName || parsed.companyName || '';
    const roleTitle = req.body?.roleTitle || parsed.roleTitle || '';
    const ctcAmount = req.body?.ctcAmount || parsed.ctcAmount || 0;
    const fixedAmount = req.body?.fixedAmount || parsed.fixedAmount || 0;
    const variableAmount = req.body?.variableAmount || parsed.variableAmount || 0;

    const docHash = computeDocumentHash(fileBuf, extractedText || `${companyName}|${roleTitle}|${ctcAmount}`);
    const analysis = analyzeOfferRisk({
      companyName,
      roleTitle,
      ctcAmount,
      fixedAmount,
      variableAmount,
      candidateEmail: req.user.email,
      documentHash: docHash,
      extractedText,
      sourceType: 'candidate_uploaded',
    });

    res.json({
      documentHash: docHash,
      extractedTextPreview: extractedText.slice(0, 600),
      ocrExtracted: parsed,
      analysis,
    });
  });

  // Candidate Uploads Offer Letter
  router.post('/offers/upload', authMiddleware, requireRole('candidate'), upload.single('file'), (req, res) => {
    try {
      if (req.user.is_blacklisted) {
        return res.status(403).json({ error: 'Your account is currently flagged on the blacklist. Submit an appeal before uploading new offers.' });
      }
      const { companyName, roleTitle, location, ctcAmount, fixedAmount, variableAmount, joiningDate, expiryDate, rawText, offerCodeInput } = req.body || {};
      const fileBuf = req.file ? req.file.buffer : null;
      const filename = req.file ? req.file.originalname : 'Pasted_Offer_Letter.txt';
      const textContent = [extractReadableText(fileBuf, filename), rawText || ''].filter(Boolean).join('\n');
      const parsed = parseOfferFieldsFromText(textContent);

      const finalCompany = (companyName || parsed.companyName || '').trim();
      const finalRole = (roleTitle || parsed.roleTitle || '').trim();
      const finalCtc = Number(ctcAmount || parsed.ctcAmount || 0);
      const finalFixed = Number(fixedAmount || parsed.fixedAmount || 0);
      const finalVar = Number(variableAmount ?? parsed.variableAmount ?? 0);

      if (!finalCompany || !finalRole || !Number.isFinite(finalCtc) || finalCtc <= 0) {
        return res.status(400).json({ error: 'Company name, role title, and valid CTC amount are required (or detectable via OCR).' });
      }
      if (!Number.isFinite(finalFixed) || finalFixed < 0 || !Number.isFinite(finalVar) || finalVar < 0) {
        return res.status(400).json({ error: 'Fixed and variable amounts must be valid non-negative numbers.' });
      }

      const docHash = computeDocumentHash(fileBuf, textContent || `${req.user.email}|${finalCompany}|${finalRole}|${finalCtc}|${Date.now()}`);
      const analysis = analyzeOfferRisk({
        companyName: finalCompany,
        roleTitle: finalRole,
        ctcAmount: finalCtc,
        fixedAmount: finalFixed,
        variableAmount: finalVar,
        candidateEmail: req.user.email,
        documentHash: docHash,
        extractedText: textContent,
        sourceType: 'candidate_uploaded',
      });

      const offerCode = (offerCodeInput && /^VO-\d{4}-\d+$/i.test(offerCodeInput.trim()))
        ? offerCodeInput.trim().toUpperCase()
        : generateOfferCode();

      const safeFileRef = `${offerCode}_${Date.now()}.enc`;
      const bufferToEncrypt = fileBuf && fileBuf.length > 0 ? fileBuf : Buffer.from(textContent || `${finalCompany} - ${finalRole} - CTC ${finalCtc}`, 'utf8');
      fs.writeFileSync(safeVaultPath(VAULT_PATH, safeFileRef), encryptBuffer(bufferToEncrypt));

      const autoStatus = analysis.riskScore >= 75 ? 'Rejected' : 'Pending Verification';

      const insertRes = db.prepare(`
        INSERT INTO offers (
          offer_code, candidate_id, candidate_email, candidate_name, company_id, company_name,
          role_title, location, ctc_amount, fixed_amount, variable_amount, joining_date, expiry_date,
          source_type, verification_status, offer_status, document_hash, encrypted_file_path,
          original_filename, extracted_text, ai_risk_score, ai_flags_json, ocr_extracted_json,
          duplicate_of_offer_id, verification_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate_uploaded', ?, 'Offered', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        offerCode,
        req.user.id,
        req.user.email,
        req.user.full_name,
        analysis.matchedOrgId,
        finalCompany,
        finalRole,
        location || parsed.location || 'India / Hybrid',
        finalCtc,
        finalFixed,
        finalVar,
        joiningDate || parsed.joiningDate || '2027-01-15',
        expiryDate || '2026-12-31',
        autoStatus,
        docHash,
        safeFileRef,
        filename,
        textContent.slice(0, 4000),
        analysis.riskScore,
        JSON.stringify(analysis.flags),
        JSON.stringify(parsed),
        analysis.duplicateOfOfferId,
        autoStatus === 'Rejected' ? 'Auto-rejected by AI Fraud Engine due to critical risk flags.' : 'Pending HR/Admin verification.'
      );

      const newOfferId = Number(insertRes.lastInsertRowid);

      appendLedgerEntry({
        offerId: newOfferId,
        offerCode,
        actorUserId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role,
        action: autoStatus === 'Rejected' ? 'OFFER_AUTO_FLAGGED' : 'OFFER_UPLOADED',
        details: `Candidate uploaded ${offerCode} (${finalCompany} - ${finalRole}). AI Risk Score: ${analysis.riskScore}/100. Hash: ${docHash.slice(0, 12)}...`,
      });

      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
      for (const adm of admins) {
        createNotification(adm.id, 'verification_queue', 'Offer Submitted for Verification', `${req.user.full_name} uploaded ${offerCode} (${finalCompany}) — Risk Score ${analysis.riskScore}/100.`);
      }
      if (analysis.matchedOrgId) {
        const orgHrs = db.prepare('SELECT id FROM users WHERE organization_id = ?').all(analysis.matchedOrgId);
        for (const hr of orgHrs) {
          createNotification(hr.id, 'verification_queue', 'Candidate Uploaded Company Offer', `${req.user.full_name} submitted ${offerCode} claiming an offer from your organization.`);
        }
      }

      const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(newOfferId);
      res.status(201).json({ offer, analysis });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to upload offer.' });
    }
  });

  // HR / Company Issues Official Offer
  router.post('/offers/issue', authMiddleware, requireRole('hr', 'company'), (req, res) => {
    try {
      if (req.user.is_blacklisted) {
        return res.status(403).json({ error: 'Blacklisted accounts cannot issue offers.' });
      }
      const org = req.user.organization_id
        ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.user.organization_id)
        : null;

      if (!org) {
        return res.status(400).json({ error: 'Your account is not linked to a registered organization.' });
      }
      if (org.is_blacklisted) {
        return res.status(403).json({ error: 'Your organization is currently blacklisted.' });
      }

      const { candidateEmail, candidateName, roleTitle, location, ctcAmount, fixedAmount, variableAmount, joiningDate, expiryDate, notes } = req.body || {};
      if (!candidateEmail || !roleTitle || !ctcAmount || !fixedAmount) {
        return res.status(400).json({ error: 'Candidate email, role title, CTC, and fixed pay are required.' });
      }

      const ctc = Number(ctcAmount);
      const fixed = Number(fixedAmount);
      const variable = Number(variableAmount || 0);
      if (!Number.isFinite(ctc) || ctc <= 0 || !Number.isFinite(fixed) || fixed <= 0 || !Number.isFinite(variable) || variable < 0) {
        return res.status(400).json({ error: 'CTC and fixed pay must be positive numbers, and variable pay must be non-negative.' });
      }

      const cleanCandEmail = String(candidateEmail).trim().toLowerCase();
      const candidate = db.prepare("SELECT * FROM users WHERE lower(email) = ? AND role = 'candidate'").get(cleanCandEmail);
      const offerCode = generateOfferCode();

      const canonicalDoc = `OFFICIAL OFFERTRUST LETTER\nOffer ID: ${offerCode}\nCompany: ${org.name} (${org.domain})\nCandidate: ${candidateName || candidate?.full_name || cleanCandEmail} (${cleanCandEmail})\nRole: ${roleTitle}\nLocation: ${location || 'Bengaluru'}\nTotal CTC: INR ${ctc}\nFixed Pay: INR ${fixed}\nVariable Pay: INR ${variable}\nJoining Date: ${joiningDate || '2027-02-01'}\nIssued By: ${req.user.full_name} (${req.user.email})`;

      const docBuf = Buffer.from(canonicalDoc, 'utf8');
      const docHash = computeDocumentHash(docBuf, canonicalDoc);
      const sig = signOfferPayload({
        offerCode,
        companyName: org.name,
        candidateEmail: cleanCandEmail,
        roleTitle,
        ctcAmount: ctc,
        fixedAmount: fixed,
        variableAmount: variable,
        documentHash: docHash,
      });

      const analysis = analyzeOfferRisk({
        companyName: org.name,
        roleTitle,
        ctcAmount: ctc,
        fixedAmount: fixed,
        variableAmount: variable,
        candidateEmail: cleanCandEmail,
        documentHash: docHash,
        extractedText: canonicalDoc,
        sourceType: 'company_issued',
      });

      const safeFileRef = `${offerCode}_official.enc`;
      fs.writeFileSync(safeVaultPath(VAULT_PATH, safeFileRef), encryptBuffer(docBuf));

      const verStatus = org.verification_status === 'Verified' ? 'Verified' : 'Pending Verification';

      const insertRes = db.prepare(`
        INSERT INTO offers (
          offer_code, candidate_id, candidate_email, candidate_name, company_id, company_name,
          issued_by_user_id, role_title, location, ctc_amount, fixed_amount, variable_amount,
          joining_date, expiry_date, source_type, verification_status, offer_status,
          document_hash, encrypted_file_path, original_filename, extracted_text,
          digital_signature, ai_risk_score, ai_flags_json, ocr_extracted_json,
          duplicate_of_offer_id, verification_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'company_issued', ?, 'Offered', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        offerCode,
        candidate ? candidate.id : null,
        cleanCandEmail,
        candidate ? candidate.full_name : (candidateName || cleanCandEmail.split('@')[0]),
        org.id,
        org.name,
        req.user.id,
        roleTitle.trim(),
        location || 'Bengaluru / Hybrid',
        ctc,
        fixed,
        variable,
        joiningDate || '2027-02-01',
        expiryDate || '2026-12-31',
        verStatus,
        docHash,
        safeFileRef,
        `${org.name.replace(/\s+/g, '_')}_${offerCode}.txt`,
        canonicalDoc,
        sig,
        analysis.riskScore,
        JSON.stringify(analysis.flags),
        JSON.stringify({ companyName: org.name, roleTitle, ctcAmount: ctc, fixedAmount: fixed, variableAmount: variable }),
        analysis.duplicateOfOfferId,
        notes || (verStatus === 'Verified' ? 'Digitally signed and issued by verified organization.' : 'Issued while organization verification is pending.')
      );

      const newOfferId = Number(insertRes.lastInsertRowid);

      appendLedgerEntry({
        offerId: newOfferId,
        offerCode,
        actorUserId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role,
        action: 'OFFER_ISSUED',
        details: `Issued official offer ${offerCode} for ${cleanCandEmail} (${roleTitle}, CTC INR ${ctc.toLocaleString()}). Status: ${verStatus}.`,
      });

      if (candidate) {
        createNotification(candidate.id, 'offer_issued', 'New Official Offer Released', `${org.name} issued official offer ${offerCode} for ${roleTitle}.`);
      }
      if (cleanCandEmail.includes('@') && !cleanCandEmail.endsWith('.test')) {
        sendAlertEmail({
          to: cleanCandEmail,
          subject: `OfferTrust: Official Offer ${offerCode} from ${org.name}`,
          heading: `New Official Offer Released (${offerCode})`,
          bodyText: `${org.name} has issued a digitally signed offer for the role of ${roleTitle} (CTC: INR ${ctc.toLocaleString('en-IN')}). Sign in to OfferTrust to view and track your offer.`,
        }).catch(() => {});
      }

      const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(newOfferId);
      res.status(201).json({ offer, analysis });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Failed to issue offer.' });
    }
  });

  // List Offers (RBAC filtered + optional pagination)
  router.get('/offers', authMiddleware, (req, res) => {
    const { limit, offset } = parsePagination(req.query, 100, 200);
    let rows = [];
    if (req.user.role === 'admin') {
      rows = db.prepare('SELECT * FROM offers ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset);
    } else if (req.user.role === 'candidate') {
      rows = db.prepare('SELECT * FROM offers WHERE candidate_id = ? OR lower(candidate_email) = ? ORDER BY id DESC LIMIT ? OFFSET ?').all(
        req.user.id,
        req.user.email.toLowerCase(),
        limit,
        offset
      );
    } else {
      const org = req.user.organization_id ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.user.organization_id) : null;
      if (org) {
        rows = db.prepare(`
          SELECT * FROM offers
          WHERE company_id = ? OR lower(company_name) LIKE ? OR issued_by_user_id = ?
          ORDER BY id DESC LIMIT ? OFFSET ?
        `).all(org.id, `%${org.name.toLowerCase()}%`, req.user.id, limit, offset);
      } else {
        rows = db.prepare('SELECT * FROM offers WHERE issued_by_user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?').all(req.user.id, limit, offset);
      }
    }
    res.json({ offers: rows, pagination: { limit, offset, count: rows.length } });
  });

  // Verify or Reject Candidate-Submitted Offer (HR or Admin)
  router.patch('/offers/:id/verify', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found.' });

    if (req.user.role !== 'admin') {
      const org = req.user.organization_id ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.user.organization_id) : null;
      const ownsOrg = org && (offer.company_id === org.id || offer.company_name.toLowerCase().includes(org.name.toLowerCase()));
      if (!ownsOrg) {
        return res.status(403).json({ error: 'You can only verify offers belonging to your organization.' });
      }
      if (org.verification_status !== 'Verified') {
        return res.status(403).json({ error: 'Your organization must be verified by an Admin before verifying offers.' });
      }
    }

    const { verificationStatus, notes } = req.body || {};
    if (!['Verified', 'Rejected', 'Expired', 'Pending Verification'].includes(verificationStatus)) {
      return res.status(400).json({ error: 'Invalid verification status.' });
    }

    const sig = verificationStatus === 'Verified'
      ? signOfferPayload({
          offerCode: offer.offer_code,
          companyName: offer.company_name,
          candidateEmail: offer.candidate_email,
          roleTitle: offer.role_title,
          ctcAmount: offer.ctc_amount,
          fixedAmount: offer.fixed_amount,
          variableAmount: offer.variable_amount,
          documentHash: offer.document_hash,
        })
      : offer.digital_signature;

    db.prepare(`
      UPDATE offers
      SET verification_status = ?, verification_notes = ?, digital_signature = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(verificationStatus, notes || offer.verification_notes, sig, offer.id);

    appendLedgerEntry({
      offerId: offer.id,
      offerCode: offer.offer_code,
      actorUserId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role,
      action: `OFFER_${verificationStatus.toUpperCase().replace(/\s+/g, '_')}`,
      details: `${req.user.full_name} marked ${offer.offer_code} as ${verificationStatus}. Reason: ${notes || 'Standard verification check'}`,
    });

    if (offer.candidate_id) {
      createNotification(
        offer.candidate_id,
        verificationStatus === 'Verified' ? 'offer_verified' : 'offer_rejected',
        `Offer ${offer.offer_code} ${verificationStatus}`,
        `Your offer from ${offer.company_name} was marked "${verificationStatus}". ${notes || ''}`
      );
    }

    res.json({ offer: db.prepare('SELECT * FROM offers WHERE id = ?').get(offer.id) });
  });

  // Update Offer Lifecycle Status (Offered, Accepted, Declined, Withdrawn, Joined)
  router.patch('/offers/:id/status', authMiddleware, (req, res) => {
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found.' });

    const { offerStatus } = req.body || {};
    if (!['Offered', 'Accepted', 'Declined', 'Withdrawn', 'Joined'].includes(offerStatus)) {
      return res.status(400).json({ error: 'Invalid offer status.' });
    }

    const isCand = req.user.role === 'candidate' && (offer.candidate_id === req.user.id || offer.candidate_email.toLowerCase() === req.user.email.toLowerCase());
    const isIssuer = (req.user.role === 'hr' || req.user.role === 'company') && (offer.company_id === req.user.organization_id || offer.issued_by_user_id === req.user.id);
    if (!isCand && !isIssuer && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized to update this offer status.' });
    }

    if (isCand && offerStatus === 'Withdrawn') {
      return res.status(403).json({ error: 'Only the issuing company/HR or Admin can mark an offer Withdrawn.' });
    }

    db.prepare("UPDATE offers SET offer_status = ?, updated_at = datetime('now') WHERE id = ?").run(offerStatus, offer.id);

    appendLedgerEntry({
      offerId: offer.id,
      offerCode: offer.offer_code,
      actorUserId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role,
      action: 'OFFER_STATUS_CHANGED',
      details: `${req.user.full_name} changed offer ${offer.offer_code} status from ${offer.offer_status} to ${offerStatus}.`,
    });

    if (isCand && offer.issued_by_user_id) {
      createNotification(offer.issued_by_user_id, 'status_update', `Offer ${offer.offer_code} ${offerStatus}`, `${req.user.full_name} updated ${offer.offer_code} status to ${offerStatus}.`);
    } else if (!isCand && offer.candidate_id) {
      createNotification(offer.candidate_id, 'status_update', `Offer ${offer.offer_code} ${offerStatus}`, `${offer.company_name} updated ${offer.offer_code} status to ${offerStatus}.`);
    }

    res.json({ offer: db.prepare('SELECT * FROM offers WHERE id = ?').get(offer.id) });
  });

  // Download decrypted offer document from vault
  router.get('/offers/:id/document', authMiddleware, (req, res) => {
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found.' });

    const allowed =
      req.user.role === 'admin' ||
      offer.candidate_id === req.user.id ||
      offer.candidate_email.toLowerCase() === req.user.email.toLowerCase() ||
      (req.user.organization_id && offer.company_id === req.user.organization_id);

    if (!allowed) return res.status(403).json({ error: 'Unauthorized document access.' });

    if (!offer.encrypted_file_path) {
      return res.type('text/plain').send(`OfferTrust Certified Summary\nOffer Code: ${offer.offer_code}\nCompany: ${offer.company_name}\nRole: ${offer.role_title}\nCTC: ${offer.ctc_amount}`);
    }
    const fullPath = safeVaultPath(VAULT_PATH, offer.encrypted_file_path);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Encrypted document file missing from vault.' });
    }
    const decrypted = decryptBuffer(fs.readFileSync(fullPath));
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(offer.original_filename, `${offer.offer_code}.txt`)}"`);
    res.send(decrypted);
  });

  // Offer-specific audit trail (RBAC gated)
  router.get('/offers/:id/audit', authMiddleware, (req, res) => {
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found.' });
    const allowed =
      req.user.role === 'admin' ||
      offer.candidate_id === req.user.id ||
      offer.candidate_email.toLowerCase() === req.user.email.toLowerCase() ||
      (req.user.organization_id && offer.company_id === req.user.organization_id);
    if (!allowed) return res.status(403).json({ error: 'Not authorized to inspect this offer audit trail.' });

    const entries = db.prepare('SELECT * FROM audit_ledger WHERE offer_id = ? OR offer_code = ? ORDER BY id ASC').all(offer.id, offer.offer_code);
    res.json({ entries, chainStatus: verifyLedgerChain() });
  });

  // Public / Instant Offer Verifier (Masks PII!)
  router.get('/verify/:query', verifyLimiter, (req, res) => {
    const q = String(req.params.query || '').trim();
    const offer = db.prepare(`
      SELECT o.*, org.verification_status AS org_verification_status, org.domain AS org_domain, org.is_blacklisted AS org_blacklisted
      FROM offers o
      LEFT JOIN organizations org ON org.id = o.company_id
      WHERE upper(o.offer_code) = upper(?) OR lower(o.document_hash) = lower(?)
      LIMIT 1
    `).get(q, q);

    if (!offer) {
      return res.status(404).json({ verified: false, error: 'No offer record found matching this Offer ID or Document SHA-256 Hash.' });
    }

    let signatureValid = false;
    if (offer.digital_signature) {
      const expected = signOfferPayload({
        offerCode: offer.offer_code,
        companyName: offer.company_name,
        candidateEmail: offer.candidate_email,
        roleTitle: offer.role_title,
        ctcAmount: offer.ctc_amount,
        fixedAmount: offer.fixed_amount,
        variableAmount: offer.variable_amount,
        documentHash: offer.document_hash,
      });
      signatureValid = expected === offer.digital_signature;
    }

    const auditCount = db.prepare('SELECT COUNT(*) AS cnt FROM audit_ledger WHERE offer_id = ? OR offer_code = ?').get(offer.id, offer.offer_code).cnt;

    res.json({
      verified: offer.verification_status === 'Verified' && signatureValid && !offer.org_blacklisted,
      offerCode: offer.offer_code,
      verificationStatus: offer.verification_status,
      offerStatus: offer.offer_status,
      companyName: offer.company_name,
      orgVerificationStatus: offer.org_verification_status || 'Unregistered',
      orgBlacklisted: Boolean(offer.org_blacklisted),
      roleTitle: offer.role_title,
      candidateMasked: maskName(offer.candidate_name),
      sourceType: offer.source_type,
      documentHash: offer.document_hash,
      signatureValid,
      aiRiskScore: offer.ai_risk_score,
      auditEntryCount: auditCount,
      ledgerIntegrity: verifyLedgerChain(),
      issuedAt: offer.created_at,
    });
  });

  return router;
}
