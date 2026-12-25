import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { buildNormalizedEvent, hmacSignatureVerifier, isReplayOrDuplicate, isValidWebhookPayload, secretHeaderVerifier } from '../social/webhook';

test('Meta HMAC accepts only correctly signed original body', () => {
  const secret = 'test-only-secret';
  const body = JSON.stringify({ entry: [{ id: 'event-1' }] });
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  const verifier = hmacSignatureVerifier('x-hub-signature-256');
  assert.equal(verifier.verify({ headers: { 'x-hub-signature-256': signature }, rawBody: body, secret }).ok, true);
  assert.equal(verifier.verify({ headers: { 'x-hub-signature-256': signature }, rawBody: `${body} `, secret }).ok, false);
  assert.equal(verifier.verify({ headers: {}, rawBody: body, secret }).ok, false);
  assert.equal(verifier.verify({ headers: { 'x-hub-signature-256': signature }, rawBody: body, secret: '' }).ok, false);
});

test('Telegram secret header rejects missing or incorrect token', () => {
  const verifier = secretHeaderVerifier('x-telegram-bot-api-secret-token');
  const input = { rawBody: '{}', secret: 'test-token' };
  assert.equal(verifier.verify({ ...input, headers: { 'x-telegram-bot-api-secret-token': 'test-token' } }).ok, true);
  assert.equal(verifier.verify({ ...input, headers: { 'x-telegram-bot-api-secret-token': 'incorrect' } }).ok, false);
  assert.equal(verifier.verify({ ...input, headers: {} }).ok, false);
});

test('replayed provider event or duplicated external ID is detected', () => {
  const base = { providerEventId: 12, externalId: 'message-2', seenProviderEventIds: [11], seenExternalIds: ['message-1'] };
  assert.equal(isReplayOrDuplicate(base), false);
  assert.equal(isReplayOrDuplicate({ ...base, seenProviderEventIds: ['12'] }), true);
  assert.equal(isReplayOrDuplicate({ ...base, seenExternalIds: ['message-2'] }), true);
});

test('malformed payloads are rejected and normalized fields are bounded', () => {
  for (const value of [null, undefined, [], '', 0]) assert.equal(isValidWebhookPayload(value), false);
  assert.equal(isValidWebhookPayload({ entry: [] }), true);
  const normalized = buildNormalizedEvent({ platform: 'telegram', kind: 'message', externalId: 'm-1', text: 'a'.repeat(9000), authorName: 'b'.repeat(300) });
  assert.equal(normalized.text.length, 8000);
  assert.equal(normalized.authorName?.length, 200);
});
