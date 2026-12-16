'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const { teardown } = require('./helpers');
const cryptoLib = require('../src/lib/crypto');
const totp = require('../src/lib/totp');

after(teardown);

describe('field encryption', () => {
  test('round-trips text and uses a fresh IV each time', () => {
    const a = cryptoLib.encryptField('Passport number A1234567', 'user-1');
    const b = cryptoLib.encryptField('Passport number A1234567', 'user-1');
    assert.notEqual(a, b);
    assert.ok(!a.includes('A1234567'));
    assert.equal(cryptoLib.decryptField(a, 'user-1'), 'Passport number A1234567');
  });

  test('binds ciphertext to its owner (AAD)', () => {
    const enc = cryptoLib.encryptField('secret', 'user-1');
    assert.throws(() => cryptoLib.decryptField(enc, 'user-2'));
  });

  test('detects tampering', () => {
    const enc = cryptoLib.encryptField('secret', 'u');
    const parts = enc.split(':');
    const data = Buffer.from(parts[3], 'base64url');
    data[0] ^= 1;
    parts[3] = data.toString('base64url');
    assert.throws(() => cryptoLib.decryptField(parts.join(':'), 'u'));
  });

  test('treats empty values as null', () => {
    assert.equal(cryptoLib.encryptField(''), null);
    assert.equal(cryptoLib.encryptField(null), null);
    assert.equal(cryptoLib.decryptField(null), null);
  });
});

describe('file and backup encryption', () => {
  test('encrypts buffers with an auth tag', () => {
    const plain = Buffer.from('%PDF-1.7 hello');
    const { data, iv, authTag } = cryptoLib.encryptBuffer(plain, 'u');
    assert.ok(!data.equals(plain));
    assert.ok(cryptoLib.decryptBuffer(data, iv, authTag, 'u').equals(plain));
    assert.throws(() => cryptoLib.decryptBuffer(data, iv, authTag, 'other'));
  });

  test('passphrase encryption rejects the wrong passphrase', async () => {
    const blob = await cryptoLib.encryptWithPassphrase(Buffer.from('backup'), 'long passphrase 123');
    assert.equal((await cryptoLib.decryptWithPassphrase(blob, 'long passphrase 123')).toString(), 'backup');
    await assert.rejects(cryptoLib.decryptWithPassphrase(blob, 'wrong passphrase'));
    await assert.rejects(cryptoLib.decryptWithPassphrase(Buffer.from('not a backup'), 'x'), /Not a KeepSafe backup/);
  });
});

describe('signed tokens', () => {
  test('verifies valid tokens and rejects tampered or expired ones', () => {
    const token = cryptoLib.signToken({ sub: 'abc' }, 60_000);
    assert.equal(cryptoLib.verifyToken(token).sub, 'abc');
    assert.equal(cryptoLib.verifyToken(`${token}x`), null);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'evil', exp: Date.now() + 60_000 })).toString('base64url');
    assert.equal(cryptoLib.verifyToken(`${forged}.${sig}`), null);
    assert.ok(body);
    assert.equal(cryptoLib.verifyToken(cryptoLib.signToken({ sub: 'abc' }, -1)), null);
  });
});

describe('TOTP', () => {
  // RFC 6238 Appendix B test vector (SHA-1): secret "12345678901234567890", T=59s → 94287082
  const secret = totp.base32Encode(Buffer.from('12345678901234567890'));

  test('matches the RFC 6238 test vector', () => {
    assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    assert.equal(totp.generate(secret, 59_000), '287082');
  });

  test('accepts ±1 step drift and rejects replays', () => {
    const now = 1_700_000_000_000;
    const code = totp.generate(secret, now);
    const step = totp.verify(secret, code, { now });
    assert.ok(step !== null);
    assert.equal(totp.verify(secret, code, { now: now + 30_000 }) !== null, true);
    assert.equal(totp.verify(secret, code, { now, lastUsedStep: step }), null);
    assert.equal(totp.verify(secret, '000000', { now }), totp.generate(secret, now) === '000000' ? step : null);
    assert.equal(totp.verify(secret, 'abc', { now }), null);
  });

  test('base32 round trip', () => {
    const buf = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    assert.ok(totp.base32Decode(totp.base32Encode(buf)).equals(buf));
  });
});
