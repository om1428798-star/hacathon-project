import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, VAULT_PATH, initDatabase, appendLedgerEntry, verifyLedgerChain, createNotification } from './db.js';
import { hashPassword, verifyPassword, signToken, verifyToken, signOfferPayload, encryptBuffer, decryptBuffer, sha256Text } from './crypto.js';
import { extractReadableText, parseOfferFieldsFromText, analyzeOfferRisk, computeDocumentHash } from './analyzer.js';
import { connectMongo, syncAllToMongo, getMongoStatus, MongoEmailOtp } from './mongo.js';
import { isMailerConfigured, verifySmtpConnection, sendVerificationOtpEmail, sendAlertEmail } from './mailer.js';

initDatabase();

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(express.json({ limit: '5mb' }));

// Sync mutations to MongoDB Atlas asynchronously whenever connected
app.use('/api', (req, res, next) => {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
    res.on('finish', () => {
      if (res.statusCode < 400) {
        syncAllToMongo(db);
      }
    });
  }
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function sanitizeUser(u) {
  if (!u) return null;
  const org = u.organization_id
    ? db.prepare('SELECT id, name, domain, verification_status, is_blacklisted FROM organizations WHERE id = ?').get(u.organization_id)
    : null;
  return {
    id: u.id,
    email: u.email,
    fullName: u.full_name,
    role: u.role,
    organizationId: u.organization_id,
    organization: org,
    candidateCode: u.candidate_code,
    phone: u.phone,
    titleOrCampus: u.title_or_campus,
    gender: u.gender,
    profession: u.profession,
    bio: u.bio,
    credentialDocName: u.credential_doc_name,
    emailVerified: Boolean(u.email_verified),
    consentAllowOfferCheck: Boolean(u.consent_allow_offer_check),
    consentAllowCompDetails: Boolean(u.consent_allow_comp_details),
    isBlacklisted: Boolean(u.is_blacklisted),
    createdAt: u.created_at,
  };
}

function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication required.' });
  const decoded = verifyToken(token);
  if (!decoded) return res.status(401).json({ error: 'Invalid or expired session token.' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(decoded.userId);
  if (!user) return res.status(401).json({ error: 'Account no longer exists.' });
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Access restricted to roles: ${roles.join(', ')}` });
    }
    next();
  };
}

function generateOfferCode() {
  const num = Math.floor(1000 + Math.random() * 9000);
  const candidate = `VO-2026-${num}`;
  const exists = db.prepare('SELECT id FROM offers WHERE offer_code = ?').get(candidate);
  return exists ? `VO-2026-${Date.now().toString().slice(-5)}` : candidate;
}

function maskName(name) {
  return String(name || 'Candidate')
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : part[0] + '*'.repeat(Math.min(4, part.length - 1))))
    .join(' ');
}

// Health & Demo Personas
app.get('/api/health', async (_req, res) => {
  const smtp = _req.query.checkSmtp === '1' ? await verifySmtpConnection() : undefined;
  res.json({
    ok: true,
    ledger: verifyLedgerChain(),
    mongo: getMongoStatus(),
    mailer: {
      configured: isMailerConfigured(),
      sender: process.env.SENDER_EMAIL || null,
      smtp,
    },
  });
});

app.get('/api/demo-accounts', (_req, res) => {
  const accounts = db.prepare(`
    SELECT u.email, u.full_name, u.role, u.title_or_campus, o.name AS org_name
    FROM users u
    LEFT JOIN organizations o ON o.id = u.organization_id
    WHERE u.email IN ('aarav@campus.edu', 'priya@campus.edu', 'hr@techcorp.io', 'talent@finscale.com', 'admin@verioffer.edu', 'fake.candidate@mail.test')
    ORDER BY u.id ASC
  `).all();
  res.json({ accounts });
});

async function issueAndSendOtp(user) {
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const otpHash = sha256Text(`${cleanEmail}:${otp}`);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  db.prepare('INSERT INTO email_otps (email, otp_hash, expires_at) VALUES (?, ?, ?)').run(
    cleanEmail,
    otpHash,
    expiresAt
  );

  if (getMongoStatus().connected) {
    MongoEmailOtp.create({ email: cleanEmail, otp_hash: otpHash, expires_at: new Date(expiresAt) }).catch(() => {});
  }

  const mailResult = await sendVerificationOtpEmail({
    to: cleanEmail,
    fullName: user.full_name,
    otp,
    role: user.role,
  });

  return { ...mailResult, otp };
}

function normalizePhone(phone) {
  return String(phone || '').replace(/[^\d+]/g, '').trim();
}

// Pre-Signup High-Security Gmail OTP Dispatch & Verification
app.post('/api/auth/send-gmail-otp', async (req, res) => {
  const { email, fullName, role } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid Gmail address.' });
  }
  const existing = db.prepare('SELECT id, email, email_verified FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (existing) {
    if (!existing.email_verified) {
      const mailResult = await issueAndSendOtp({
        email: cleanEmail,
        full_name: fullName || 'Applicant',
        role: role || 'candidate',
      });
      return res.status(409).json({
        error: mailResult.sent
          ? `Account ${cleanEmail} is already registered and awaiting Gmail OTP verification.`
          : mailResult.error,
        requiresVerification: mailResult.sent,
        email: cleanEmail,
        emailSent: mailResult.sent,
      });
    }
    return res.status(409).json({ error: `An account with ${cleanEmail} already exists. Please Sign In instead.` });
  }

  const mailResult = await issueAndSendOtp({
    email: cleanEmail,
    full_name: fullName || 'Applicant',
    role: role || 'candidate',
  });

  if (!mailResult.sent) {
    return res.status(502).json({
      error: mailResult.error || 'Failed to send verification OTP via Gmail SMTP.',
    });
  }

  res.json({
    email: cleanEmail,
    emailSent: true,
  });
});

app.post('/api/auth/check-gmail-otp', (req, res) => {
  const { email, otp } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanOtp = String(otp || '').replace(/\s+/g, '');
  if (!cleanEmail || !cleanOtp) {
    return res.status(400).json({ error: 'Gmail address and 6-digit OTP are required.' });
  }

  const expectedHash = sha256Text(`${cleanEmail}:${cleanOtp}`);
  const row = db.prepare(`
    SELECT * FROM email_otps
    WHERE lower(email) = ? AND otp_hash = ? AND verified = 0
    ORDER BY id DESC LIMIT 1
  `).get(cleanEmail, expectedHash);

  if (!row) {
    return res.status(400).json({ error: 'Invalid 6-digit OTP code.' });
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: 'OTP has expired. Please request a fresh OTP.' });
  }

  db.prepare('UPDATE email_otps SET verified = 1 WHERE id = ?').run(row.id);
  const gmailVerificationToken = signToken({ verifiedEmail: cleanEmail, purpose: 'gmail_otp' }, 1800);
  res.json({ verified: true, email: cleanEmail, gmailVerificationToken });
});

// Auth: Register (supports HR Company Allowance Doc & Candidate Degree Image), Email OTP Verification, Mobile/Email Login & Google SSO
app.post('/api/auth/register', upload.single('credentialDoc'), async (req, res) => {
  try {
    const {
      email, password, fullName, role, phone, gender, profession, bio,
      titleOrCampus, organizationName, organizationDomain, registrationNumber, industry,
      gmailVerificationToken,
    } = req.body || {};

    if (!email || !password || !fullName || !role || !gender) {
      return res.status(400).json({ error: 'All fields (role, full name, gender, Gmail, and password) are mandatory.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    if (!['candidate', 'hr', 'company'].includes(role)) {
      return res.status(400).json({ error: 'Self-registration supports candidate, hr, or company roles.' });
    }
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'A valid 10+ digit mobile number is mandatory.' });
    }
    if (!req.file || !req.file.buffer?.length) {
      return res.status(400).json({
        error: role === 'candidate'
          ? 'Uploading your Degree Certificate (Image/PDF) is mandatory.'
          : 'Uploading your HR Degree / Company Authorization Document is mandatory.',
      });
    }
    if (role === 'candidate') {
      if (!String(profession || '').trim()) {
        return res.status(400).json({ error: 'Profession applying for is mandatory.' });
      }
      if (!String(bio || '').trim()) {
        return res.status(400).json({ error: 'Short profile description is mandatory.' });
      }
    } else {
      if (!String(organizationName || '').trim() || !String(organizationDomain || '').trim() || !String(registrationNumber || '').trim()) {
        return res.status(400).json({ error: 'Company Name, Corporate Domain, and Company Registration / CIN are mandatory for HR accounts.' });
      }
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE lower(email) = ? OR (phone != \'\' AND phone = ?)').get(cleanEmail, cleanPhone);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email or mobile number already exists.' });
    }

    let preVerified = false;
    if (gmailVerificationToken) {
      const decodedOtp = verifyToken(gmailVerificationToken);
      if (decodedOtp && decodedOtp.purpose === 'gmail_otp' && decodedOtp.verifiedEmail === cleanEmail) {
        preVerified = true;
      }
    }

    let orgId = null;
    if (role === 'hr' || role === 'company') {
      const domain = (organizationDomain || cleanEmail.split('@')[1] || '').toLowerCase().trim();
      const existingOrg = db.prepare('SELECT * FROM organizations WHERE lower(domain) = ?').get(domain);
      if (existingOrg) {
        orgId = existingOrg.id;
      } else {
        const orgRes = db.prepare(`
          INSERT INTO organizations (name, domain, registration_number, industry, verification_status)
          VALUES (?, ?, ?, ?, 'Pending')
        `).run(
          organizationName || `${domain} Corp`,
          domain,
          registrationNumber || `REG-${Date.now().toString().slice(-6)}`,
          industry || 'Technology',
        );
        orgId = Number(orgRes.lastInsertRowid);
      }
    }

    // Store uploaded HR company authorization doc or Candidate degree image encrypted in vault
    let credPath = null;
    let credName = null;
    let credHash = null;
    if (req.file && req.file.buffer?.length > 0) {
      credName = req.file.originalname;
      credHash = sha256Text(req.file.buffer.toString('base64').slice(0, 5000));
      credPath = `cred_${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}.enc`;
      fs.writeFileSync(path.join(VAULT_PATH, credPath), encryptBuffer(req.file.buffer));
    }

    const candidateCode = role === 'candidate' ? `CAND-2026-${Math.floor(200 + Math.random() * 799)}` : null;
    const passHash = hashPassword(password);
    const result = db.prepare(`
      INSERT INTO users (
        email, password_hash, full_name, role, organization_id, candidate_code,
        phone, title_or_campus, gender, profession, bio,
        credential_doc_path, credential_doc_name, credential_doc_hash, email_verified
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cleanEmail,
      passHash,
      fullName.trim(),
      role,
      orgId,
      candidateCode,
      cleanPhone,
      titleOrCampus || (role === 'candidate' ? profession : 'HR Partner'),
      gender || 'Prefer not to say',
      (profession || (role === 'hr' || role === 'company' ? 'Talent Acquisition / HR' : '')).trim(),
      bio || '',
      credPath,
      credName,
      credHash,
      preVerified ? 1 : 0
    );

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);

    appendLedgerEntry({
      actorUserId: user.id,
      actorName: user.full_name,
      actorRole: user.role,
      action: 'ACCOUNT_REGISTERED',
      details: `Registered ${user.role} account (${user.email}, ${cleanPhone})${credName ? ` with verified credential doc "${credName}"` : ''}${preVerified ? ' [Gmail OTP Verified].' : '; awaiting Gmail OTP verification.'}`,
    });

    if (preVerified) {
      const token = signToken({ userId: user.id, role: user.role });
      return res.status(201).json({ token, user: sanitizeUser(user) });
    }

    const mailResult = await issueAndSendOtp(user);

    res.status(201).json({
      requiresVerification: true,
      email: user.email,
      emailSent: mailResult.sent,
      emailError: mailResult.sent ? null : mailResult.error,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Registration failed.' });
  }
});

app.post('/api/auth/verify-email', (req, res) => {
  const { email, otp } = req.body || {};
  const cleanOtp = String(otp || '').replace(/\s+/g, '');
  if (!email || !cleanOtp) {
    return res.status(400).json({ error: 'Email and 6-digit verification code are required.' });
  }
  const cleanEmail = String(email).trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (!user) return res.status(404).json({ error: 'Account not found.' });

  const expectedHash = sha256Text(`${cleanEmail}:${cleanOtp}`);
  const row = db.prepare(`
    SELECT * FROM email_otps
    WHERE lower(email) = ? AND otp_hash = ? AND verified = 0
    ORDER BY id DESC LIMIT 1
  `).get(cleanEmail, expectedHash);

  if (!row) {
    return res.status(400).json({ error: 'Invalid verification code.' });
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return res.status(400).json({ error: 'Verification code has expired. Please request a new code.' });
  }

  db.prepare('UPDATE email_otps SET verified = 1 WHERE id = ?').run(row.id);
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);

  appendLedgerEntry({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: user.role,
    action: 'EMAIL_VERIFIED',
    details: `Verified email address ${user.email} via Gmail OTP.`,
  });

  const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  const token = signToken({ userId: updatedUser.id, role: updatedUser.role });
  res.json({ token, user: sanitizeUser(updatedUser) });
});

