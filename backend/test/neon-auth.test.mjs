import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

test('Neon access tokens are verified against the configured JWKS and issuer', async (t) => {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'oliskey-neon-test-key';
  jwk.alg = 'EdDSA';
  jwk.use = 'sig';

  const server = createServer((req, res) => {
    if (req.url !== '/auth/.well-known/jwks.json') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const origin = `http://127.0.0.1:${server.address().port}`;
  process.env.NEON_AUTH_BASE_URL = `${origin}/auth`;
  process.env.NEON_AUTH_JWKS_URL = `${origin}/auth/.well-known/jwks.json`;
  process.env.AUTH_PROVIDER = 'neon';

  const { verifyNeonAccessToken } = await import('../src/neonAuth.js');

  const makeToken = (overrides = {}) => new SignJWT({
    role: 'authenticated',
    email: 'person@example.com',
    ...overrides,
  })
    .setProtectedHeader({ alg: 'EdDSA', kid: jwk.kid })
    .setIssuer(origin)
    .setAudience(origin)
    .setSubject('neon-user-123')
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(privateKey);

  const valid = await makeToken();
  assert.deepEqual(await verifyNeonAccessToken(valid), {
    neonUserId: 'neon-user-123',
    email: 'person@example.com',
  });

  assert.equal(await verifyNeonAccessToken('not-a-jwt'), null);
  assert.equal(await verifyNeonAccessToken(await makeToken({ role: 'anonymous' })), null);
  assert.equal(await verifyNeonAccessToken(await makeToken({ email: 'not-an-email' })), null);

  const wrongAudience = await new SignJWT({ role: 'authenticated', email: 'person@example.com' })
    .setProtectedHeader({ alg: 'EdDSA', kid: jwk.kid })
    .setIssuer(origin)
    .setAudience('https://wrong.example')
    .setSubject('neon-user-123')
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(privateKey);
  assert.equal(await verifyNeonAccessToken(wrongAudience), null);
});
