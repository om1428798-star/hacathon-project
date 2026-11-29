import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, sha256Text, signOfferPayload } from './crypto.js';

const DATA_DIR = process.env.VERIOFFER_DATA_DIR
  ? path.resolve(process.env.VERIOFFER_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const VAULT_DIR = path.join(DATA_DIR, 'vault');
fs.mkdirSync(VAULT_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'verioffer.db');
export const VAULT_PATH = VAULT_DIR;

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      domain TEXT NOT NULL UNIQUE,
      registration_number TEXT NOT NULL,
      industry TEXT NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'Pending',
      is_blacklisted INTEGER NOT NULL DEFAULT 0,
      verified_by INTEGER,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('candidate', 'hr', 'company', 'admin')),
      organization_id INTEGER REFERENCES organizations(id),
      candidate_code TEXT,
      phone TEXT,
      title_or_campus TEXT,
      gender TEXT,
      profession TEXT,
      bio TEXT,
      credential_doc_path TEXT,
      credential_doc_name TEXT,
      credential_doc_hash TEXT,
      email_verified INTEGER NOT NULL DEFAULT 0,
      consent_allow_offer_check INTEGER NOT NULL DEFAULT 1,
      consent_allow_comp_details INTEGER NOT NULL DEFAULT 0,
      is_blacklisted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      offer_code TEXT NOT NULL UNIQUE,
      candidate_id INTEGER REFERENCES users(id),
      candidate_email TEXT NOT NULL,
      candidate_name TEXT NOT NULL,
      company_id INTEGER REFERENCES organizations(id),
      company_name TEXT NOT NULL,
      issued_by_user_id INTEGER REFERENCES users(id),
      role_title TEXT NOT NULL,
      location TEXT DEFAULT 'Bengaluru / Hybrid',
      ctc_amount REAL NOT NULL,
      fixed_amount REAL NOT NULL,
      variable_amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'INR',
      joining_date TEXT,
      expiry_date TEXT,
      source_type TEXT NOT NULL CHECK (source_type IN ('company_issued', 'candidate_uploaded')),
      verification_status TEXT NOT NULL DEFAULT 'Pending Verification' CHECK (verification_status IN ('Verified', 'Pending Verification', 'Rejected', 'Expired')),
      offer_status TEXT NOT NULL DEFAULT 'Offered' CHECK (offer_status IN ('Offered', 'Accepted', 'Declined', 'Withdrawn', 'Joined')),
      document_hash TEXT NOT NULL,
      encrypted_file_path TEXT,
      original_filename TEXT,
      extracted_text TEXT,
      digital_signature TEXT,
      ai_risk_score INTEGER NOT NULL DEFAULT 0,
      ai_flags_json TEXT NOT NULL DEFAULT '[]',
      ocr_extracted_json TEXT NOT NULL DEFAULT '{}',
      duplicate_of_offer_id INTEGER REFERENCES offers(id),
      verification_notes TEXT,
      share_comp_consent INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      offer_id INTEGER REFERENCES offers(id),
      offer_code TEXT,
      actor_user_id INTEGER REFERENCES users(id),
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      entry_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS consent_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL REFERENCES users(id),
      hr_user_id INTEGER NOT NULL REFERENCES users(id),
      hr_name TEXT NOT NULL,
      hr_org_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Denied', 'Logged')),
      purpose TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      responded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS fraud_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_code TEXT NOT NULL UNIQUE,
      reporter_user_id INTEGER NOT NULL REFERENCES users(id),
      reporter_name TEXT NOT NULL,
      reporter_role TEXT NOT NULL,
      target_type TEXT NOT NULL CHECK (target_type IN ('offer', 'user', 'organization')),
      target_id INTEGER,
      target_label TEXT NOT NULL,
      offer_code TEXT,
      reason_category TEXT NOT NULL,
      description TEXT NOT NULL,
      evidence_hash TEXT,
      evidence_notes TEXT,
      status TEXT NOT NULL DEFAULT 'Reported' CHECK (status IN ('Reported', 'Under Investigation', 'Verified Fraud', 'Dismissed')),
      admin_decision_reason TEXT,
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS blacklist_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('user', 'organization')),
      entity_id INTEGER NOT NULL,
      entity_label TEXT NOT NULL,
      entity_identifier TEXT NOT NULL,
      fraud_report_id INTEGER REFERENCES fraud_reports(id),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Under Appeal', 'Reinstated')),
      appeal_text TEXT,
      appeal_submitted_at TEXT,
      appeal_decision_reason TEXT,
      decided_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recruitments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER REFERENCES organizations(id),
      company_name TEXT NOT NULL,
      posted_by_user_id INTEGER REFERENCES users(id),
      title TEXT NOT NULL,
      profession TEXT NOT NULL,
      job_type TEXT NOT NULL DEFAULT 'Full-Time' CHECK (job_type IN ('Full-Time', 'Freelance', 'Internship', 'Contract')),
      location TEXT NOT NULL DEFAULT 'Remote / Hybrid',
      comp_range TEXT NOT NULL,
      description TEXT NOT NULL,
      skills_csv TEXT DEFAULT '',
      banner_theme TEXT NOT NULL DEFAULT 'indigo',
      banner_image_url TEXT,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Closed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS job_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recruitment_id INTEGER NOT NULL REFERENCES recruitments(id),
      candidate_id INTEGER NOT NULL REFERENCES users(id),
      company_id INTEGER REFERENCES organizations(id),
      company_name TEXT NOT NULL,
      profession TEXT NOT NULL,
      applicant_name TEXT NOT NULL,
      applicant_email TEXT NOT NULL,
      applicant_phone TEXT,
      applicant_gender TEXT,
      applicant_description TEXT,
      resume_path TEXT,
      resume_filename TEXT,
      resume_hash TEXT,
      status TEXT NOT NULL DEFAULT 'Pending Review' CHECK (status IN ('Pending Review', 'Shortlisted / Contacted', 'Rejected')),
      hr_message TEXT,
      reviewed_by_hr_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(recruitment_id, candidate_id)
    );
  `);

  const alterCols = [
    'ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1;',
    'ALTER TABLE users ADD COLUMN gender TEXT;',
    'ALTER TABLE users ADD COLUMN profession TEXT;',
    'ALTER TABLE users ADD COLUMN bio TEXT;',
    'ALTER TABLE users ADD COLUMN credential_doc_path TEXT;',
    'ALTER TABLE users ADD COLUMN credential_doc_name TEXT;',
    'ALTER TABLE users ADD COLUMN credential_doc_hash TEXT;',
    'ALTER TABLE email_otps ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;',
  ];
  for (const stmt of alterCols) {
    try {
      db.exec(stmt);
    } catch {
      // Column already exists
    }
  }

  // Performance indexes for frequent queries & foreign-key lookups
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email));
    CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
    CREATE INDEX IF NOT EXISTS idx_users_candidate_code ON users(lower(candidate_code));
    CREATE INDEX IF NOT EXISTS idx_users_org ON users(organization_id);

    CREATE INDEX IF NOT EXISTS idx_offers_code_upper ON offers(upper(offer_code));
    CREATE INDEX IF NOT EXISTS idx_offers_candidate ON offers(candidate_id, lower(candidate_email));
    CREATE INDEX IF NOT EXISTS idx_offers_company ON offers(company_id, verification_status);
    CREATE INDEX IF NOT EXISTS idx_offers_hash ON offers(document_hash);
    CREATE INDEX IF NOT EXISTS idx_offers_status ON offers(verification_status, offer_status);

    CREATE INDEX IF NOT EXISTS idx_ledger_offer ON audit_ledger(offer_id, offer_code);
    CREATE INDEX IF NOT EXISTS idx_ledger_actor ON audit_ledger(actor_user_id);

    CREATE INDEX IF NOT EXISTS idx_consent_lookup ON consent_requests(candidate_id, hr_user_id);
    CREATE INDEX IF NOT EXISTS idx_fraud_reporter ON fraud_reports(reporter_user_id, status);
    CREATE INDEX IF NOT EXISTS idx_blacklist_entity ON blacklist_entries(entity_type, entity_id, status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_email_otps_lookup ON email_otps(lower(email), verified);
    CREATE INDEX IF NOT EXISTS idx_recruitments_status ON recruitments(status, company_id);
    CREATE INDEX IF NOT EXISTS idx_applications_cand ON job_applications(candidate_id);
    CREATE INDEX IF NOT EXISTS idx_applications_company ON job_applications(company_id);
  `);

  seedIfEmpty();
}

