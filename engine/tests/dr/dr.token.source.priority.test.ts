import assert from 'node:assert/strict';
import { resolveRefreshTokenSource } from '../../../tools/dr/token-source.mjs';
import { encryptDriveSecret } from '../../../tools/dr/drive-auth.mjs';

const env = { DRIVE_TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32), DRIVE_OAUTH_REFRESH_TOKEN: '1//' + 'O'.repeat(35), DR_STATE_DATABASE_URL: 'postgres://unused' };
const fresh = '1//' + 'N'.repeat(35);
const encrypted = encryptDriveSecret(fresh, env);
const fromDb = await resolveRefreshTokenSource(env, { controlValue: { driveRefreshToken: encrypted } });
assert.equal(fromDb.source, 'state_database');
assert.equal(fromDb.refreshToken, fresh);
const noSilentFallback = await resolveRefreshTokenSource(env, { controlValue: {} });
assert.equal(noSilentFallback.ok, false);
assert.equal(noSilentFallback.code, 'refresh_token_not_found');
const legacy = await resolveRefreshTokenSource(env, { loadFromDatabase: false });
assert.equal(legacy.source, 'env_plaintext');
const explicit = await resolveRefreshTokenSource(env, { refreshToken: fresh });
assert.equal(explicit.source, 'provided');
console.log('token source priority regression: PASS');
