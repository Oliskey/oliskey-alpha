// Neon Managed Better Auth verification and legacy OLISKEY identity linking.
// This module never writes to neon_auth. The only write is the app-owned private mapping.
import { randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { pool } from './db.js';

let cachedVerifier;

function getVerifier() {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
  if (!baseUrl || !jwksUrl) {
    if (process.env.AUTH_PROVIDER === 'neon') {
      throw new Error('NEON_AUTH_BASE_URL and NEON_AUTH_JWKS_URL are required when AUTH_PROVIDER=neon');
    }
    return null;
  }
  const issuer = new URL(baseUrl).origin;
  const cacheKey = `${issuer}|${jwksUrl}`;
  if (!cachedVerifier || cachedVerifier.cacheKey !== cacheKey) {
    cachedVerifier = { cacheKey, issuer, jwks: createRemoteJWKSet(new URL(jwksUrl)) };
  }
  return cachedVerifier;
}

/** Verify a short-lived Neon Managed Auth access token using Neon's published JWKS. */
export async function verifyNeonAccessToken(token) {
  if (typeof token !== 'string' || !token) return null;
  const verifier = getVerifier();
  if (!verifier) return null;
  try {
    const { payload } = await jwtVerify(token, verifier.jwks, {
      issuer: verifier.issuer,
      audience: verifier.issuer,
      algorithms: ['EdDSA'],
      requiredClaims: ['sub', 'email', 'exp', 'iat'],
    });
    if (payload.role !== 'authenticated' || typeof payload.sub !== 'string' ||
        typeof payload.email !== 'string' || !payload.email.includes('@')) return null;
    return { neonUserId: payload.sub, email: payload.email.trim().toLowerCase() };
  } catch {
    return null;
  }
}

/**
 * Resolve a verified Neon identity to its stable OLISKEY UUID.
 * First login links by exact verified email to the imported legacy user.
 * New users are provisioned through an app-owned SQL function that creates the
 * profile, demo/NGN/USDT accounts, signup ledger entry and active tasks.
 */
export async function resolveNeonIdentity(token) {
  const identity = await verifyNeonAccessToken(token);
  if (!identity) return null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Read-only check against Managed Better Auth's own user record.
    const neon = await client.query(
      `select id::text as id, email, name
         from neon_auth."user"
        where id::text = $1 and lower(email) = $2 and "emailVerified" = true
        limit 1`,
      [identity.neonUserId, identity.email],
    );
    if (!neon.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }

    // Existing imported account is found by verified email; the client never supplies an app UUID.
    const existing = await client.query(
      `select u.id, u.email, p.is_admin,
              exists (select 1 from admin_mfa m
                       where m.user_id = u.id and m.enabled_at is not null) as mfa
         from app_private.neon_auth_identity i
         join auth.users u on u.id = i.app_user_id
         left join profiles p on p.id = u.id
        where i.neon_auth_user_id = $1
          and lower(u.email) = $2
          and p.deleted_at is null`,
      [identity.neonUserId, identity.email],
    );

    if (existing.rows[0]) {
      await client.query('COMMIT');
      return { ...existing.rows[0], created: false };
    }

    // First, preserve an imported legacy UUID when this verified email already exists.
    const legacy = await client.query(
      `select id, email from auth.users
        where lower(email) = $1
        limit 2
        for update`,
      [identity.email],
    );
    if (legacy.rows.length > 1) {
      await client.query('ROLLBACK');
      return null;
    }

    let appUserId;
    let created = false;
    if (legacy.rows.length === 1) {
      appUserId = legacy.rows[0].id;
      await client.query(
        `insert into app_private.neon_auth_identity (app_user_id, neon_auth_user_id)
         values ($1, $2)
         on conflict do nothing`,
        [legacy.rows[0].id, identity.neonUserId],
      );
    } else {
      // A genuinely new verified Neon user gets the same app records as the old signup trigger.
      appUserId = randomUUID();
      created = true;
      await client.query(
        `select app_private.provision_neon_user($1, $2, $3, $4, NULL)`,
        [appUserId, identity.neonUserId, identity.email, neon.rows[0].name ?? ''],
      );
    }

    const linked = await client.query(
      `select u.id, u.email, p.is_admin,
              exists (select 1 from admin_mfa m
                       where m.user_id = u.id and m.enabled_at is not null) as mfa
         from app_private.neon_auth_identity i
         join auth.users u on u.id = i.app_user_id
         left join profiles p on p.id = u.id
        where i.neon_auth_user_id = $1
          and i.app_user_id = $2
          and lower(u.email) = $3
          and p.deleted_at is null`,
      [identity.neonUserId, appUserId, identity.email],
    );
    if (!linked.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query('COMMIT');
    return { ...linked.rows[0], created };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') return null;
    throw error;
  } finally {
    client.release();
  }
}