export function appendLedgerEntry({ offerId = null, offerCode = null, actorUserId = null, actorName, actorRole, action, details }) {
  const last = db.prepare('SELECT entry_hash FROM audit_ledger ORDER BY id DESC LIMIT 1').get();
  const prevHash = last ? last.entry_hash : '0'.repeat(64);
  const createdAt = new Date().toISOString();
  const payload = `${prevHash}|${offerId ?? ''}|${offerCode ?? ''}|${actorUserId ?? ''}|${action}|${details}|${createdAt}`;
  const entryHash = sha256Text(payload);

  db.prepare(`
    INSERT INTO audit_ledger (offer_id, offer_code, actor_user_id, actor_name, actor_role, action, details, prev_hash, entry_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(offerId, offerCode, actorUserId, actorName, actorRole, action, details, prevHash, entryHash, createdAt);

  return { prevHash, entryHash, createdAt };
}

export function verifyLedgerChain() {
  const rows = db.prepare('SELECT * FROM audit_ledger ORDER BY id ASC').all();
  let expectedPrev = '0'.repeat(64);
  for (const row of rows) {
    if (row.prev_hash !== expectedPrev) {
      return { valid: false, totalEntries: rows.length, brokenAtId: row.id };
    }
    const payload = `${row.prev_hash}|${row.offer_id ?? ''}|${row.offer_code ?? ''}|${row.actor_user_id ?? ''}|${row.action}|${row.details}|${row.created_at}`;
    const recomputed = sha256Text(payload);
    if (recomputed !== row.entry_hash) {
      return { valid: false, totalEntries: rows.length, brokenAtId: row.id };
    }
    expectedPrev = row.entry_hash;
  }
  return { valid: true, totalEntries: rows.length, latestHash: expectedPrev };
}

export function createNotification(userId, type, title, message) {
  if (!userId) return;
  db.prepare(`
    INSERT INTO notifications (user_id, type, title, message)
    VALUES (?, ?, ?, ?)
  `).run(userId, type, title, message);
}

function seedIfEmpty() {
  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount > 0) return;

  // Seed organizations
  const orgInsert = db.prepare(`
    INSERT INTO organizations (name, domain, registration_number, industry, verification_status, is_blacklisted, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const techCorp = orgInsert.run('TechCorp Solutions Pvt Ltd', 'techcorp.io', 'CIN-U72900KA2019PTC123456', 'Cloud & Enterprise SaaS', 'Verified', 0, '2026-08-15T10:00:00Z');
  const finScale = orgInsert.run('FinScale Labs', 'finscale.com', 'CIN-U67190MH2020PTC654321', 'FinTech & Payments', 'Verified', 0, '2026-09-02T11:30:00Z');
  const cloudNova = orgInsert.run('CloudNova AI', 'cloudnova.ai', 'CIN-U72200DL2024PTC998877', 'Applied AI', 'Pending', 0, null);
  const shadyStaffing = orgInsert.run('Apex Global Staffing (Flagged)', 'apexglobal-jobs.xyz', 'UNVERIFIED-9901', 'Recruiting Agency', 'Rejected', 1, null);

  const demoPass = hashPassword('Demo@1234');

  // Seed users (demo accounts pre-verified)
  const userInsert = db.prepare(`
    INSERT INTO users (email, password_hash, full_name, role, organization_id, candidate_code, phone, title_or_campus, gender, profession, bio, email_verified, consent_allow_offer_check, consent_allow_comp_details, is_blacklisted)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const adminUser = userInsert.run('admin@verioffer.edu', demoPass, 'Dr. Meera Nair', 'admin', null, null, '+91-98000-00001', 'Chief Placement Coordinator', 'Female', 'Placement Administration', 'Oversees verified recruitment compliance and fraud adjudication.', 1, 1, 0, 0);
  const candAarav = userInsert.run('aarav@campus.edu', demoPass, 'Aarav Sharma', 'candidate', null, 'CAND-2026-101', '+91-98111-22334', 'B.Tech CSE, IIT Campus Placement', 'Male', 'Software Engineer', 'Full-stack & distributed systems engineer seeking full-time and freelance backend roles.', 1, 1, 1, 0);
  const candPriya = userInsert.run('priya@campus.edu', demoPass, 'Priya Verma', 'candidate', null, 'CAND-2026-102', '+91-98222-33445', 'M.Tech AI & Data Science', 'Female', 'AI / ML Engineer', 'Applied ML systems specialist focused on NLP, fraud scoring, and model serving.', 1, 1, 0, 0);
  const hrTechCorp = userInsert.run('hr@techcorp.io', demoPass, 'Rohan Kulkarni', 'hr', techCorp.lastInsertRowid, null, '+91-98333-44556', 'Lead Talent Acquisition Partner', 'Male', 'Software Engineer', 'Hiring Software Engineers and Cloud Freelancers for TechCorp.', 1, 1, 0, 0);
  const hrFinScale = userInsert.run('talent@finscale.com', demoPass, 'Ananya Iyer', 'company', finScale.lastInsertRowid, null, '+91-98444-55667', 'VP People & Compensation', 'Female', 'AI / ML Engineer', 'Leading FinScale engineering & data recruitment.', 1, 1, 0, 0);
  const hrCloudNova = userInsert.run('jobs@cloudnova.ai', demoPass, 'Vikram Joshi', 'hr', cloudNova.lastInsertRowid, null, '+91-98555-66778', 'Founding Recruiter', 'Male', 'Full-Stack Freelancer', 'Recruiting AI engineers and freelance UI/UX builders.', 1, 1, 0, 0);
  const candSuspicious = userInsert.run('fake.candidate@mail.test', demoPass, 'Karan Malhotra', 'candidate', null, 'CAND-2026-999', '+91-90000-00000', 'External Applicant', 'Male', 'Software Engineer', 'Account currently under blacklist appeal.', 1, 0, 0, 1);

  const adminId = Number(adminUser.lastInsertRowid);
  const aaravId = Number(candAarav.lastInsertRowid);
  const priyaId = Number(candPriya.lastInsertRowid);
  const hrTechId = Number(hrTechCorp.lastInsertRowid);
  const hrFinId = Number(hrFinScale.lastInsertRowid);
  const techId = Number(techCorp.lastInsertRowid);
  const finId = Number(finScale.lastInsertRowid);
  const cloudId = Number(cloudNova.lastInsertRowid);
  const shadyId = Number(shadyStaffing.lastInsertRowid);
  const suspId = Number(candSuspicious.lastInsertRowid);

  // Seed verified & pending offers
  const offerInsert = db.prepare(`
    INSERT INTO offers (
      offer_code, candidate_id, candidate_email, candidate_name, company_id, company_name,
      issued_by_user_id, role_title, location, ctc_amount, fixed_amount, variable_amount,
      currency, joining_date, expiry_date, source_type, verification_status, offer_status,
      document_hash, original_filename, digital_signature, ai_risk_score, ai_flags_json,
      ocr_extracted_json, verification_notes, share_comp_consent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const h1 = sha256Text('VO-2026-8401|TechCorp|aarav@campus.edu|2400000');
  const sig1 = signOfferPayload({
    offerCode: 'VO-2026-8401',
    companyName: 'TechCorp Solutions Pvt Ltd',
    candidateEmail: 'aarav@campus.edu',
    roleTitle: 'Software Development Engineer II',
    ctcAmount: 2400000,
    fixedAmount: 2000000,
    variableAmount: 400000,
    documentHash: h1,
  });
  const o1 = offerInsert.run(
    'VO-2026-8401', aaravId, 'aarav@campus.edu', 'Aarav Sharma', techId, 'TechCorp Solutions Pvt Ltd',
    hrTechId, 'Software Development Engineer II', 'Bengaluru', 2400000, 2000000, 400000,
    'INR', '2027-01-15', '2026-12-20', 'company_issued', 'Verified', 'Accepted',
    h1, 'TechCorp_Official_Offer_VO-2026-8401.pdf', sig1, 4,
    JSON.stringify(['Clean issuer domain & valid compensation structure']),
    JSON.stringify({ companyName: 'TechCorp Solutions Pvt Ltd', roleTitle: 'Software Development Engineer II', ctcAmount: 2400000, fixedAmount: 2000000, variableAmount: 400000 }),
    'Digitally signed and issued directly by verified employer TechCorp Solutions.', 1
  );

  const h2 = sha256Text('VO-2026-8402|FinScale|aarav@campus.edu|2800000');
  const sig2 = signOfferPayload({
    offerCode: 'VO-2026-8402',
    companyName: 'FinScale Labs',
    candidateEmail: 'aarav@campus.edu',
    roleTitle: 'Backend Platform Engineer',
    ctcAmount: 2800000,
    fixedAmount: 2300000,
    variableAmount: 500000,
    documentHash: h2,
  });
  const o2 = offerInsert.run(
    'VO-2026-8402', aaravId, 'aarav@campus.edu', 'Aarav Sharma', finId, 'FinScale Labs',
    hrFinId, 'Backend Platform Engineer', 'Mumbai / Hybrid', 2800000, 2300000, 500000,
    'INR', '2027-02-01', '2026-12-15', 'company_issued', 'Verified', 'Offered',
    h2, 'FinScale_Official_Offer_VO-2026-8402.pdf', sig2, 6,
    JSON.stringify(['Verified FinScale digital signature']),
    JSON.stringify({ companyName: 'FinScale Labs', roleTitle: 'Backend Platform Engineer', ctcAmount: 2800000, fixedAmount: 2300000, variableAmount: 500000 }),
    'Verified FinScale Labs official offer.', 1
  );

  const h3 = sha256Text('VO-2026-8403|FinScale|priya@campus.edu|2650000');
  const sig3 = signOfferPayload({
    offerCode: 'VO-2026-8403',
    companyName: 'FinScale Labs',
    candidateEmail: 'priya@campus.edu',
    roleTitle: 'ML Systems Engineer',
    ctcAmount: 2650000,
    fixedAmount: 2200000,
    variableAmount: 450000,
    documentHash: h3,
  });
  const o3 = offerInsert.run(
    'VO-2026-8403', priyaId, 'priya@campus.edu', 'Priya Verma', finId, 'FinScale Labs',
    hrFinId, 'ML Systems Engineer', 'Hyderabad', 2650000, 2200000, 450000,
    'INR', '2027-01-20', '2026-12-30', 'company_issued', 'Verified', 'Joined',
    h3, 'FinScale_Official_Offer_VO-2026-8403.pdf', sig3, 5,
    JSON.stringify(['Verified FinScale digital signature']),
    JSON.stringify({ companyName: 'FinScale Labs', roleTitle: 'ML Systems Engineer', ctcAmount: 2650000, fixedAmount: 2200000, variableAmount: 450000 }),
    'Joined confirmed by HR.', 0
  );

  const h4 = sha256Text('VO-2026-8404|TechCorp|priya@campus.edu|2100000');
  const sig4 = signOfferPayload({
    offerCode: 'VO-2026-8404',
    companyName: 'TechCorp Solutions Pvt Ltd',
    candidateEmail: 'priya@campus.edu',
    roleTitle: 'Data Scientist',
    ctcAmount: 2100000,
    fixedAmount: 1800000,
    variableAmount: 300000,
    documentHash: h4,
  });
  const o4 = offerInsert.run(
    'VO-2026-8404', priyaId, 'priya@campus.edu', 'Priya Verma', techId, 'TechCorp Solutions Pvt Ltd',
    hrTechId, 'Data Scientist', 'Bengaluru', 2100000, 1800000, 300000,
    'INR', '2027-01-10', '2026-11-30', 'company_issued', 'Verified', 'Declined',
    h4, 'TechCorp_Official_Offer_VO-2026-8404.pdf', sig4, 5,
    JSON.stringify(['Verified TechCorp offer']),
    JSON.stringify({ companyName: 'TechCorp Solutions Pvt Ltd', roleTitle: 'Data Scientist', ctcAmount: 2100000, fixedAmount: 1800000, variableAmount: 300000 }),
    'Candidate declined offer after joining FinScale.', 0
  );

  const h5 = sha256Text('VO-2026-8405|CloudNova|aarav@campus.edu|3100000');
  const o5 = offerInsert.run(
    'VO-2026-8405', aaravId, 'aarav@campus.edu', 'Aarav Sharma', cloudId, 'CloudNova AI',
    null, 'AI Platform Engineer', 'Remote', 3100000, 1900000, 1200000,
    'INR', '2027-03-01', '2026-12-25', 'candidate_uploaded', 'Pending Verification', 'Offered',
    h5, 'CloudNova_Offer_Scan.txt', null, 42,
    JSON.stringify(['Issuer organization CloudNova AI is still Pending Verification', 'High variable compensation ratio (38.7%)']),
    JSON.stringify({ companyName: 'CloudNova AI', roleTitle: 'AI Platform Engineer', ctcAmount: 3100000, fixedAmount: 1900000, variableAmount: 1200000 }),
    'Awaiting HR/Admin verification of CloudNova AI.', 1
  );

  const h6 = sha256Text('VO-2026-8406|ApexGlobal|suspicious@mail.test|4500000');
  const o6 = offerInsert.run(
    'VO-2026-8406', suspId, 'fake.candidate@mail.test', 'Karan Malhotra', shadyId, 'Apex Global Staffing (Flagged)',
    null, 'Principal Architect (Fake Claim)', 'Remote', 4500000, 4200000, 100000,
    'INR', '2026-12-01', '2026-12-10', 'candidate_uploaded', 'Rejected', 'Withdrawn',
    h6, 'Apex_Fake_Offer.pdf', null, 92,
    JSON.stringify(['Compensation mismatch: Fixed + Variable (43L) != CTC (45L)', 'Issuer domain apexglobal-jobs.xyz is blacklisted', 'Suspicious advance security deposit clause detected']),
    JSON.stringify({ companyName: 'Apex Global Staffing', roleTitle: 'Principal Architect', ctcAmount: 4500000, fixedAmount: 4200000, variableAmount: 100000 }),
    'Rejected due to fabricated letterhead and blacklisted recruiting agency.', 0
  );

  // Build tamper-evident audit ledger
  appendLedgerEntry({
    offerId: Number(o1.lastInsertRowid),
    offerCode: 'VO-2026-8401',
    actorUserId: hrTechId,
    actorName: 'Rohan Kulkarni',
    actorRole: 'hr',
    action: 'OFFER_ISSUED',
    details: 'Official offer VO-2026-8401 issued by TechCorp Solutions Pvt Ltd for Aarav Sharma (CTC INR 24,00,000).',
  });
  appendLedgerEntry({
    offerId: Number(o1.lastInsertRowid),
    offerCode: 'VO-2026-8401',
    actorUserId: aaravId,
    actorName: 'Aarav Sharma',
    actorRole: 'candidate',
    action: 'STATUS_UPDATED',
    details: 'Candidate updated offer VO-2026-8401 status from Offered to Accepted.',
  });
  appendLedgerEntry({
    offerId: Number(o2.lastInsertRowid),
    offerCode: 'VO-2026-8402',
    actorUserId: hrFinId,
    actorName: 'Ananya Iyer',
    actorRole: 'company',
    action: 'OFFER_ISSUED',
    details: 'Official offer VO-2026-8402 issued by FinScale Labs for Aarav Sharma (CTC INR 28,00,000).',
  });
  appendLedgerEntry({
    offerId: Number(o3.lastInsertRowid),
    offerCode: 'VO-2026-8403',
    actorUserId: hrFinId,
    actorName: 'Ananya Iyer',
    actorRole: 'company',
    action: 'OFFER_ISSUED',
    details: 'Official offer VO-2026-8403 issued by FinScale Labs for Priya Verma (CTC INR 26,50,000).',
  });
  appendLedgerEntry({
    offerId: Number(o4.lastInsertRowid),
    offerCode: 'VO-2026-8404',
    actorUserId: hrTechId,
    actorName: 'Rohan Kulkarni',
    actorRole: 'hr',
    action: 'OFFER_ISSUED',
    details: 'Official offer VO-2026-8404 issued by TechCorp Solutions Pvt Ltd for Priya Verma (CTC INR 21,00,000).',
  });
  appendLedgerEntry({
    offerId: Number(o5.lastInsertRowid),
    offerCode: 'VO-2026-8405',
    actorUserId: aaravId,
    actorName: 'Aarav Sharma',
    actorRole: 'candidate',
    action: 'OFFER_UPLOADED',
    details: 'Candidate uploaded offer VO-2026-8405 from CloudNova AI; AI Risk Score 42/100; queued for verification.',
  });
  appendLedgerEntry({
    offerId: Number(o6.lastInsertRowid),
    offerCode: 'VO-2026-8406',
    actorUserId: adminId,
    actorName: 'Dr. Meera Nair',
    actorRole: 'admin',
    action: 'OFFER_REJECTED_FRAUD',
    details: 'Offer VO-2026-8406 rejected after forensic verification confirmed fabricated compensation & blacklisted domain.',
  });

  // Seed fraud reports & blacklist entries
  const frInsert = db.prepare(`
    INSERT INTO fraud_reports (
      report_code, reporter_user_id, reporter_name, reporter_role, target_type, target_id,
      target_label, offer_code, reason_category, description, evidence_hash, evidence_notes,
      status, admin_decision_reason, reviewed_by, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const fr1 = frInsert.run(
    'FR-2026-101', hrTechId, 'Rohan Kulkarni', 'hr', 'user', suspId,
    'Karan Malhotra (fake.candidate@mail.test)', 'VO-2026-8406', 'Fabricated Offer Letter',
    'Submitted an altered offer PDF claiming 45 LPA from Apex Global Staffing to negotiate a higher counter-offer.',
    sha256Text('evidence-fr-101'), 'PDF metadata mismatch and non-existent HR signatory.',
    'Verified Fraud', 'Confirmed tampered document hash & non-existent signatory after employer check.', adminId, '2026-11-10T14:20:00Z'
  );

  frInsert.run(
    'FR-2026-102', aaravId, 'Aarav Sharma', 'candidate', 'organization', shadyId,
    'Apex Global Staffing (apexglobal-jobs.xyz)', null, 'Upfront Recruitment Fee Scam',
    'Demanded INR 15,000 security deposit via UPI before releasing onboarding portal credentials.',
    sha256Text('evidence-fr-102'), 'Attached payment demand screenshot hash.',
    'Under Investigation', null, null, null
  );

  // Seed blacklist entries (one active, one under appeal)
  db.prepare(`
    INSERT INTO blacklist_entries (
      entity_type, entity_id, entity_label, entity_identifier, fraud_report_id, reason,
      status, appeal_text, appeal_submitted_at, decided_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'user', suspId, 'Karan Malhotra', 'fake.candidate@mail.test', Number(fr1.lastInsertRowid),
    'Verified submission of fabricated offer letter VO-2026-8406 during salary negotiation.',
    'Under Appeal',
    'I received the letter from an external third-party agency and did not realize it was forged. Requesting review and reinstatement.',
    '2026-11-22T09:15:00Z', adminId
  );

  db.prepare(`
    INSERT INTO blacklist_entries (
      entity_type, entity_id, entity_label, entity_identifier, fraud_report_id, reason,
      status, decided_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'organization', shadyId, 'Apex Global Staffing (Flagged)', 'apexglobal-jobs.xyz', null,
    'Issued unverifiable offers using unverified domain and solicited candidate deposits.',
    'Active', adminId
  );

  // Seed consent request example for Priya (Priya has consent_allow_comp_details = 0)
  db.prepare(`
    INSERT INTO consent_requests (candidate_id, hr_user_id, hr_name, hr_org_name, status, purpose)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    priyaId, hrTechId, 'Rohan Kulkarni', 'TechCorp Solutions Pvt Ltd', 'Pending',
    'Pre-offer compensation benchmark check for Senior ML Engineer role.'
  );

  // Seed notifications
  createNotification(aaravId, 'offer_verified', 'Official Offer Received', 'FinScale Labs issued verified offer VO-2026-8402 (INR 28,00,000 CTC).');
  createNotification(priyaId, 'consent_request', 'New HR Consent Request', 'Rohan Kulkarni (TechCorp Solutions) requested access to view your verified compensation details.');
  createNotification(adminId, 'fraud_alert', 'Pending Appeal & Org Verification', '1 blacklist appeal (Karan Malhotra) and 1 organization verification (CloudNova AI) await review.');

  // Seed visual recruitment feed posts (Jobs & Freelancing)
  const recInsert = db.prepare(`
    INSERT INTO recruitments (company_id, company_name, posted_by_user_id, title, profession, job_type, location, comp_range, description, skills_csv, banner_theme)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const rec1 = recInsert.run(
    techId, 'TechCorp Solutions Pvt Ltd', hrTechId,
    'Backend & Cloud Platform Engineer', 'Software Engineer', 'Full-Time', 'Bengaluru / Hybrid',
    'INR 22 – 28 LPA (Verified Offer)',
    'Build high-throughput microservices, zero-trust auth pipelines, and real-time analytics for enterprise cloud customers. Official offer issued on work_with_company.com.',
    'Node.js,TypeScript,PostgreSQL,Kubernetes,AWS', 'indigo'
  );
  const rec2 = recInsert.run(
    finId, 'FinScale Labs', hrFinId,
    'Applied AI & Fraud Scoring Specialist', 'AI / ML Engineer', 'Full-Time', 'Mumbai / Remote',
    'INR 25 – 32 LPA (Verified Offer)',
    'Train real-time anomaly detection models for digital payments and offer-letter authenticity verification.',
    'Python,PyTorch,NLP,Feature Stores,SQL', 'emerald'
  );
  const rec3 = recInsert.run(
    techId, 'TechCorp Solutions Pvt Ltd', hrTechId,
    'Freelance React & UI Systems Consultant', 'Software Engineer', 'Freelance', 'Remote (3 Months)',
    'INR 1,80,000 / month (Milestone Contract)',
    'Looking for an experienced freelance engineer to design and ship responsive recruitment dashboards with cryptographic verification workflows.',
    'React,Tailwind CSS,REST APIs,Figma', 'sky'
  );
  const rec4 = recInsert.run(
    cloudId, 'CloudNova AI', Number(hrCloudNova.lastInsertRowid),
    'Freelance Product Designer (Design Systems)', 'UI/UX Designer', 'Freelance', 'Remote',
    'INR 1,20,000 / project',
    'Redesign candidate onboarding flows and mobile-first offer verification certificates.',
    'Figma,Design Systems,Prototyping,User Research', 'amber'
  );

  // Seed sample applications so HR sees applicants in inbox & Candidate sees Applied Jobs immediately
  const appInsert = db.prepare(`
    INSERT INTO job_applications (
      recruitment_id, candidate_id, company_id, company_name, profession,
      applicant_name, applicant_email, applicant_phone, applicant_gender,
      applicant_description, resume_filename, resume_hash, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  appInsert.run(
    Number(rec1.lastInsertRowid), aaravId, techId, 'TechCorp Solutions Pvt Ltd', 'Software Engineer',
    'Aarav Sharma', 'aarav@campus.edu', '+91-98111-22334', 'Male',
    'Final-year B.Tech CSE engineer with 2 internships in distributed Node.js services and cloud security.',
    'Aarav_Sharma_Resume_2026.txt', sha256Text('aarav-resume-rec1'), 'Pending Review'
  );
  appInsert.run(
    Number(rec2.lastInsertRowid), priyaId, finId, 'FinScale Labs', 'AI / ML Engineer',
    'Priya Verma', 'priya@campus.edu', '+91-98222-33445', 'Female',
    'M.Tech AI & Data Science researcher specializing in document fraud detection and OCR pipelines.',
    'Priya_Verma_ML_Resume.txt', sha256Text('priya-resume-rec2'), 'Shortlisted / Contacted'
  );
}
