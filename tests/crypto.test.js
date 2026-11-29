import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VERIOFFER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'offertrust-crypto-test-'));

const {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  signOfferPayload,
  encryptBuffer,
  decryptBuffer,
  sha256Buffer,
  sha256Text,
} = await import('../server/crypto.js');

describe('Crypto & Vault Primitives', () => {
  it('hashes and verifies passwords with scrypt timing-safe comparison', () => {
    const hash = hashPassword('StrongPass!2026');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('StrongPass!2026', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);
    assert.equal(verifyPassword('StrongPass!2026', 'invalid-hash-format'), false);
  });

  it('signs and verifies JWT tokens and rejects tampered or expired tokens', () => {
    const token = signToken({ userId: 42, role: 'candidate' }, 3600);
    const decoded = verifyToken(token);
    assert.equal(decoded.userId, 42);
    assert.equal(decoded.role, 'candidate');

    const parts = token.split('.');
    const tamperedBody = Buffer.from(JSON.stringify({ userId: 1, role: 'admin', exp: decoded.exp })).toString('base64url');
    assert.equal(verifyToken(`${parts[0]}.${tamperedBody}.${parts[2]}`), null);

    const expired = signToken({ userId: 42, role: 'candidate' }, -10);
    assert.equal(verifyToken(expired), null);
  });

  it('produces deterministic HMAC offer signatures sensitive to compensation tampering', () => {
    const base = {
      offerCode: 'VO-2026-8401',
      companyName: 'TechCorp Solutions Pvt Ltd',
      candidateEmail: 'aarav@campus.edu',
      roleTitle: 'Backend Engineer',
      ctcAmount: 2400000,
      fixedAmount: 2000000,
      variableAmount: 400000,
      documentHash: 'abc123',
    };
    const sig1 = signOfferPayload(base);
    const sig2 = signOfferPayload({ ...base });
    const sigTampered = signOfferPayload({ ...base, ctcAmount: 3400000 });
    assert.equal(sig1, sig2);
    assert.notEqual(sig1, sigTampered);
  });

  it('encrypts and decrypts vault buffers using AES-256-GCM and detects tampering', () => {
    const secretContent = Buffer.from('CONFIDENTIAL OFFER LETTER CTC INR 24,00,000', 'utf8');
    const encrypted = encryptBuffer(secretContent);
    assert.notEqual(encrypted.toString('utf8'), secretContent.toString('utf8'));
    const decrypted = decryptBuffer(encrypted);
    assert.deepEqual(decrypted, secretContent);

    const corrupted = Buffer.from(encrypted);
    corrupted[corrupted.length - 1] ^= 0xff;
    assert.throws(() => decryptBuffer(corrupted));
  });

  it('computes consistent SHA-256 hashes for buffers and text', () => {
    assert.equal(sha256Text('offertrust'), sha256Buffer(Buffer.from('offertrust', 'utf8')));
    assert.equal(sha256Text('offertrust').length, 64);
  });
});
