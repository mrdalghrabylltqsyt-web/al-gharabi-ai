/**
 * بوابة دليل التعافي (2026-12-26): عقد صريح — لا يُغلق عطل بغيابه عن الفحص وحده.
 * كل حالة هنا تفصل «زوال الظهور» عن «دليل التعافي».
 */
import assert from 'node:assert/strict';
import { recoveryGate, blockedRecoveryNotes, clearedEvidenceFromGates, waitingAgeText, backupRecoveryProof, type RecoveryFacts } from '../ops/engineerRecoveryGate';

const NOW = Date.parse('2026-12-26T10:00:00Z');
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const MIN = 60000;
const HOUR = 60 * MIN;

const facts = (over: Partial<RecoveryFacts> = {}): RecoveryFacts => ({
  nowMs: NOW,
  backup: { lastSuccessAt: null, lastSuccessVerified: false, lastResultState: null, running: false },
  persist: { lastSuccessAt: null },
  cycles: {},
  inbound: {},
  publish: { lastSuccessAt: null },
  ...over,
});

const firstSeen = iso(-2 * HOUR);

// 1) النسخة: غياب الظهور لا يكفي — لا نسخة ناجحة بعد الرصد ⇒ يبقى مفتوحاً بسبب معلن.
{
  const g = recoveryGate('backup_stale', firstSeen, facts({ backup: { lastSuccessAt: iso(-6 * HOUR), lastSuccessVerified: true, lastResultState: 'backed_up', running: false } }));
  assert.equal(g.canClose, false);
  assert.equal(g.proof, null);
  assert.ok(String(g.waitingFor).includes('أقدم من وقت رصد الحادثة'), g.waitingFor || '');
}

// 2) نسخة «قيد التشغيل» تُخفي العطل لحظياً ⇒ لا إغلاق قبل نتيجتها.
{
  const g = recoveryGate('backup_stale', firstSeen, facts({ backup: { lastSuccessAt: iso(-1 * MIN), lastSuccessVerified: true, lastResultState: 'backed_up', running: true } }));
  assert.equal(g.canClose, false);
  assert.ok(String(g.waitingFor).includes('قيد التشغيل'), g.waitingFor || '');
}

// 3) نسخة بعد الرصد لكن غير متحققة (verified=false) ⇒ لا إغلاق.
{
  const g = recoveryGate('backup_stale', firstSeen, facts({ backup: { lastSuccessAt: iso(-10 * MIN), lastSuccessVerified: false, lastResultState: 'backed_up', running: false } }));
  assert.equal(g.canClose, false);
  assert.ok(String(g.waitingFor).includes('متحققة'), g.waitingFor || '');
}

// 4) نسخة متحققة بعد الرصد ⇒ الدليل الوحيد المقبول للإغلاق.
{
  const g = recoveryGate('backup_stale', firstSeen, facts({ backup: { lastSuccessAt: iso(-10 * MIN), lastSuccessVerified: true, lastResultState: 'backed_up', running: false } }));
  assert.equal(g.canClose, true);
  assert.ok(String(g.proof).includes('نسخة سحابية متحققة بعد الرصد'), g.proof || '');
  assert.equal(g.waitingFor, null);
  assert.equal(backupRecoveryProof({ lastSuccessAt: iso(-10 * MIN), lastSuccessVerified: true, lastResultState: 'no_change', running: false }, Date.parse(firstSeen))?.includes('no_change'), true);
}

// 5) دورة متوقفة: يلزم إكمالها بعد الرصد، وفشلها لا يُعد دليلاً.
{
  const failed = recoveryGate('cycle_stale:brain', firstSeen, facts({ cycles: { brain: { lastRunAt: iso(-5 * MIN), lastStatus: 'FAILED' } } }));
  assert.equal(failed.canClose, false);
  assert.ok(String(failed.waitingFor).includes('فشلت'), failed.waitingFor || '');
  const stale = recoveryGate('cycle_stale:brain', firstSeen, facts({ cycles: { brain: { lastRunAt: iso(-3 * HOUR), lastStatus: 'COMPLETED' } } }));
  assert.equal(stale.canClose, false);
  const ok = recoveryGate('cycle_stale:brain', firstSeen, facts({ cycles: { brain: { lastRunAt: iso(-5 * MIN), lastStatus: 'COMPLETED' } } }));
  assert.equal(ok.canClose, true);
  assert.ok(String(ok.proof).includes('أكملت بعد الرصد'), ok.proof || '');
  const unknown = recoveryGate('cycle_stale:metrics', firstSeen, facts());
  assert.equal(unknown.canClose, false, 'دورة بلا قياس لا تُغلق');
}