app.post('/api/auth/resend-otp', async (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'Email is required.' });
  const cleanEmail = String(email).trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (!user) return res.status(404).json({ error: 'Account not found.' });
  if (user.email_verified) return res.status(400).json({ error: 'Email is already verified. You can sign in.' });

  const mailResult = await issueAndSendOtp(user);
  if (!mailResult.sent) {
    return res.status(502).json({
      error: mailResult.error || 'Failed to resend verification OTP via Gmail SMTP.',
    });
  }
  res.json({
    emailSent: true,
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, identifier, password } = req.body || {};
  const loginInput = String(identifier || email || '').trim();
  if (!loginInput || !password) {
    return res.status(400).json({ error: 'Gmail/Mobile number and password are required.' });
  }
  const normalizedPhone = normalizePhone(loginInput);
  const digitsOnly = loginInput.replace(/\D/g, '');
  const user = db.prepare(`
    SELECT * FROM users
    WHERE lower(email) = ?
       OR phone = ?
       OR (? != '' AND replace(replace(replace(phone, '+', ''), '-', ''), ' ', '') LIKE ?)
    LIMIT 1
  `).get(loginInput.toLowerCase(), normalizedPhone, digitsOnly.length >= 10 ? digitsOnly : '', `%${digitsOnly.slice(-10)}`);

  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid Gmail/Mobile number or password.' });
  }
  if (!user.email_verified) {
    return res.status(403).json({
      error: 'Email verification required before signing in.',
      requiresVerification: true,
      email: user.email,
    });
  }
  const token = signToken({ userId: user.id, role: user.role });
  res.json({ token, user: sanitizeUser(user) });
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
  const unread = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).cnt;
  res.json({ user: sanitizeUser(req.user), unreadNotifications: unread });
});

