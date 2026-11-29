import { Router } from 'express';
import { db, appendLedgerEntry, verifyLedgerChain, createNotification } from '../db.js';
import { sha256Text } from '../crypto.js';
import { authMiddleware, requireRole } from '../middleware/auth.js';
import { parsePagination } from '../middleware/security.js';

export function createGovernanceRouter() {
  const router = Router();

  // Transparency Dashboard (Strictly Aggregated — Zero Confidential PII)
  router.get('/transparency/stats', (_req, res) => {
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
  router.get('/organizations', authMiddleware, (_req, res) => {
    const orgs = db.prepare('SELECT * FROM organizations ORDER BY id DESC').all();
    res.json({ organizations: orgs });
  });

  router.patch('/organizations/:id/verify', authMiddleware, requireRole('admin'), (req, res) => {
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
  router.get('/fraud-reports', authMiddleware, (req, res) => {
    const { limit, offset } = parsePagination(req.query, 100, 200);
    const rows = req.user.role === 'admin'
      ? db.prepare('SELECT * FROM fraud_reports ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset)
      : db.prepare('SELECT * FROM fraud_reports WHERE reporter_user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?').all(req.user.id, limit, offset);
    res.json({ reports: rows });
  });

  router.post('/fraud-reports', authMiddleware, (req, res) => {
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
      evidenceNotes || 'Submitted via OfferTrust Fraud Portal'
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

  router.patch('/fraud-reports/:id/review', authMiddleware, requireRole('admin'), (req, res) => {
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

    if (status === 'Verified Fraud' && report.offer_code) {
      db.prepare("UPDATE offers SET verification_status = 'Rejected', verification_notes = ? WHERE upper(offer_code) = upper(?)")
        .run(`Rejected via Fraud Investigation ${report.report_code}: ${adminDecisionReason}`, report.offer_code);
    }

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

  router.get('/blacklist', authMiddleware, (req, res) => {
    const rows = (req.user.role === 'admin' || req.user.role === 'hr' || req.user.role === 'company')
      ? db.prepare('SELECT * FROM blacklist_entries ORDER BY id DESC').all()
      : db.prepare("SELECT * FROM blacklist_entries WHERE (entity_type = 'user' AND entity_id = ?) OR entity_type = 'organization' ORDER BY id DESC").all(req.user.id);
    res.json({ blacklist: rows });
  });

  router.post('/blacklist/:id/appeal', authMiddleware, (req, res) => {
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

  router.patch('/blacklist/:id/decide', authMiddleware, requireRole('admin'), (req, res) => {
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
  router.get('/ledger', authMiddleware, (req, res) => {
    const { limit, offset } = parsePagination(req.query, 100, 200);
    const chain = verifyLedgerChain();
    const entries = req.user.role === 'admin'
      ? db.prepare('SELECT * FROM audit_ledger ORDER BY id DESC LIMIT ? OFFSET ?').all(limit, offset)
      : db.prepare('SELECT * FROM audit_ledger WHERE actor_user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?').all(req.user.id, Math.min(limit, 50), offset);
    res.json({ chain, entries });
  });

  return router;
}
