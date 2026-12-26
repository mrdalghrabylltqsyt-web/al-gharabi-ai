import { DRIVE_TOKEN_ENCRYPTION_KEY_ENV, decryptDriveSecret, trimmedEnvValue } from './drive-auth.mjs';
import { DRIVE_OAUTH_REFRESH_TOKEN_ENV } from './cloud-lib.mjs';
import { readRecordedBinding } from './token-binding.mjs';

export const DR_STATE_DATABASE_URL_ENV = 'DR_STATE_DATABASE_URL';
export const DR_STATE_DATABASE_URL_ALT_ENV = 'DR_RECOVERY_STATE_DATABASE_URL';
export const DR_STATE_CONTROL_KEY = 'control';
export const DR_STATE_READ_TIMEOUT_MS = 15_000;
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export function stateDatabaseUrl(env = process.env) {
  return trimmedEnvValue(env[DR_STATE_DATABASE_URL_ENV]) || trimmedEnvValue(env[DR_STATE_DATABASE_URL_ALT_ENV]) || null;
}
export function looksLikeGoogleRefreshToken(value) {
  return typeof value === 'string' && value.trim().length >= 20;
}
export async function readControlRow(env = process.env, options = {}) {
  if (options.controlValue !== undefined) return { ok: true, value: options.controlValue, source: 'provided' };
  const url = options.databaseUrl || stateDatabaseUrl(env);
  if (!url) return { ok: false, code: 'state_db_not_configured' };
  const table = options.table || 'gharabi_state';
  if (!SAFE_IDENTIFIER.test(table)) return { ok: false, code: 'invalid_state_table' };
  const stateKey = options.stateKey || DR_STATE_CONTROL_KEY;
  const loadPg = options.loadPg || (() => import('pg'));
  let mod;
  try { mod = await loadPg(); } catch { return { ok: false, code: 'pg_not_installed' }; }
  const PgClient = mod?.default?.Client || mod?.Client;
  if (typeof PgClient !== 'function') return { ok: false, code: 'pg_not_installed' };
  const client = new PgClient({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: options.timeoutMs || DR_STATE_READ_TIMEOUT_MS });
  try {
    await client.connect();
    const result = await client.query(`SELECT value FROM ${table} WHERE key = $1`, [stateKey]);
    return { ok: true, value: result?.rows?.[0]?.value ?? null, source: 'state_database' };
  } catch (err) {
    return { ok: false, code: 'state_db_error', detail: String(err?.code || err?.name || 'error').slice(0, 40) };
  } finally { try { await client.end(); } catch { /* ignore */ } }
}
export function normalizeFolderIdentity(value) {
  if (!value || typeof value !== 'object') return null;
  const rootId = typeof value.rootId === 'string' && value.rootId.trim() ? value.rootId.trim() : null;
  if (!rootId) return null;
  const subdirs = {};
  const raw = value.subdirs && typeof value.subdirs === 'object' ? value.subdirs : {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && v.trim()) subdirs[String(k)] = v.trim();
  return { rootId, subdirs };
}
export async function loadStoredFolderIdentity(env = process.env, options = {}) {
  if (options.storedIdentity) {
    const identity = normalizeFolderIdentity(options.storedIdentity);
    if (identity) return { source: 'provided', identity };
  }
  const rawEnv = trimmedEnvValue(env.DR_FOLDER_IDENTITY);
  if (rawEnv) { try { const identity = normalizeFolderIdentity(JSON.parse(rawEnv)); if (identity) return { source: 'env', identity }; } catch { /* fallback */ } }
  if (options.loadFromDatabase === false) return { source: 'none', identity: null, code: 'no_identity_source' };
  const row = await readControlRow(env, options);
  if (!row.ok) return { source: 'none', identity: null, code: row.code };
  const identity = normalizeFolderIdentity(row.value?.driveFolderIdentity);
  if (!identity) return { source: 'none', identity: null, code: 'identity_not_found', controlValue: row.value };
  return { source: 'state_database', identity, controlValue: row.value };
}
export async function loadRefreshTokenFromDatabase(env = process.env, options = {}) {
  const url = options.databaseUrl || stateDatabaseUrl(env);
  if (!url && options.controlValue === undefined) return { ok: false, code: 'state_db_not_configured' };
  if (!env[DRIVE_TOKEN_ENCRYPTION_KEY_ENV]) return { ok: false, code: 'token_key_missing' };
  const stateKey = options.stateKey || DR_STATE_CONTROL_KEY;
  const row = await readControlRow(env, options);
  if (!row.ok) return { ok: false, code: row.code, detail: row.detail };
  const value = row.value;
  const encrypted = value && typeof value === 'object' ? value.driveRefreshToken : null;
  if (!encrypted) return { ok: false, code: 'refresh_token_not_found' };
  const plain = decryptDriveSecret(encrypted, env);
  if (!looksLikeGoogleRefreshToken(plain)) return { ok: false, code: 'refresh_token_undecryptable' };
  return { ok: true, refreshToken: plain, source: 'state_database', encrypted: true, stateKey, binding: readRecordedBinding(value) };
}
/** Explicit injected tokens remain first for tests. The encrypted state database is authoritative in production.
 * Never silently fall back to a potentially revoked environment token when a configured state DB fails.
 */