// 6) فشل الحفظ: يلزم حفظ ناجح بعد الرصد.
{
  assert.equal(recoveryGate('persist_failing', firstSeen, facts()).canClose, false);
  const ok = recoveryGate('persist_failing', firstSeen, facts({ persist: { lastSuccessAt: iso(-MIN) } }));
  assert.equal(ok.canClose, true);
  assert.ok(String(ok.proof).includes('حفظ ناجح بعد الرصد'), ok.proof || '');
}

// 7) قراءة Meta: دورة قراءة ناجحة أو وارد جديد بعد الرصد (كلاهما دليل حقيقي).
{
  assert.equal(recoveryGate('meta_read_failing:facebook', firstSeen, facts()).canClose, false);
  const byCycle = recoveryGate('meta_read_failing:facebook', firstSeen, facts({ cycles: { meta: { lastRunAt: iso(-MIN), lastStatus: null } } }));
  assert.equal(byCycle.canClose, true);
  const byInbound = recoveryGate('meta_read_failing:instagram', firstSeen, facts({ inbound: { instagram: { lastAt: iso(-MIN) } } }));
  assert.equal(byInbound.canClose, true, 'وارد جديد يعني أن القراءة تعمل');
}

// 8) يوتيوب/النشر: دليل لاحق للرصد.
{
  assert.equal(recoveryGate('youtube_errors', firstSeen, facts({ cycles: { youtube: { lastRunAt: iso(-MIN), lastStatus: 'FAILED' } } })).canClose, false);
  assert.equal(recoveryGate('youtube_errors', firstSeen, facts({ cycles: { youtube: { lastRunAt: iso(-MIN), lastStatus: null } } })).canClose, true);
  assert.equal(recoveryGate('publish_failing', firstSeen, facts()).canClose, false);
  assert.equal(recoveryGate('publish_failing', firstSeen, facts({ publish: { lastSuccessAt: iso(-MIN) } })).canClose, true);
}

// 9) عيوب السجل تُغلق بدليل سجلها (لا بوابة ثانية) والحوادث غير المدرَجة تُغلق بالزوال صراحةً.
{
  const defect = recoveryGate('defect:abc123', firstSeen, facts());
  assert.equal(defect.canClose, true);
  assert.ok(String(defect.proof).includes('سجل الأعطال'), defect.proof || '');
  const other = recoveryGate('patrol_fix:drafts_expired', firstSeen, facts());
  assert.equal(other.canClose, true);
  assert.ok(String(other.proof).includes('بالزوال'), other.proof || '');
}

// 10) بلا وقت رصد محفوظ لا يُدَّعى دليل (الحادثة تبقى مفتوحة بسببه).
{
  const g = recoveryGate('persist_failing', null, facts({ persist: { lastSuccessAt: iso(-MIN) } }));
  assert.equal(g.canClose, false);
  assert.ok(String(g.waitingFor).includes('بعد الرصد'), g.waitingFor || '');
}

// 11) التجميع للتصعيدات: أدلة الإغلاق تُشتق من البوابة نفسها (مصدر واحد)، والممنوع يُعلن سببه.
{
  const f = facts({ backup: { lastSuccessAt: iso(-MIN), lastSuccessVerified: true, lastResultState: 'backed_up', running: false } });
  const entries = [{ key: 'backup_stale', firstSeenAt: firstSeen }, { key: 'persist_failing', firstSeenAt: firstSeen }];
  const blocked = blockedRecoveryNotes(entries, f);
  assert.deepEqual(Object.keys(blocked), ['persist_failing']);
  const cleared = clearedEvidenceFromGates(entries, f);
  assert.deepEqual(Object.keys(cleared), ['backup_stale']);
  assert.ok(cleared.backup_stale.includes('متحققة'));
}

// 12) عمر الانتظار محسوب لا مخترع.
{
  assert.equal(waitingAgeText(firstSeen, NOW), '2 ساعة');
  assert.equal(waitingAgeText(null, NOW), null);
  assert.equal(waitingAgeText('not-a-date', NOW), null);
}

console.log('engineer recovery gate: all checks passed');