// Candidate Consent Controls
app.patch('/api/candidate/consent', authMiddleware, requireRole('candidate'), (req, res) => {
  const { consentAllowOfferCheck, consentAllowCompDetails, offerId, shareCompConsent } = req.body || {};
  if (typeof consentAllowOfferCheck === 'boolean' || typeof consentAllowCompDetails === 'boolean') {
    db.prepare(`
      UPDATE users
      SET consent_allow_offer_check = COALESCE(?, consent_allow_offer_check),
          consent_allow_comp_details = COALESCE(?, consent_allow_comp_details)
      WHERE id = ?
    `).run(
      typeof consentAllowOfferCheck === 'boolean' ? (consentAllowOfferCheck ? 1 : 0) : null,
      typeof consentAllowCompDetails === 'boolean' ? (consentAllowCompDetails ? 1 : 0) : null,
      req.user.id
    );
    appendLedgerEntry({
      actorUserId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role,
      action: 'CONSENT_UPDATED',
      details: `Candidate updated global HR visibility preferences (offerCheck=${consentAllowOfferCheck}, compDetails=${consentAllowCompDetails}).`,
    });
  }

  if (offerId && typeof shareCompConsent === 'boolean') {
    const offer = db.prepare('SELECT * FROM offers WHERE id = ? AND (candidate_id = ? OR lower(candidate_email) = ?)').get(offerId, req.user.id, req.user.email.toLowerCase());
    if (offer) {
      db.prepare('UPDATE offers SET share_comp_consent = ?, updated_at = datetime(\'now\') WHERE id = ?').run(shareCompConsent ? 1 : 0, offer.id);
    }
  }

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: sanitizeUser(updated) });
});

// Notifications
app.get('/api/notifications', authMiddleware, (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(req.user.id);
  res.json({ notifications: rows });
});

app.post('/api/notifications/read-all', authMiddleware, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

// Smart AI / OCR Preview Analyzer
app.post('/api/offers/analyze-preview', authMiddleware, upload.single('file'), (req, res) => {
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
app.post('/api/offers/upload', authMiddleware, requireRole('candidate'), upload.single('file'), (req, res) => {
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

    if (!finalCompany || !finalRole || finalCtc <= 0) {
      return res.status(400).json({ error: 'Company name, role title, and valid CTC amount are required (or detectable via OCR).' });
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

    // Save encrypted artifact to vault
    const offerCode = (offerCodeInput && /^VO-\d{4}-\d+$/i.test(offerCodeInput.trim()))
      ? offerCodeInput.trim().toUpperCase()
      : generateOfferCode();

    const safeFileRef = `${offerCode}_${Date.now()}.enc`;
    const bufferToEncrypt = fileBuf && fileBuf.length > 0 ? fileBuf : Buffer.from(textContent || `${finalCompany} - ${finalRole} - CTC ${finalCtc}`, 'utf8');
    fs.writeFileSync(path.join(VAULT_PATH, safeFileRef), encryptBuffer(bufferToEncrypt));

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

    // Notify admins & matching org HR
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
app.post('/api/offers/issue', authMiddleware, requireRole('hr', 'company'), (req, res) => {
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

    const cleanCandEmail = String(candidateEmail).trim().toLowerCase();
    const candidate = db.prepare("SELECT * FROM users WHERE lower(email) = ? AND role = 'candidate'").get(cleanCandEmail);
    const offerCode = generateOfferCode();
    const ctc = Number(ctcAmount);
    const fixed = Number(fixedAmount);
    const variable = Number(variableAmount || 0);

    const canonicalDoc = `OFFICIAL VERIOFFER LETTER\nOffer ID: ${offerCode}\nCompany: ${org.name} (${org.domain})\nCandidate: ${candidateName || candidate?.full_name || cleanCandEmail} (${cleanCandEmail})\nRole: ${roleTitle}\nLocation: ${location || 'Bengaluru'}\nTotal CTC: INR ${ctc}\nFixed Pay: INR ${fixed}\nVariable Pay: INR ${variable}\nJoining Date: ${joiningDate || '2027-02-01'}\nIssued By: ${req.user.full_name} (${req.user.email})`;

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
    fs.writeFileSync(path.join(VAULT_PATH, safeFileRef), encryptBuffer(docBuf));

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
    // Send email notification to candidate if real email address
    if (cleanCandEmail.includes('@') && !cleanCandEmail.endsWith('.test')) {
      sendAlertEmail({
        to: cleanCandEmail,
        subject: `VeriOffer: Official Offer ${offerCode} from ${org.name}`,
        heading: `New Official Offer Released (${offerCode})`,
        bodyText: `${org.name} has issued a digitally signed offer for the role of ${roleTitle} (CTC: INR ${ctc.toLocaleString('en-IN')}). Sign in to VeriOffer to view and track your offer.`,
      }).catch(() => {});
    }

    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(newOfferId);
    res.status(201).json({ offer, analysis });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to issue offer.' });
  }
});

// List Offers (RBAC filtered)
app.get('/api/offers', authMiddleware, (req, res) => {
  let rows = [];
  if (req.user.role === 'admin') {
    rows = db.prepare('SELECT * FROM offers ORDER BY id DESC').all();
  } else if (req.user.role === 'candidate') {
    rows = db.prepare('SELECT * FROM offers WHERE candidate_id = ? OR lower(candidate_email) = ? ORDER BY id DESC').all(req.user.id, req.user.email.toLowerCase());
  } else {
    const org = req.user.organization_id ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.user.organization_id) : null;
    if (org) {
      rows = db.prepare(`
        SELECT * FROM offers
        WHERE company_id = ? OR lower(company_name) LIKE ? OR issued_by_user_id = ?
        ORDER BY id DESC
      `).all(org.id, `%${org.name.toLowerCase()}%`, req.user.id);
    } else {
      rows = db.prepare('SELECT * FROM offers WHERE issued_by_user_id = ? ORDER BY id DESC').all(req.user.id);
    }
  }
  res.json({ offers: rows });
});

// Verify or Reject Candidate-Submitted Offer (HR or Admin)
app.patch('/api/offers/:id/verify', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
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

  const updated = db.prepare('SELECT * FROM offers WHERE id = ?').get(offer.id);
  res.json({ offer: updated });
});

// Update Offer Lifecycle Status (Offered, Accepted, Declined, Withdrawn, Joined)
app.patch('/api/offers/:id/status', authMiddleware, (req, res) => {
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
app.get('/api/offers/:id/document', authMiddleware, (req, res) => {
  const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(req.params.id);
  if (!offer) return res.status(404).json({ error: 'Offer not found.' });

  const allowed =
    req.user.role === 'admin' ||
    offer.candidate_id === req.user.id ||
    offer.candidate_email.toLowerCase() === req.user.email.toLowerCase() ||
    (req.user.organization_id && offer.company_id === req.user.organization_id);

  if (!allowed) return res.status(403).json({ error: 'Unauthorized document access.' });

  if (!offer.encrypted_file_path) {
    return res.type('text/plain').send(`VeriOffer Certified Summary\nOffer Code: ${offer.offer_code}\nCompany: ${offer.company_name}\nRole: ${offer.role_title}\nCTC: ${offer.ctc_amount}`);
  }
  const fullPath = path.join(VAULT_PATH, offer.encrypted_file_path);
  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'Encrypted document file missing from vault.' });
  }
  const decrypted = decryptBuffer(fs.readFileSync(fullPath));
  res.setHeader('Content-Disposition', `attachment; filename="${offer.original_filename || `${offer.offer_code}.txt`}"`);
  res.send(decrypted);
});

// Offer-specific audit trail
app.get('/api/offers/:id/audit', authMiddleware, (req, res) => {
  const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(req.params.id);
  if (!offer) return res.status(404).json({ error: 'Offer not found.' });
  const entries = db.prepare('SELECT * FROM audit_ledger WHERE offer_id = ? OR offer_code = ? ORDER BY id ASC').all(offer.id, offer.offer_code);
  res.json({ entries, chainStatus: verifyLedgerChain() });
});

// HR Candidate Cross-Offer & Consent Check
app.get('/api/hr/candidate-check', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
  const query = String(req.query.query || '').trim().toLowerCase();
  if (!query) return res.status(400).json({ error: 'Provide candidate email or Candidate ID (e.g., aarav@campus.edu or CAND-2026-101).' });

  const candidate = db.prepare(`
    SELECT * FROM users WHERE role = 'candidate' AND (lower(email) = ? OR lower(candidate_code) = ?)
  `).get(query, query);

  if (!candidate) {
    return res.status(404).json({ error: 'No registered candidate found matching that email or Candidate ID.' });
  }

  const allOffers = db.prepare(`
    SELECT * FROM offers WHERE (candidate_id = ? OR lower(candidate_email) = ?) AND verification_status = 'Verified'
    ORDER BY id DESC
  `).all(candidate.id, candidate.email.toLowerCase());

  const activeOffers = allOffers.filter((o) => ['Offered', 'Accepted', 'Joined'].includes(o.offer_status));
  const blacklistRecord = db.prepare("SELECT * FROM blacklist_entries WHERE entity_type = 'user' AND entity_id = ? AND status != 'Reinstated' ORDER BY id DESC LIMIT 1").get(candidate.id);

  // Check if HR org already has a pending/approved consent request
  const latestConsentReq = db.prepare(`
    SELECT * FROM consent_requests WHERE candidate_id = ? AND hr_user_id = ? ORDER BY id DESC LIMIT 1
  `).get(candidate.id, req.user.id);

  const allowOfferCount = Boolean(candidate.consent_allow_offer_check) || req.user.role === 'admin';
  const allowCompDetails = Boolean(candidate.consent_allow_comp_details) || latestConsentReq?.status === 'Approved' || req.user.role === 'admin';

  if (allowOfferCount || allowCompDetails) {
    appendLedgerEntry({
      actorUserId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role,
      action: 'HR_CONSENT_CHECK',
      details: `HR (${req.user.email}) checked verified offer status for candidate ${candidate.candidate_code} (compAuthorized=${allowCompDetails}).`,
    });
  }

  const authorizedOffers = allowCompDetails
    ? allOffers
        .filter((o) => o.share_comp_consent || req.user.role === 'admin')
        .map((o) => ({
          id: o.id,
          offerCode: o.offer_code,
          companyName: o.company_name,
          roleTitle: o.role_title,
          ctcAmount: o.ctc_amount,
          fixedAmount: o.fixed_amount,
          variableAmount: o.variable_amount,
          offerStatus: o.offer_status,
          verificationStatus: o.verification_status,
          joiningDate: o.joining_date,
        }))
    : [];

  res.json({
    candidate: {
      id: candidate.id,
      fullName: candidate.full_name,
      email: candidate.email,
      candidateCode: candidate.candidate_code,
      titleOrCampus: candidate.title_or_campus,
      isBlacklisted: Boolean(candidate.is_blacklisted),
      consentAllowOfferCheck: Boolean(candidate.consent_allow_offer_check),
      consentAllowCompDetails: Boolean(candidate.consent_allow_comp_details),
    },
    blacklistRecord,
    holdsAnotherOffer: allowOfferCount ? activeOffers.length > 0 : null,
    activeVerifiedOfferCount: allowOfferCount ? activeOffers.length : null,
    totalVerifiedOfferCount: allowOfferCount ? allOffers.length : null,
    compDetailsAuthorized: allowCompDetails,
    authorizedOffers,
    latestConsentRequest: latestConsentReq || null,
  });
});

// Consent Request Workflow
app.post('/api/consent/request', authMiddleware, requireRole('hr', 'company'), (req, res) => {
  const { candidateId, purpose } = req.body || {};
  const candidate = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'candidate'").get(candidateId);
  if (!candidate) return res.status(404).json({ error: 'Candidate not found.' });

  const org = req.user.organization_id ? db.prepare('SELECT name FROM organizations WHERE id = ?').get(req.user.organization_id) : null;
  const orgName = org ? org.name : req.user.email;

  const result = db.prepare(`
    INSERT INTO consent_requests (candidate_id, hr_user_id, hr_name, hr_org_name, status, purpose)
    VALUES (?, ?, ?, ?, 'Pending', ?)
  `).run(candidate.id, req.user.id, req.user.full_name, orgName, purpose || 'Verify active offer compensation during final recruitment evaluation.');

  createNotification(candidate.id, 'consent_request', 'Compensation Consent Request', `${req.user.full_name} (${orgName}) requested consent to view your verified offer compensation.`);

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: 'CONSENT_REQUESTED',
    details: `${orgName} requested compensation consent from candidate ${candidate.candidate_code}.`,
  });

  res.status(201).json({ request: db.prepare('SELECT * FROM consent_requests WHERE id = ?').get(result.lastInsertRowid) });
});

