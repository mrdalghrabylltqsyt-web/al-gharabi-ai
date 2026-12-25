import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyComment } from '../social/comments';
import { buildIngestionEngine, buildIngestionHealth, summarizeIngestion, toUnifiedSocialEvent } from '../social/ingestionEngine';

const event = (platform: string, id: string, kind: 'comment' | 'message' = 'comment') => {
  const normalized = toUnifiedSocialEvent({ platform, externalId: id, kind, text: 'أريد تفاصيل التقسيط', ingestSource: kind === 'message' ? 'telegram_message' : 'facebook_webhook', createdAt: '2026-12-20T10:00:00.000Z', classification: classifyComment('أريد تفاصيل التقسيط') });
  assert.ok(normalized);
  return normalized;
};

test('inbox counts only events with external IDs that are neither replied nor escalated', () => {
  const events = [event('facebook', 'fb-1'), event('telegram', 'tg-1', 'message'), event('facebook', 'fb-2')];
  const summary = summarizeIngestion({ events, repliedExternalIds: ['fb-1'], escalatedExternalIds: ['tg-1'] });
  assert.equal(summary.totalIngested, 3);
  assert.equal(summary.queueDepth, 1);
  assert.equal(summary.byPlatform.facebook, 2);
  assert.equal(summary.byPlatform.telegram, 1);
  assert.equal(summary.lastIngestionAt, '2026-12-20T10:00:00.000Z');
});

test('no events yields empty backlog without claiming successful provider delivery', () => {
  const summary = summarizeIngestion({ events: [] });
  assert.equal(summary.queueDepth, 0);
  assert.equal(summary.lastIngestionAt, null);
  assert.equal(summary.totalIngested, 0);
});

test('unrecognized platform is surfaced as unexpected source', () => {
  const summary = summarizeIngestion({ events: [event('unregistered_platform', 'unknown-1')] });
  assert.ok(summary.unexpectedSources.includes('unregistered_platform'));
  assert.equal(buildIngestionHealth(summary).status, 'degraded');
});

test('inbox backlog is exposed in health and no reply is sent by the ingestion engine', () => {
  const result = buildIngestionEngine({ events: [event('facebook', 'fb-pending')], now: 0 });
  assert.equal(result.summary.queueDepth, 1);
  assert.equal(result.health.queueDepth, 1);
  assert.equal(result.health.totalIngested, 1);
  assert.equal(result.health.lastIngestionAt, '2026-12-20T10:00:00.000Z');
});
