import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offertrust-api-test-'));
process.env.VERIOFFER_DATA_DIR = tempDir;
process.env.VERIOFFER_DISABLE_RATE_LIMIT = '1';
process.env.VERIOFFER_SECRET = 'test-secret-key-for-offertrust-integration-suite';

const { createApp } = await import('../server/index.js');
const { db } = await import('../server/db.js');
const { sha256Text } = await import('../server/crypto.js');

let server;
let baseUrl;

async function api(pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, options);
  const contentType = res.headers.get('content-type') || '';
  const body = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, body };
}

async function loginAs(identifier, password = 'Demo@1234') {
  const res = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  assert.equal(res.status, 200);
  return res.body;
}

describe('OfferTrust End-to-End API Integration', () => {
  before(async () => {
    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('sets defensive HTTP security headers and exposes health status', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.ledger.valid, true);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('content-security-policy'));
  });

  it('enforces authentication and role-based access control', async () => {
    const unauth = await api('/api/offers');
    assert.equal(unauth.status, 401);

    const badLogin = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'aarav@campus.edu', password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    const cand = await loginAs('aarav@campus.edu');
    const issueAttempt = await api('/api/offers/issue', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cand.token}`,
      },
      body: JSON.stringify({ candidateEmail: 'priya@campus.edu', roleTitle: 'Test', ctcAmount: 1000000, fixedAmount: 800000 }),
    });
    assert.equal(issueAttempt.status, 403);
  });

  it('enforces OTP brute-force attempt limits and validates OTP verification', async () => {
    const email = 'otp.lockout.test@gmail.com';
    const otp = '482910';
    db.prepare('INSERT INTO email_otps (email, otp_hash, expires_at, verified, attempts) VALUES (?, ?, ?, 0, 0)').run(
      email,
      sha256Text(`${email}:${otp}`),
      new Date(Date.now() + 600_000).toISOString()
    );

    for (let i = 0; i < 5; i += 1) {
      const bad = await api('/api/auth/check-gmail-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp: '000000' }),
      });
      assert.equal(bad.status, 400);
    }

    const locked = await api('/api/auth/check-gmail-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp }),
    });
    assert.equal(locked.status, 429);
  });

  it('issues official signed offer, verifies publicly without PII leak, and enforces consent gating', async () => {
    const hr = await loginAs('hr@techcorp.io');
    const priya = await loginAs('priya@campus.edu');
    const aarav = await loginAs('aarav@campus.edu');

    // HR issues official offer to Priya
    const issueRes = await api('/api/offers/issue', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hr.token}`,
      },
      body: JSON.stringify({
        candidateEmail: 'priya@campus.edu',
        candidateName: 'Priya Verma',
        roleTitle: 'Staff AI Trust Engineer',
        ctcAmount: 3000000,
        fixedAmount: 2500000,
        variableAmount: 500000,
      }),
    });
    assert.equal(issueRes.status, 201);
    const offer = issueRes.body.offer;
    assert.equal(offer.verification_status, 'Verified');
    assert.ok(offer.digital_signature);

    // Public verification succeeds without revealing salary or full candidate name
    const verifyRes = await api(`/api/verify/${offer.offer_code}`);
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.body.verified, true);
    assert.equal(verifyRes.body.signatureValid, true);
    assert.equal(verifyRes.body.ctcAmount, undefined);
    assert.notEqual(verifyRes.body.candidateMasked, 'Priya Verma');

    // Unrelated candidate cannot download or inspect Priya's audit log
    const forbiddenAudit = await api(`/api/offers/${offer.id}/audit`, {
      headers: { Authorization: `Bearer ${aarav.token}` },
    });
    assert.equal(forbiddenAudit.status, 403);

    // Priya's compensation consent is OFF initially; HR sees count but not comp details
    const checkBefore = await api('/api/hr/candidate-check?query=priya@campus.edu', {
      headers: { Authorization: `Bearer ${hr.token}` },
    });
    assert.equal(checkBefore.status, 200);
    assert.equal(checkBefore.body.holdsAnotherOffer, true);
    assert.equal(checkBefore.body.compDetailsAuthorized, false);
    assert.equal(checkBefore.body.authorizedOffers.length, 0);

    // Candidate cannot mark an offer Withdrawn
    const badStatus = await api(`/api/offers/${offer.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${priya.token}`,
      },
      body: JSON.stringify({ offerStatus: 'Withdrawn' }),
    });
    assert.equal(badStatus.status, 403);

    // Candidate can accept the offer
    const acceptRes = await api(`/api/offers/${offer.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${priya.token}`,
      },
      body: JSON.stringify({ offerStatus: 'Accepted' }),
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.offer.offer_status, 'Accepted');
  });

  it('auto-flags fraudulent candidate offer uploads and rejects unsafe file types', async () => {
    const aarav = await loginAs('aarav@campus.edu');

    const badFd = new FormData();
    badFd.append('file', new Blob(['MZ'], { type: 'application/octet-stream' }), 'payload.exe');
    badFd.append('companyName', 'Test');
    badFd.append('roleTitle', 'Eng');
    badFd.append('ctcAmount', '1000000');

    const blockedUpload = await api('/api/offers/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aarav.token}` },
      body: badFd,
    });
    assert.equal(blockedUpload.status, 400);

    const scamFd = new FormData();
    scamFd.append('file', new Blob([
      'Company: QuickHire Offshore\nRole: Remote Architect\nTotal CTC: 4800000\nFixed Pay: 3000000\nPay INR 10000 security deposit via UPI to scam@gmail.com WhatsApp only',
    ], { type: 'text/plain' }), 'scam_offer.txt');

    const scamRes = await api('/api/offers/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aarav.token}` },
      body: scamFd,
    });
    assert.equal(scamRes.status, 201);
    assert.equal(scamRes.body.offer.verification_status, 'Rejected');
    assert.ok(scamRes.body.analysis.riskScore >= 75);
  });

  it('supports fraud reporting, admin blacklist decision, appeal, and keeps ledger hash-chain valid', async () => {
    const hr = await loginAs('hr@techcorp.io');
    const admin = await loginAs('admin@verioffer.edu');
    const cand = await loginAs('aarav@campus.edu');

    const repRes = await api('/api/fraud-reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hr.token}`,
      },
      body: JSON.stringify({
        targetType: 'user',
        targetLabel: 'aarav@campus.edu',
        reasonCategory: 'Altered Salary / CTC Manipulation',
        description: 'Submitted manipulated CTC breakdown for review.',
      }),
    });
    assert.equal(repRes.status, 201);

    const revRes = await api(`/api/fraud-reports/${repRes.body.report.id}/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify({
        status: 'Verified Fraud',
        adminDecisionReason: 'Verified discrepancy in submitted compensation document.',
        addToBlacklist: true,
      }),
    });
    assert.equal(revRes.status, 200);
    assert.ok(revRes.body.blacklistEntry);

    const appealRes = await api(`/api/blacklist/${revRes.body.blacklistEntry.id}/appeal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cand.token}`,
      },
      body: JSON.stringify({ appealText: 'Attaching corrected signed PDF directly from HR department.' }),
    });
    assert.equal(appealRes.status, 200);
    assert.equal(appealRes.body.entry.status, 'Under Appeal');

    const reinstateRes = await api(`/api/blacklist/${revRes.body.blacklistEntry.id}/decide`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify({
        status: 'Reinstated',
        decisionReason: 'Verified authentic correspondence from HR partner.',
      }),
    });
    assert.equal(reinstateRes.status, 200);
    assert.equal(reinstateRes.body.entry.status, 'Reinstated');

    const statsRes = await api('/api/transparency/stats');
    assert.equal(statsRes.status, 200);
    assert.equal(statsRes.body.ledgerIntegrity.valid, true);
    assert.equal(JSON.stringify(statsRes.body).includes('password_hash'), false);
  });
});