app.get('/api/consent/requests', authMiddleware, (req, res) => {
  if (req.user.role === 'candidate') {
    const rows = db.prepare('SELECT * FROM consent_requests WHERE candidate_id = ? ORDER BY id DESC').all(req.user.id);
    return res.json({ requests: rows });
  }
  const rows = db.prepare(`
    SELECT cr.*, u.full_name AS candidate_name, u.candidate_code
    FROM consent_requests cr
    JOIN users u ON u.id = cr.candidate_id
    WHERE cr.hr_user_id = ?
    ORDER BY cr.id DESC
  `).all(req.user.id);
  res.json({ requests: rows });
});

app.patch('/api/consent/requests/:id', authMiddleware, requireRole('candidate'), (req, res) => {
  const reqRow = db.prepare('SELECT * FROM consent_requests WHERE id = ? AND candidate_id = ?').get(req.params.id, req.user.id);
  if (!reqRow) return res.status(404).json({ error: 'Consent request not found.' });
  const { decision } = req.body || {};
  if (!['Approved', 'Denied'].includes(decision)) {
    return res.status(400).json({ error: 'Decision must be Approved or Denied.' });
  }

  db.prepare("UPDATE consent_requests SET status = ?, responded_at = datetime('now') WHERE id = ?").run(decision, reqRow.id);
  createNotification(reqRow.hr_user_id, 'consent_response', `Consent Request ${decision}`, `${req.user.full_name} ${decision.toLowerCase()} your compensation access request.`);

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: `CONSENT_${decision.toUpperCase()}`,
    details: `Candidate ${req.user.candidate_code} ${decision.toLowerCase()} compensation consent request #${reqRow.id} for ${reqRow.hr_org_name}.`,
  });

  res.json({ request: db.prepare('SELECT * FROM consent_requests WHERE id = ?').get(reqRow.id) });
});