export async function resolveRefreshTokenSource(env = process.env, options = {}) {
  if (options.refreshToken) return { ok: true, refreshToken: String(options.refreshToken), source: 'provided' };
  if (options.encryptedRefreshToken) {
    const plain = decryptDriveSecret(options.encryptedRefreshToken, env);
    if (looksLikeGoogleRefreshToken(plain)) return { ok: true, refreshToken: plain, source: 'provided_encrypted' };
    return { ok: false, code: 'refresh_token_undecryptable' };
  }
  // When a state DB is configured, never let a stale plaintext environment variable shadow it.
  if (options.loadFromDatabase !== false && (options.controlValue !== undefined || options.databaseUrl || stateDatabaseUrl(env))) {
    const db = await loadRefreshTokenFromDatabase(env, options);
    if (db.ok) return { ok: true, refreshToken: db.refreshToken, source: db.source, binding: db.binding ?? null };
    return { ok: false, code: db.code };
  }
  const envToken = trimmedEnvValue(env[DRIVE_OAUTH_REFRESH_TOKEN_ENV]);
  if (looksLikeGoogleRefreshToken(envToken)) return { ok: true, refreshToken: envToken, source: 'env_plaintext' };
  if (options.loadFromDatabase === false) return { ok: false, code: 'no_refresh_token' };
  const db = await loadRefreshTokenFromDatabase(env, options);
  if (db.ok) return { ok: true, refreshToken: db.refreshToken, source: db.source, binding: db.binding ?? null };
  return { ok: false, code: db.code };
}
export async function inspectRefreshTokenSource(env = process.env, options = {}) {
  const url = stateDatabaseUrl(env);
  const resolved = await resolveRefreshTokenSource(env, options);
  return {
    available: resolved.ok === true,
    source: resolved.ok ? resolved.source : null,
    code: resolved.ok ? null : resolved.code,
    stateDatabaseConfigured: Boolean(url),
    tokenKeyPresent: Boolean(env[DRIVE_TOKEN_ENCRYPTION_KEY_ENV]),
    envPlaintextPresent: Boolean(trimmedEnvValue(env[DRIVE_OAUTH_REFRESH_TOKEN_ENV])),
    tokenBindingRecorded: Boolean(resolved.ok && resolved.binding && resolved.binding.recorded),
    authorizedAt: (resolved.ok && resolved.binding && resolved.binding.authorizedAt) || null,
    storedClientFingerprint: (resolved.ok && resolved.binding && resolved.binding.clientFingerprint) || null,
  };
}
