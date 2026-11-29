import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offertrust-analyzer-test-'));
process.env.VERIOFFER_DATA_DIR = tempDir;

const { db, initDatabase } = await import('../server/db.js');
const { extractReadableText, parseOfferFieldsFromText, analyzeOfferRisk, computeDocumentHash } = await import('../server/analyzer.js');

describe('OCR Parser & AI Fraud Risk Engine', () => {
  before(() => {
    initDatabase();
  });

  it('extracts structured fields from offer text including LPA conversion', () => {
    const sample = `OFFICIAL OFFER LETTER
Offer ID: VO-2026-9911
Company: TechCorp Solutions Pvt Ltd
Role: Cloud Security Engineer
Location: Bengaluru
Total CTC: 26 LPA
Fixed Pay: 22 LPA
Variable Pay: 4 LPA
Joining Date: 2027-02-10
Contact: hr@techcorp.io`;

    const parsed = parseOfferFieldsFromText(sample);
    assert.equal(parsed.offerCode, 'VO-2026-9911');
    assert.equal(parsed.companyName, 'TechCorp Solutions Pvt Ltd');
    assert.equal(parsed.roleTitle, 'Cloud Security Engineer');
    assert.equal(parsed.location, 'Bengaluru');
    assert.equal(parsed.ctcAmount, 2600000);
    assert.equal(parsed.fixedAmount, 2200000);
    assert.equal(parsed.variableAmount, 400000);
    assert.equal(parsed.joiningDate, '2027-02-10');
    assert.equal(parsed.detectedEmail, 'hr@techcorp.io');
  });

  it('extracts readable text from TXT and PDF-like streams', () => {
    const txt = extractReadableText(Buffer.from('Company: FinScale Labs\nTotal CTC: 2800000', 'utf8'), 'offer.txt');
    assert.match(txt, /FinScale Labs/);

    const pdfLike = Buffer.from('%PDF-1.4\n(Company: FinScale Labs) Tj (Role: ML Engineer) Tj (Total CTC: 2800000) Tj', 'utf8');
    const pdfText = extractReadableText(pdfLike, 'offer.pdf');
    assert.match(pdfText, /FinScale Labs/);
    assert.match(pdfText, /ML Engineer/);
  });

  it('scores clean verified-employer offers low risk and scam offers high risk', () => {
    const clean = analyzeOfferRisk({
      companyName: 'TechCorp Solutions Pvt Ltd',
      roleTitle: 'Platform Engineer',
      ctcAmount: 2400000,
      fixedAmount: 2000000,
      variableAmount: 400000,
      candidateEmail: 'new.candidate@campus.edu',
      documentHash: computeDocumentHash(null, 'unique-clean-doc-hash-1'),
      extractedText: 'Official offer from hr@techcorp.io',
      sourceType: 'company_issued',
    });
    assert.equal(clean.riskLevel, 'Low');
    assert.ok(clean.riskScore < 25);

    const scam = analyzeOfferRisk({
      companyName: 'Apex Global Staffing',
      roleTitle: 'Instant Remote Architect',
      ctcAmount: 4800000,
      fixedAmount: 3000000,
      variableAmount: 500000,
      candidateEmail: 'fake.candidate@mail.test',
      documentHash: computeDocumentHash(null, 'unique-scam-doc-hash-2'),
      extractedText: 'Please pay INR 12000 refundable registration fee via UPI. Contact scamhr@gmail.com WhatsApp only.',
      sourceType: 'candidate_uploaded',
    });
    assert.equal(scam.riskLevel, 'High');
    assert.ok(scam.riskScore >= 75);
    assert.ok(scam.flags.some((f) => f.toLowerCase().includes('blacklist')));
    assert.ok(scam.flags.some((f) => f.toLowerCase().includes('upfront payment')));
  });

  it('detects duplicate document fingerprints matching seeded offers', () => {
    const seeded = db.prepare('SELECT id, document_hash FROM offers LIMIT 1').get();
    const res = analyzeOfferRisk({
      companyName: 'TechCorp Solutions Pvt Ltd',
      roleTitle: 'Another Role',
      ctcAmount: 2400000,
      fixedAmount: 2000000,
      variableAmount: 400000,
      candidateEmail: 'other@campus.edu',
      documentHash: seeded.document_hash,
      extractedText: '',
      sourceType: 'candidate_uploaded',
    });
    assert.equal(res.duplicateOfOfferId, seeded.id);
    assert.ok(res.flags.some((f) => f.toLowerCase().includes('duplicate document fingerprint')));
  });
});