// Public / Instant Offer Verifier (Masks PII!)
app.get('/api/verify/:query', (req, res) => {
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

// Transparency Dashboard (Strictly Aggregated — Zero Confidential PII)
app.get('/api/transparency/stats', (_req, res) => {
  const summary = db.prepare(`
    SELECT
      COUNT(*) AS totalOffers,
      SUM(CASE WHEN verification_status = 'Verified' THEN 1 ELSE 0 END) AS verifiedOffers,
      SUM(CASE WHEN verification_status = 'Pending Verification' THEN 1 ELSE 0 END) AS pendingOffers,
      SUM(CASE WHEN verification_status = 'Rejected' THEN 1 ELSE 0 END) AS rejectedOffers,
      ROUND(AVG(CASE WHEN verification_status = 'Verified' THEN ctc_amount END)) AS avgVerifiedCtc,
      MAX(CASE WHEN verification_status = 'Verified' THEN ctc_amount END) AS maxVerifiedCtc,
      MIN(CASE WHEN verification_status = 'Verified' THEN ctc_amount END) AS minVerifiedCtc
    FROM offers
  `).get();

  const byCompanyRole = db.prepare(`
    SELECT
      o.company_name AS companyName,
      o.role_title AS roleTitle,
      COUNT(*) AS offerCount,
      ROUND(AVG(o.ctc_amount)) AS avgCtc,
      ROUND(AVG(o.fixed_amount)) AS avgFixed,
      ROUND(AVG(o.variable_amount)) AS avgVariable,
      MIN(o.ctc_amount) AS minCtc,
      MAX(o.ctc_amount) AS maxCtc,
      SUM(CASE WHEN o.offer_status IN ('Accepted', 'Joined') THEN 1 ELSE 0 END) AS acceptedOrJoinedCount
    FROM offers o
    WHERE o.verification_status = 'Verified'
    GROUP BY o.company_name, o.role_title
    ORDER BY avgCtc DESC
  `).all();

  const statusBreakdown = db.prepare(`
    SELECT offer_status AS status, COUNT(*) AS count
    FROM offers
    WHERE verification_status = 'Verified'
    GROUP BY offer_status
  `).all();

  const fraudStats = db.prepare(`
    SELECT
      COUNT(*) AS totalReports,
      SUM(CASE WHEN status = 'Verified Fraud' THEN 1 ELSE 0 END) AS verifiedFraudCount,
      SUM(CASE WHEN status IN ('Reported', 'Under Investigation') THEN 1 ELSE 0 END) AS openInvestigations
    FROM fraud_reports
  `).get();

  const activeBlacklistCount = db.prepare("SELECT COUNT(*) AS cnt FROM blacklist_entries WHERE status != 'Reinstated'").get().cnt;

  res.json({
    summary,
    byCompanyRole,
    statusBreakdown,
    fraudStats,
    activeBlacklistCount,
    ledgerIntegrity: verifyLedgerChain(),
  });
});

// Organizations Management
app.get('/api/organizations', authMiddleware, (_req, res) => {
  const orgs = db.prepare('SELECT * FROM organizations ORDER BY id DESC').all();
  res.json({ organizations: orgs });
});

app.patch('/api/organizations/:id/verify', authMiddleware, requireRole('admin'), (req, res) => {
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.params.id);
  if (!org) return res.status(404).json({ error: 'Organization not found.' });
  const { verificationStatus } = req.body || {};
  if (!['Verified', 'Rejected', 'Pending'].includes(verificationStatus)) {
    return res.status(400).json({ error: 'Invalid organization verification status.' });
  }

  db.prepare(`
    UPDATE organizations
    SET verification_status = ?, verified_by = ?, verified_at = ?
    WHERE id = ?
  `).run(verificationStatus, req.user.id, verificationStatus === 'Verified' ? new Date().toISOString() : null, org.id);

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: 'ORGANIZATION_REVIEWED',
    details: `Admin marked organization "${org.name}" (${org.domain}) as ${verificationStatus}.`,
  });

  const orgUsers = db.prepare('SELECT id FROM users WHERE organization_id = ?').all(org.id);
  for (const u of orgUsers) {
    createNotification(u.id, 'org_status', `Organization ${verificationStatus}`, `${org.name} verification status updated to ${verificationStatus}.`);
  }

  res.json({ organization: db.prepare('SELECT * FROM organizations WHERE id = ?').get(org.id) });
});

// Fraud Reporting & Blacklist + Appeals
app.get('/api/fraud-reports', authMiddleware, (req, res) => {
  let rows = [];
  if (req.user.role === 'admin') {
    rows = db.prepare('SELECT * FROM fraud_reports ORDER BY id DESC').all();
  } else {
    rows = db.prepare('SELECT * FROM fraud_reports WHERE reporter_user_id = ? ORDER BY id DESC').all(req.user.id);
  }
  res.json({ reports: rows });
});

app.post('/api/fraud-reports', authMiddleware, (req, res) => {
  const { targetType, targetLabel, offerCode, reasonCategory, description, evidenceNotes } = req.body || {};
  if (!targetType || !targetLabel || !reasonCategory || !description) {
    return res.status(400).json({ error: 'Target type, target identifier, reason category, and description are required.' });
  }
  if (!['offer', 'user', 'organization'].includes(targetType)) {
    return res.status(400).json({ error: 'Invalid targetType.' });
  }

  let targetId = null;
  if (targetType === 'offer' && offerCode) {
    const o = db.prepare('SELECT id FROM offers WHERE upper(offer_code) = upper(?)').get(offerCode.trim());
    targetId = o ? o.id : null;
  } else if (targetType === 'user') {
    const u = db.prepare('SELECT id FROM users WHERE lower(email) = lower(?) OR lower(candidate_code) = lower(?)').get(targetLabel.trim(), targetLabel.trim());
    targetId = u ? u.id : null;
  } else if (targetType === 'organization') {
    const org = db.prepare('SELECT id FROM organizations WHERE lower(name) LIKE ? OR lower(domain) = lower(?)').get(`%${targetLabel.trim().toLowerCase()}%`, targetLabel.trim());
    targetId = org ? org.id : null;
  }

  const reportCode = `FR-2026-${Math.floor(100 + Math.random() * 899)}`;
  const evidenceHash = sha256Text(`${reportCode}|${targetLabel}|${evidenceNotes || description}`);

  const result = db.prepare(`
    INSERT INTO fraud_reports (
      report_code, reporter_user_id, reporter_name, reporter_role, target_type, target_id,
      target_label, offer_code, reason_category, description, evidence_hash, evidence_notes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Reported')
  `).run(
    reportCode,
    req.user.id,
    req.user.full_name,
    req.user.role,
    targetType,
    targetId,
    targetLabel.trim(),
    offerCode ? offerCode.trim().toUpperCase() : null,
    reasonCategory,
    description.trim(),
    evidenceHash,
    evidenceNotes || 'Submitted via VeriOffer Fraud Portal'
  );

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: 'FRAUD_REPORTED',
    details: `${req.user.full_name} filed fraud report ${reportCode} against ${targetType} "${targetLabel}" (${reasonCategory}).`,
  });

  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
  for (const adm of admins) {
    createNotification(adm.id, 'fraud_alert', `New Fraud Report ${reportCode}`, `${req.user.full_name} reported "${targetLabel}" for ${reasonCategory}.`);
  }

  res.status(201).json({ report: db.prepare('SELECT * FROM fraud_reports WHERE id = ?').get(result.lastInsertRowid) });
});

