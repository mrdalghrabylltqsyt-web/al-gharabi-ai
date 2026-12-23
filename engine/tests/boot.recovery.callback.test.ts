import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SafeBootRecovery } from '../storage/bootRecovery';

test('failed startup callback never reports ready and can retry', async () => {
  let calls = 0;
  const scheduled: number[] = [];
  const recovery = new SafeBootRecovery({
    initStorage: async () => ({ ok: true }),
    loadState: async () => ({ ok: true }),
    onRecovered: async () => { calls++; if (calls === 1) throw new Error('startup failed'); },
    log: () => {}, setTimer: (_fn, ms) => { scheduled.push(ms); return scheduled.length; },
    clearTimer: () => {},
  }, { reason: 'database_unavailable', failure: null });
  assert.equal(await recovery.attempt(), 'still_down');
  assert.equal(recovery.snapshot().mode, 'maintenance');
  assert.equal(recovery.snapshot().active, true);
  assert.equal(recovery.snapshot().recoveredAt, null);
  assert.equal(scheduled.length, 1);
  assert.equal(await recovery.attempt(), 'recovered');
  assert.equal(recovery.snapshot().mode, 'ready');
  assert.equal(calls, 2);
  assert.equal(await recovery.attempt(), 'skipped');
});
