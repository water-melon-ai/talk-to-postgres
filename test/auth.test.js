import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createAuth, createRateLimiter } from '../src/auth.js';

function authFixture() {
  const salt = Buffer.from('0123456789abcdef');
  const digest = crypto.scryptSync('Correct-Horse-42!', salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return createAuth({
    NODE_ENV: 'test',
    AUTH_ENABLED: 'true',
    AUTH_USERNAME: 'analyst',
    AUTH_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${digest.toString('hex')}`,
    SESSION_SECRET: 'a'.repeat(64),
  });
}

test('auth validates the scrypt password without exposing the configured hash', async () => {
  const auth = authFixture();
  assert.equal(await auth.authenticate('analyst', 'Correct-Horse-42!'), true);
  assert.equal(await auth.authenticate('someone-else', 'Correct-Horse-42!'), false);
  assert.equal(await auth.authenticate('analyst', 'wrong-password'), false);
});

test('signed sessions are accepted and tampered cookies are rejected', () => {
  const auth = authFixture();
  const cookie = auth.setCookie({}).split(';')[0];
  const request = { headers: { cookie } };
  assert.equal(auth.current(request).user, 'analyst');
  assert.equal(auth.current({ headers: { cookie: `${cookie.slice(0, -1)}x` } }), null);
  assert.equal(auth.assertSameOrigin({ get: () => undefined }), undefined);
  assert.equal(auth.assertSameOrigin({ get: (name) => name === 'origin' ? 'https://attacker.example' : name === 'host' ? 'app.example' : undefined, protocol: 'https' }), false);
});

test('login rate limiter blocks requests above its configured limit', () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 60_000 });
  function invoke() {
    const response = { statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; }, setHeader(key, value) { this.headers[key] = value; }, json() { this.sent = true; } };
    let passed = false;
    limiter({ ip: '127.0.0.1', socket: {} }, response, () => { passed = true; });
    return { passed, response };
  }
  assert.equal(invoke().passed, true);
  assert.equal(invoke().passed, true);
  const blocked = invoke();
  assert.equal(blocked.passed, false);
  assert.equal(blocked.response.statusCode, 429);
  assert.ok(blocked.response.headers['Retry-After']);
});
