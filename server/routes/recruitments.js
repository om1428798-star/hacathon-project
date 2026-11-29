import fs from 'node:fs';
import { Router } from 'express';
import { db, VAULT_PATH, appendLedgerEntry, createNotification } from '../db.js';
import { encryptBuffer, decryptBuffer, sha256Text } from '../crypto.js';
import { authMiddleware, requireRole } from '../middleware/auth.js';
import { parsePagination, safeVaultPath, sanitizeFilename, upload } from '../middleware/security.js';

export function createRecruitmentsRouter() {
  const router = Router();

  router.get('/recruitments', authMiddleware, (req, res) => {
    const { limit, offset } = parsePagination(req.query, 50, 100);
    const rows = db.prepare(`
      SELECT r.*, org.verification_status AS org_verification_status, org.is_blacklisted AS org_blacklisted, org.domain AS org_domain
      FROM recruitments r
      LEFT JOIN organizations org ON org.id = r.company_id
      WHERE r.status = 'Active' AND COALESCE(org.is_blacklisted, 0) = 0
      ORDER BY r.id DESC LIMIT ? OFFSET ?
    `).all(limit, offset);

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

  router.post('/recruitments', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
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

  router.post('/recruitments/:id/apply', authMiddleware, requireRole('candidate'), upload.single('resume'), (req, res) => {
    try {
      if (req.user.is_blacklisted) {
        return res.status(403).json({ error: 'Blacklisted accounts cannot submit applications.' });
      }
      const rec = db.prepare("SELECT * FROM recruitments WHERE id = ? AND status = 'Active'").get(req.params.id);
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
      fs.writeFileSync(safeVaultPath(VAULT_PATH, resumePath), encryptBuffer(dataToStore));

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

  router.get('/applications/mine', authMiddleware, requireRole('candidate'), (req, res) => {
    const rows = db.prepare(`
      SELECT a.*, r.title AS recruitment_title, r.job_type, r.location, r.comp_range
      FROM job_applications a
      JOIN recruitments r ON r.id = a.recruitment_id
      WHERE a.candidate_id = ?
      ORDER BY a.id DESC
    `).all(req.user.id);
    res.json({ applications: rows });
  });

  router.get('/hr/applications', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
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

  router.patch('/hr/applications/:id/decision', authMiddleware, requireRole('hr', 'company', 'admin'), (req, res) => {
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

  router.get('/applications/:id/resume', authMiddleware, (req, res) => {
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
    const fullPath = safeVaultPath(VAULT_PATH, appRow.resume_path);
    if (!fs.existsSync(fullPath)) {
      return res.type('text/plain').send(`Resume Summary — ${appRow.applicant_name}\nProfession: ${appRow.profession}\nDescription: ${appRow.applicant_description}`);
    }
    const decrypted = decryptBuffer(fs.readFileSync(fullPath));
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(appRow.resume_filename, `resume_${appRow.id}.txt`)}"`);
    res.send(decrypted);
  });

  router.get('/users/:id/credential-doc', authMiddleware, (req, res) => {
    const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!targetUser) return res.status(404).json({ error: 'User not found.' });
    const allowed = req.user.role === 'admin' || req.user.role === 'hr' || req.user.role === 'company' || req.user.id === targetUser.id;
    if (!allowed) return res.status(403).json({ error: 'Unauthorized credential document access.' });
    if (!targetUser.credential_doc_path) return res.status(404).json({ error: 'No credential document uploaded for this user.' });
    const fullPath = safeVaultPath(VAULT_PATH, targetUser.credential_doc_path);
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'Credential document missing from vault.' });
    const decrypted = decryptBuffer(fs.readFileSync(fullPath));
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(targetUser.credential_doc_name, 'credential_doc')}"`);
    res.send(decrypted);
  });

  return router;
}
