import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, VAULT_PATH, appendLedgerEntry, verifyLedgerChain } from '../db.js';
import { hashPassword, verifyPassword, signToken, verifyToken, encryptBuffer, sha256Text } from '../crypto.js';
import { getMongoStatus, MongoEmailOtp } from '../mongo.js';
import { isMailerConfigured, verifySmtpConnection, sendVerificationOtpEmail } from '../mailer.js';
import { authMiddleware, sanitizeUser, normalizePhone } from '../middleware/auth.js';
import { createRateLimiter, upload } from '../middleware/security.js';

const MAX_OTP_ATTEMPTS = 5;

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: 'Too many authentication attempts. Please wait a minute and try again.',
});

async function issueAndSendOtp(user) {
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const otpHash = sha256Text(`${cleanEmail}:${otp}`);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  // Invalidate prior unverified OTPs for this email before issuing a fresh one
  db.prepare('UPDATE email_otps SET verified = -1 WHERE lower(email) = ? AND verified = 0').run(cleanEmail);

  db.prepare('INSERT INTO email_otps (email, otp_hash, expires_at, attempts) VALUES (?, ?, ?, 0)').run(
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

/**
 * Shared OTP verification helper with expiry and brute-force attempt tracking.
 */
function verifyOtpRecord(cleanEmail, rawOtp) {
  const cleanOtp = String(rawOtp || '').replace(/\s+/g, '');
  if (!cleanEmail || !cleanOtp) {
    return { ok: false, status: 400, error: 'Gmail address and 6-digit OTP are required.' };
  }

  const latestPending = db.prepare(`
    SELECT * FROM email_otps
    WHERE lower(email) = ? AND verified = 0
    ORDER BY id DESC LIMIT 1
  `).get(cleanEmail);

  if (!latestPending) {
    return { ok: false, status: 400, error: 'No active OTP found. Please request a fresh OTP.' };
  }
  if (new Date(latestPending.expires_at).getTime() < Date.now()) {
    return { ok: false, status: 400, error: 'OTP has expired. Please request a fresh OTP.' };
  }
  if ((latestPending.attempts || 0) >= MAX_OTP_ATTEMPTS) {
    db.prepare('UPDATE email_otps SET verified = -1 WHERE id = ?').run(latestPending.id);
    return { ok: false, status: 429, error: 'Too many invalid OTP attempts. Please request a new OTP.' };
  }

  const expectedHash = sha256Text(`${cleanEmail}:${cleanOtp}`);
  if (latestPending.otp_hash !== expectedHash) {
    db.prepare('UPDATE email_otps SET attempts = attempts + 1 WHERE id = ?').run(latestPending.id);
    return { ok: false, status: 400, error: 'Invalid 6-digit OTP code.' };
  }

  db.prepare('UPDATE email_otps SET verified = 1 WHERE id = ?').run(latestPending.id);
  return { ok: true, row: latestPending };
}

export function createAuthRouter() {
  const router = Router();

  router.get('/health', async (req, res) => {
    const smtp = req.query.checkSmtp === '1' ? await verifySmtpConnection() : undefined;
    res.json({
      ok: true,
      service: 'OfferTrust API',
      ledger: verifyLedgerChain(),
      mongo: getMongoStatus(),
      mailer: {
        configured: isMailerConfigured(),
        sender: (process.env.SENDER_EMAIL || '').trim() || null,
        smtp,
      },
    });
  });

  router.get('/demo-accounts', (_req, res) => {
    const accounts = db.prepare(`
      SELECT u.email, u.full_name, u.role, u.title_or_campus, o.name AS org_name
      FROM users u
      LEFT JOIN organizations o ON o.id = u.organization_id
      WHERE u.email IN ('aarav@campus.edu', 'priya@campus.edu', 'hr@techcorp.io', 'talent@finscale.com', 'admin@verioffer.edu', 'fake.candidate@mail.test')
      ORDER BY u.id ASC
    `).all();
    res.json({ accounts });
  });

  router.post('/auth/send-gmail-otp', authLimiter, async (req, res) => {
    const { email, fullName, role } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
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

    res.json({ email: cleanEmail, emailSent: true });
  });

  router.post('/auth/check-gmail-otp', authLimiter, (req, res) => {
    const { email, otp } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const result = verifyOtpRecord(cleanEmail, otp);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const gmailVerificationToken = signToken({ verifiedEmail: cleanEmail, purpose: 'gmail_otp' }, 1800);
    res.json({ verified: true, email: cleanEmail, gmailVerificationToken });
  });

  router.post('/auth/register', authLimiter, upload.single('credentialDoc'), async (req, res) => {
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
      } else if (!String(organizationName || '').trim() || !String(organizationDomain || '').trim() || !String(registrationNumber || '').trim()) {
        return res.status(400).json({ error: 'Company Name, Corporate Domain, and Company Registration / CIN are mandatory for HR accounts.' });
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const existing = db.prepare("SELECT id FROM users WHERE lower(email) = ? OR (phone != '' AND phone = ?)").get(cleanEmail, cleanPhone);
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

      const credName = req.file.originalname;
      const credHash = sha256Text(req.file.buffer.toString('base64').slice(0, 5000));
      const credPath = `cred_${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}.enc`;
      fs.writeFileSync(path.join(VAULT_PATH, credPath), encryptBuffer(req.file.buffer));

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
        details: `Registered ${user.role} account (${user.email}, ${cleanPhone}) with verified credential doc "${credName}"${preVerified ? ' [Gmail OTP Verified].' : '; awaiting Gmail OTP verification.'}`,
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

  router.post('/auth/verify-email', authLimiter, (req, res) => {
    const { email, otp } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(cleanEmail);
    if (!user) return res.status(404).json({ error: 'Account not found.' });

    const check = verifyOtpRecord(cleanEmail, otp);
    if (!check.ok) {
      return res.status(check.status).json({ error: check.error });
    }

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

  router.post('/auth/resend-otp', authLimiter, async (req, res) => {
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
    res.json({ emailSent: true });
  });

  router.post('/auth/login', authLimiter, (req, res) => {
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

  router.get('/auth/me', authMiddleware, (req, res) => {
    const unread = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).cnt;
    res.json({ user: sanitizeUser(req.user), unreadNotifications: unread });
  });

  return router;
}