app.patch('/api/fraud-reports/:id/review', authMiddleware, requireRole('admin'), (req, res) => {
  const report = db.prepare('SELECT * FROM fraud_reports WHERE id = ?').get(req.params.id);
  if (!report) return res.status(404).json({ error: 'Fraud report not found.' });

  const { status, adminDecisionReason, addToBlacklist } = req.body || {};
  if (!['Under Investigation', 'Verified Fraud', 'Dismissed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid review status.' });
  }
  if (!adminDecisionReason || !adminDecisionReason.trim()) {
    return res.status(400).json({ error: 'An explicit investigation/decision reason is required for accountability.' });
  }

  db.prepare(`
    UPDATE fraud_reports
    SET status = ?, admin_decision_reason = ?, reviewed_by = ?, reviewed_at = datetime('now')
    WHERE id = ?
  `).run(status, adminDecisionReason.trim(), req.user.id, report.id);

  // If verified fraud on an offer, reject the offer
  if (status === 'Verified Fraud' && report.offer_code) {
    db.prepare("UPDATE offers SET verification_status = 'Rejected', verification_notes = ? WHERE upper(offer_code) = upper(?)")
      .run(`Rejected via Fraud Investigation ${report.report_code}: ${adminDecisionReason}`, report.offer_code);
  }

  // Optionally add target entity to blacklist
  let blacklistEntry = null;
  if (status === 'Verified Fraud' && addToBlacklist) {
    let entityType = report.target_type === 'organization' ? 'organization' : 'user';
    let entityId = report.target_id;
    let entityLabel = report.target_label;
    let entityIdentifier = report.target_label;

    if (report.target_type === 'offer' && report.offer_code) {
      const off = db.prepare('SELECT * FROM offers WHERE upper(offer_code) = upper(?)').get(report.offer_code);
      if (off) {
        if (off.source_type === 'candidate_uploaded' && off.candidate_id) {
          entityType = 'user';
          entityId = off.candidate_id;
          entityLabel = off.candidate_name;
          entityIdentifier = off.candidate_email;
        } else if (off.company_id) {
          entityType = 'organization';
          entityId = off.company_id;
          entityLabel = off.company_name;
          entityIdentifier = off.company_name;
        }
      }
    }

    if (entityId) {
      if (entityType === 'user') {
        db.prepare('UPDATE users SET is_blacklisted = 1 WHERE id = ?').run(entityId);
        createNotification(entityId, 'blacklist_notice', 'Account Flagged on Blacklist', `Flagged under ${report.report_code}: ${adminDecisionReason}. You may submit an appeal.`);
      } else {
        db.prepare('UPDATE organizations SET is_blacklisted = 1 WHERE id = ?').run(entityId);
      }

      const blRes = db.prepare(`
        INSERT INTO blacklist_entries (entity_type, entity_id, entity_label, entity_identifier, fraud_report_id, reason, status, decided_by)
        VALUES (?, ?, ?, ?, ?, ?, 'Active', ?)
      `).run(entityType, entityId, entityLabel, entityIdentifier, report.id, adminDecisionReason.trim(), req.user.id);
      blacklistEntry = db.prepare('SELECT * FROM blacklist_entries WHERE id = ?').get(blRes.lastInsertRowid);
    }
  }

  createNotification(report.reporter_user_id, 'fraud_update', `Report ${report.report_code} Updated`, `Status changed to ${status}: ${adminDecisionReason}`);

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: 'FRAUD_REPORT_REVIEWED',
    details: `Admin reviewed ${report.report_code} -> ${status}. Reason: ${adminDecisionReason}${blacklistEntry ? ' (Entity blacklisted)' : ''}.`,
  });

  res.json({ report: db.prepare('SELECT * FROM fraud_reports WHERE id = ?').get(report.id), blacklistEntry });
});

app.get('/api/blacklist', authMiddleware, (req, res) => {
  let rows = [];
  if (req.user.role === 'admin' || req.user.role === 'hr' || req.user.role === 'company') {
    rows = db.prepare('SELECT * FROM blacklist_entries ORDER BY id DESC').all();
  } else {
    rows = db.prepare("SELECT * FROM blacklist_entries WHERE (entity_type = 'user' AND entity_id = ?) OR entity_type = 'organization' ORDER BY id DESC").all(req.user.id);
  }
  res.json({ blacklist: rows });
});

app.post('/api/blacklist/:id/appeal', authMiddleware, (req, res) => {
  const entry = db.prepare('SELECT * FROM blacklist_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Blacklist record not found.' });

  const isTargetUser = entry.entity_type === 'user' && entry.entity_id === req.user.id;
  const isTargetOrgMember = entry.entity_type === 'organization' && req.user.organization_id === entry.entity_id;
  if (!isTargetUser && !isTargetOrgMember && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only the flagged entity can submit an appeal.' });
  }

  const { appealText } = req.body || {};
  if (!appealText || appealText.trim().length < 10) {
    return res.status(400).json({ error: 'Please provide a clear explanation (at least 10 characters) for your appeal.' });
  }

  db.prepare(`
    UPDATE blacklist_entries
    SET status = 'Under Appeal', appeal_text = ?, appeal_submitted_at = datetime('now'), updated_at = datetime('now')
    WHERE id = ?
  `).run(appealText.trim(), entry.id);

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: 'BLACKLIST_APPEAL_FILED',
    details: `Appeal submitted for blacklist entry #${entry.id} (${entry.entity_label}).`,
  });

  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
  for (const adm of admins) {
    createNotification(adm.id, 'appeal_submitted', 'Blacklist Appeal Submitted', `${entry.entity_label} submitted an appeal for review.`);
  }

  res.json({ entry: db.prepare('SELECT * FROM blacklist_entries WHERE id = ?').get(entry.id) });
});

app.patch('/api/blacklist/:id/decide', authMiddleware, requireRole('admin'), (req, res) => {
  const entry = db.prepare('SELECT * FROM blacklist_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Blacklist record not found.' });

  const { status, decisionReason } = req.body || {};
  if (!['Active', 'Reinstated'].includes(status)) {
    return res.status(400).json({ error: 'Decision status must be Active (upheld) or Reinstated.' });
  }
  if (!decisionReason || !decisionReason.trim()) {
    return res.status(400).json({ error: 'Decision reason is required.' });
  }

  db.prepare(`
    UPDATE blacklist_entries
    SET status = ?, appeal_decision_reason = ?, decided_by = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(status, decisionReason.trim(), req.user.id, entry.id);

  if (status === 'Reinstated') {
    if (entry.entity_type === 'user') {
      db.prepare('UPDATE users SET is_blacklisted = 0 WHERE id = ?').run(entry.entity_id);
      createNotification(entry.entity_id, 'appeal_approved', 'Blacklist Appeal Approved — Reinstated', `Your account has been reinstated: ${decisionReason}`);
    } else {
      db.prepare('UPDATE organizations SET is_blacklisted = 0 WHERE id = ?').run(entry.entity_id);
    }
  } else if (entry.entity_type === 'user') {
    createNotification(entry.entity_id, 'appeal_denied', 'Blacklist Appeal Upheld', `Your appeal was reviewed and the blacklist remains active: ${decisionReason}`);
  }

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: status === 'Reinstated' ? 'BLACKLIST_REINSTATED' : 'BLACKLIST_UPHELD',
    details: `Admin decided blacklist entry #${entry.id} (${entry.entity_label}) -> ${status}. Reason: ${decisionReason}`,
  });

  res.json({ entry: db.prepare('SELECT * FROM blacklist_entries WHERE id = ?').get(entry.id) });
});

