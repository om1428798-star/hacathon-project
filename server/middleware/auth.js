import { db } from '../db.js';
import { verifyToken } from '../crypto.js';

/**
 * Strips sensitive fields (password_hash, vault paths) before returning a user object.
 */
export function sanitizeUser(u) {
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

/**
 * Verifies Bearer JWT and attaches the authenticated user record to req.user.
 */
export function authMiddleware(req, res, next) {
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

/**
 * Enforces role-based access control (RBAC) for protected endpoints.
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Access restricted to roles: ${roles.join(', ')}` });
    }
    next();
  };
}

export function normalizePhone(phone) {
  return String(phone || '').replace(/[^\d+]/g, '').trim();
}

export function maskName(name) {
  return String(name || 'Candidate')
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : part[0] + '*'.repeat(Math.min(4, part.length - 1))))
    .join(' ');
}

export function generateOfferCode() {
  const num = Math.floor(1000 + Math.random() * 9000);
  const candidate = `VO-2026-${num}`;
  const exists = db.prepare('SELECT id FROM offers WHERE offer_code = ?').get(candidate);
  return exists ? `VO-2026-${Date.now().toString().slice(-5)}` : candidate;
}
