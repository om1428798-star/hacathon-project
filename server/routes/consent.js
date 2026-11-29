import { Router } from 'express';
import { db, appendLedgerEntry, createNotification } from '../db.js';
import { authMiddleware, requireRole } from '../middleware/auth.js';
import { sanitizeUser } from '../middleware/auth.js';

export function createConsentRouter() {
  const router = Router();

  // Candidate Consent Controls
  router.patch('/candidate/consent', authMiddleware, requireRole('candidate'), (req, res) => {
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
      const offer = db.prepare('SELECT * FROM offers WHERE id = ? AND (candidate_id = ? OR lower(candidate_email) = ?)').get(
        offerId,
        req.user.id,
        req.user.email.toLowerCase()
      );
      if (offer) {
        db.prepare("UPDATE offers SET share_comp_consent = ?, updated_at = datetime('now') WHERE id = ?").run(shareCompConsent ? 1 : 0, offer.id);
      }
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: sanitizeUser(updated) });
  });

  // Notifications
  router.get('/notifications', authMiddleware, (req, res) => {
    const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(req.user.id);
    res.json({ notifications: rows });
  });

  router.post('/notifications/read-all', authMiddleware, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    res.json({ ok: true });
  });

  // HR Candidate Cross-Offer & Consent Check
  router.get('/hr/candidate-check', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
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
  router.post('/consent/request', authMiddleware, requireRole('hr', 'company'), (req, res) => {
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

  router.get('/consent/requests', authMiddleware, (req, res) => {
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

  router.patch('/consent/requests/:id', authMiddleware, requireRole('candidate'), (req, res) => {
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

  return router;
}