// Global Tamper-Evident Audit Ledger
app.get('/api/ledger', authMiddleware, (req, res) => {
  const chain = verifyLedgerChain();
  const entries = req.user.role === 'admin'
    ? db.prepare('SELECT * FROM audit_ledger ORDER BY id DESC LIMIT 100').all()
    : db.prepare('SELECT * FROM audit_ledger WHERE actor_user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json({ chain, entries });
});

// =========================================================================
// RECRUITMENT FEED (Jobs & Freelancing) & APPLICANT REVIEW WORKFLOW
// =========================================================================

app.get('/api/recruitments', authMiddleware, (req, res) => {
  const rows = db.prepare(`
    SELECT r.*, org.verification_status AS org_verification_status, org.is_blacklisted AS org_blacklisted, org.domain AS org_domain
    FROM recruitments r
    LEFT JOIN organizations org ON org.id = r.company_id
    WHERE r.status = 'Active' AND COALESCE(org.is_blacklisted, 0) = 0
    ORDER BY r.id DESC
  `).all();

  const myApps = req.user.role === 'candidate'
    ? db.prepare('SELECT recruitment_id, id, status FROM job_applications WHERE candidate_id = ?').all(req.user.id)
    : [];
  const appMap = new Map(myApps.map((a) => [a.recruitment_id, a]));

  const enriched = rows.map((r) => ({
    ...r,
    myApplication: appMap.get(r.id) || null,
  }));
  res.json({ recruitments: enriched });
});

app.post('/api/recruitments', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
  const { title, profession, jobType, location, compRange, description, skillsCsv, bannerTheme } = req.body || {};
  if (!title || !profession || !compRange || !description) {
    return res.status(400).json({ error: 'Title, profession, compensation range, and description are required.' });
  }
  const org = req.user.organization_id
    ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.user.organization_id)
    : null;
  const companyName = org ? org.name : (req.body.companyName || 'Verified Partner Corp');
  const companyId = org ? org.id : null;

  const result = db.prepare(`
    INSERT INTO recruitments (company_id, company_name, posted_by_user_id, title, profession, job_type, location, comp_range, description, skills_csv, banner_theme)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    companyId,
    companyName,
    req.user.id,
    title.trim(),
    profession.trim(),
    ['Full-Time', 'Freelance', 'Internship', 'Contract'].includes(jobType) ? jobType : 'Full-Time',
    (location || 'Remote / Hybrid').trim(),
    compRange.trim(),
    description.trim(),
    (skillsCsv || '').trim(),
    bannerTheme || 'indigo'
  );

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: 'RECRUITMENT_POSTED',
    details: `${companyName} posted ${jobType || 'Full-Time'} opening "${title}" for ${profession}.`,
  });

  res.status(201).json({ recruitment: db.prepare('SELECT * FROM recruitments WHERE id = ?').get(result.lastInsertRowid) });
});

// Candidate applies to a recruitment & uploads resume
app.post('/api/recruitments/:id/apply', authMiddleware, requireRole('candidate'), upload.single('resume'), (req, res) => {
  try {
    if (req.user.is_blacklisted) {
      return res.status(403).json({ error: 'Blacklisted accounts cannot submit applications.' });
    }
    const rec = db.prepare('SELECT * FROM recruitments WHERE id = ? AND status = \'Active\'').get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Recruitment posting not found or closed.' });

    const duplicate = db.prepare('SELECT id FROM job_applications WHERE recruitment_id = ? AND candidate_id = ?').get(rec.id, req.user.id);
    if (duplicate) {
      return res.status(409).json({ error: 'You have already applied to this recruitment.' });
    }

    const { description } = req.body || {};
    const fileBuf = req.file ? req.file.buffer : null;
    const resumeFilename = req.file ? req.file.originalname : `${req.user.full_name.replace(/\s+/g, '_')}_Resume.txt`;
    const resumeTextFallback = Buffer.from(
      `RESUME — ${req.user.full_name}\nProfession: ${req.user.profession || rec.profession}\nEmail: ${req.user.email}\nPhone: ${req.user.phone || 'N/A'}\nSummary: ${description || req.user.bio || ''}`,
      'utf8'
    );
    const dataToStore = fileBuf && fileBuf.length > 0 ? fileBuf : resumeTextFallback;
    const resumeHash = sha256Text(dataToStore.toString('base64').slice(0, 6000));
    const resumePath = `resume_${rec.id}_${req.user.id}_${Date.now()}.enc`;
    fs.writeFileSync(path.join(VAULT_PATH, resumePath), encryptBuffer(dataToStore));

    const result = db.prepare(`
      INSERT INTO job_applications (
        recruitment_id, candidate_id, company_id, company_name, profession,
        applicant_name, applicant_email, applicant_phone, applicant_gender,
        applicant_description, resume_path, resume_filename, resume_hash, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Review')
    `).run(
      rec.id,
      req.user.id,
      rec.company_id,
      rec.company_name,
      req.user.profession || rec.profession,
      req.user.full_name,
      req.user.email,
      req.user.phone || '',
      req.user.gender || 'Prefer not to say',
      (description || req.user.bio || `Applying for ${rec.title} (${rec.profession}).`).trim(),
      resumePath,
      resumeFilename,
      resumeHash
    );

    if (rec.posted_by_user_id) {
      createNotification(
        rec.posted_by_user_id,
        'new_applicant',
        'New Job Applicant Received',
        `${req.user.full_name} (${req.user.profession || rec.profession}) applied for "${rec.title}".`
      );
    }

    appendLedgerEntry({
      actorUserId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role,
      action: 'JOB_APPLIED',
      details: `Candidate ${req.user.full_name} applied to ${rec.company_name} — ${rec.title} (${rec.profession}) with resume "${resumeFilename}".`,
    });

    res.status(201).json({ application: db.prepare('SELECT * FROM job_applications WHERE id = ?').get(result.lastInsertRowid) });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to submit application.' });
  }
});

// Candidate's Applied Jobs list
app.get('/api/applications/mine', authMiddleware, requireRole('candidate'), (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, r.title AS recruitment_title, r.job_type, r.location, r.comp_range
    FROM job_applications a
    JOIN recruitments r ON r.id = a.recruitment_id
    WHERE a.candidate_id = ?
    ORDER BY a.id DESC
  `).all(req.user.id);
  res.json({ applications: rows });
});

// HR Job Applicants Inbox (filters by HR's company + optional profession; hides private contact details until HR clicks Contact!)
app.get('/api/hr/applications', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
  const professionFilter = String(req.query.profession || '').trim().toLowerCase();
  let rows = [];
  if (req.user.role === 'admin') {
    rows = db.prepare(`
      SELECT a.*, r.title AS recruitment_title, r.job_type, r.profession AS recruitment_profession, u.credential_doc_name, u.title_or_campus
      FROM job_applications a
      JOIN recruitments r ON r.id = a.recruitment_id
      LEFT JOIN users u ON u.id = a.candidate_id
      ORDER BY a.id DESC
    `).all();
  } else {
    const org = req.user.organization_id ? db.prepare('SELECT * FROM organizations WHERE id = ?').get(req.user.organization_id) : null;
    if (org) {
      rows = db.prepare(`
        SELECT a.*, r.title AS recruitment_title, r.job_type, r.profession AS recruitment_profession, u.credential_doc_name, u.title_or_campus
        FROM job_applications a
        JOIN recruitments r ON r.id = a.recruitment_id
        LEFT JOIN users u ON u.id = a.candidate_id
        WHERE a.company_id = ? OR lower(a.company_name) LIKE ? OR r.posted_by_user_id = ?
        ORDER BY a.id DESC
      `).all(org.id, `%${org.name.toLowerCase()}%`, req.user.id);
    } else {
      rows = db.prepare(`
        SELECT a.*, r.title AS recruitment_title, r.job_type, r.profession AS recruitment_profession, u.credential_doc_name, u.title_or_campus
        FROM job_applications a
        JOIN recruitments r ON r.id = a.recruitment_id
        LEFT JOIN users u ON u.id = a.candidate_id
        WHERE r.posted_by_user_id = ?
        ORDER BY a.id DESC
      `).all(req.user.id);
    }
  }

  const filtered = professionFilter
    ? rows.filter((r) => String(r.profession || '').toLowerCase().includes(professionFilter) || String(r.recruitment_profession || '').toLowerCase().includes(professionFilter))
    : rows;

  // Professional privacy gate: mask email/phone until HR explicitly chooses Contact
  const sanitized = filtered.map((a) => {
    const unlocked = a.status === 'Shortlisted / Contacted' || req.user.role === 'admin';
    return {
      ...a,
      contactUnlocked: unlocked,
      applicant_email: unlocked ? a.applicant_email : 'Protected (Click Contact to Unlock)',
      applicant_phone: unlocked ? a.applicant_phone : 'Protected (Click Contact to Unlock)',
    };
  });

  res.json({ applications: sanitized });
});

// HR Decision on Applicant: DENY ('Rejected') or CONTACT ('Shortlisted / Contacted')
app.patch('/api/hr/applications/:id/decision', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
  const appRow = db.prepare(`
    SELECT a.*, r.title AS recruitment_title, r.posted_by_user_id
    FROM job_applications a
    JOIN recruitments r ON r.id = a.recruitment_id
    WHERE a.id = ?
  `).get(req.params.id);
  if (!appRow) return res.status(404).json({ error: 'Application not found.' });

  if (req.user.role !== 'admin') {
    const owns = (req.user.organization_id && appRow.company_id === req.user.organization_id) || appRow.posted_by_user_id === req.user.id;
    if (!owns) return res.status(403).json({ error: 'Not authorized to review applicants for another company.' });
  }

  const { decision, message } = req.body || {};
  if (!['Shortlisted / Contacted', 'Rejected'].includes(decision)) {
    return res.status(400).json({ error: 'Decision must be "Shortlisted / Contacted" or "Rejected".' });
  }

  const defaultMsg = decision === 'Rejected'
    ? `Thank you for applying to ${appRow.company_name} for ${appRow.recruitment_title}. After reviewing your profile, we are moving forward with other candidates.`
    : `${appRow.company_name} shortlisted your application for ${appRow.recruitment_title} and unlocked your contact profile to reach out.`;

  const finalMsg = (message && message.trim()) ? message.trim() : defaultMsg;

  db.prepare(`
    UPDATE job_applications
    SET status = ?, hr_message = ?, reviewed_by_hr_id = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(decision, finalMsg, req.user.id, appRow.id);

  createNotification(
    appRow.candidate_id,
    decision === 'Rejected' ? 'application_rejected' : 'application_contacted',
    decision === 'Rejected' ? `Application Update: ${appRow.company_name}` : `HR Wants to Contact You: ${appRow.company_name}`,
    finalMsg
  );

  if (appRow.applicant_email && !appRow.applicant_email.endsWith('.test')) {
    sendAlertEmail({
      to: appRow.applicant_email,
      subject: `work_with_company.com — Application ${decision === 'Rejected' ? 'Update' : 'Shortlisted'} (${appRow.company_name})`,
      heading: `${appRow.company_name} — ${appRow.recruitment_title}`,
      bodyText: finalMsg,
    }).catch(() => {});
  }

  appendLedgerEntry({
    actorUserId: req.user.id,
    actorName: req.user.full_name,
    actorRole: req.user.role,
    action: decision === 'Rejected' ? 'APPLICATION_DENIED' : 'APPLICATION_CONTACTED',
    details: `HR ${req.user.full_name} marked application #${appRow.id} (${appRow.applicant_name} for ${appRow.recruitment_title}) as ${decision}.`,
  });

  const updated = db.prepare(`
    SELECT a.*, r.title AS recruitment_title, r.job_type, u.credential_doc_name, u.title_or_campus, u.candidate_code
    FROM job_applications a
    JOIN recruitments r ON r.id = a.recruitment_id
    LEFT JOIN users u ON u.id = a.candidate_id
    WHERE a.id = ?
  `).get(appRow.id);

  const unlocked = updated.status === 'Shortlisted / Contacted' || req.user.role === 'admin';
  res.json({
    application: {
      ...updated,
      contactUnlocked: unlocked,
      applicant_email: unlocked ? updated.applicant_email : 'Protected',
      applicant_phone: unlocked ? updated.applicant_phone : 'Protected',
    },
  });
});

// Download decrypted applicant resume from AES-256-GCM vault
app.get('/api/applications/:id/resume', authMiddleware, (req, res) => {
  const appRow = db.prepare(`
    SELECT a.*, r.posted_by_user_id
    FROM job_applications a
    JOIN recruitments r ON r.id = a.recruitment_id
    WHERE a.id = ?
  `).get(req.params.id);
  if (!appRow) return res.status(404).json({ error: 'Application not found.' });

  const allowed =
    req.user.role === 'admin' ||
    appRow.candidate_id === req.user.id ||
    (req.user.organization_id && appRow.company_id === req.user.organization_id) ||
    appRow.posted_by_user_id === req.user.id;
  if (!allowed) return res.status(403).json({ error: 'Unauthorized resume access.' });

  if (!appRow.resume_path) {
    return res.type('text/plain').send(`Resume Summary — ${appRow.applicant_name}\nProfession: ${appRow.profession}\nDescription: ${appRow.applicant_description}`);
  }
  const fullPath = path.join(VAULT_PATH, appRow.resume_path);
  if (!fs.existsSync(fullPath)) {
    return res.type('text/plain').send(`Resume Summary — ${appRow.applicant_name}\nProfession: ${appRow.profession}\nDescription: ${appRow.applicant_description}`);
  }
  const decrypted = decryptBuffer(fs.readFileSync(fullPath));
  res.setHeader('Content-Disposition', `attachment; filename="${appRow.resume_filename || `resume_${appRow.id}.txt`}"`);
  res.send(decrypted);
});

// Download decrypted user credential doc (Degree image or HR Company Allowance document)
app.get('/api/users/:id/credential-doc', authMiddleware, (req, res) => {
  const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!targetUser) return res.status(404).json({ error: 'User not found.' });
  const allowed = req.user.role === 'admin' || req.user.role === 'hr' || req.user.role === 'company' || req.user.id === targetUser.id;
  if (!allowed) return res.status(403).json({ error: 'Unauthorized credential document access.' });
  if (!targetUser.credential_doc_path) return res.status(404).json({ error: 'No credential document uploaded for this user.' });
  const fullPath = path.join(VAULT_PATH, targetUser.credential_doc_path);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Credential document missing from vault.' });
  const decrypted = decryptBuffer(fs.readFileSync(fullPath));
  res.setHeader('Content-Disposition', `attachment; filename="${targetUser.credential_doc_name || 'credential_doc'}"`);
  res.send(decrypted);
});

// Serve built frontend in production when dist exists
const distPath = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

app.listen(PORT, async () => {
  console.log(`VeriOffer API running on http://localhost:${PORT}`);
  const smtp = await verifySmtpConnection();
  if (smtp.ok) {
    console.log(`Gmail SMTP ready (${smtp.sender}).`);
  } else {
    console.warn(`Gmail SMTP unavailable: ${smtp.reason}`);
  }
  const connected = await connectMongo();
  if (connected) {
    await syncAllToMongo(db);
    console.log('Initial dataset synced to MongoDB Atlas.');
  }
});
