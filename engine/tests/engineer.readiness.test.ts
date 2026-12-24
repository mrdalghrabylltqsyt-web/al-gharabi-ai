import assert from 'node:assert/strict';
import { evaluateDeployReadiness, evaluateOwnerEscalations, type DeployReadinessInput, type ProbeRound } from '../ops/engineerReadiness';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();
const result = (path: string, ok: boolean, slow = false) => ({ path, label: path, screen: 'شاشة', status: ok ? 200 : 503, ms: slow ? 9000 : 120, at: iso(-2 * 60000), ok, slow, detail: ok ? '200' : '503' });
const round = (version: string, failed = 0, slow = 0): ProbeRound => {
  const results = [result('/api/health', true), result('/api/engineer', failed ? false : true)];
  if (slow) results.push(result('/api/analytics/overview', true, true));
  return { at: iso(-2 * 60000), trigger: 'deploy', version, results, ok: results.filter((r) => r.ok && !r.slow).length, failed, slow };
};
const base = (extra: Partial<DeployReadinessInput> = {}): DeployReadinessInput => ({
  version: 'abc1234', deployAt: iso(-10 * 60000), round: round('abc1234'), previousRound: null,
  openDefects: [], persistence: { ready: true, failStreak: 0, lastSuccessAt: iso(-60000) },
  escalations: [], clearedEvidence: {}, nowMs: NOW, ...extra,
});

// 1) نسخة سليمة بدليل حديث => ready ويُسمح بإغلاق حادثة النشر.
const healthy = evaluateDeployReadiness(base());
assert.equal(healthy.verdict, 'ready');
assert.equal(healthy.canCloseDeployIncident, true);
assert.equal(healthy.rollbackRecommended, false);
assert.ok(healthy.summaryAr.includes('جاهزة'));
assert.ok(healthy.evidence.length > 0);

// 2) لا جولة فحص => unknown صراحةً ولا إغلاق.
const noRound = evaluateDeployReadiness(base({ round: null }));
assert.equal(noRound.verdict, 'unknown');
assert.equal(noRound.canCloseDeployIncident, false);
assert.ok(noRound.summaryAr.includes('غير معلومة'));

// 3) جولة على نسخة مختلفة أو قديمة => unknown، لا ادعاء جاهزية.
assert.equal(evaluateDeployReadiness(base({ round: round('old9999') })).verdict, 'unknown');
assert.equal(evaluateDeployReadiness(base({ round: { ...round('abc1234'), at: iso(-90 * 60000) } })).verdict, 'unknown');

// 4) فشل شاشة كان يعمل سابقاً => blocked + تراجع مرجّح.
const prev = round('old9999');
const regression = evaluateDeployReadiness(base({ previousRound: prev, round: round('abc1234', 1) }));
assert.equal(regression.verdict, 'blocked');
assert.equal(regression.rollbackRecommended, true);
assert.equal(regression.canCloseDeployIncident, false);
assert.ok(regression.blockers.some((b) => b.includes('كانت تعمل')));

// 5) عطل حرج جديد على النسخة => blocked؛ وتحذير جديد وحده لا يمنع.
const critical = evaluateDeployReadiness(base({ openDefects: [{ fp: 'x', title: 'انهيار شاشة', kind: 'client', severity: 'critical', owner: 'developer', firstVersion: 'abc1234', firstAt: iso(-5 * 60000), status: 'open' }] }));
assert.equal(critical.verdict, 'blocked');
assert.equal(critical.rollbackRecommended, true);
assert.equal(critical.newCriticalDefects.length, 1);
const warningOnly = evaluateDeployReadiness(base({ openDefects: [{ fp: 'y', title: 'بطء', kind: 'performance', severity: 'warning', owner: 'developer', firstVersion: 'abc1234', firstAt: iso(-5 * 60000), status: 'open' }] }));
assert.equal(warningOnly.verdict, 'degraded');
assert.equal(warningOnly.canCloseDeployIncident, false);

// 5ب) عطل قديم على نفس النسخة (إعادة نشر) لا يُحسب «جديداً» بلا دليل زمني.
const oldSameVersion = evaluateDeployReadiness(base({ openDefects: [{ fp: 'old', title: 'عطل قديم', kind: 'code', severity: 'critical', owner: 'developer', firstVersion: 'abc1234', firstAt: iso(-3600000), status: 'open' }] }));
assert.equal(oldSameVersion.newCriticalDefects.length, 0);
assert.notEqual(oldSameVersion.verdict, 'blocked');

// 6) فشل الحفظ => blocked بلا تراجع كود.
const persist = evaluateDeployReadiness(base({ persistence: { ready: false, failStreak: 3, lastSuccessAt: iso(-3600000) } }));
assert.equal(persist.verdict, 'blocked');
assert.equal(persist.rollbackRecommended, false);
assert.ok(persist.blockers.some((b) => b.includes('التخزين')));

// 7) بطء فقط => degraded بتحذير.
assert.equal(evaluateDeployReadiness(base({ round: round('abc1234', 0, 1) })).verdict, 'degraded');

// 8) تصعيد مالك حرج معلّق => degraded، ولا يُغلق النشر.
const escalation = evaluateDeployReadiness(base({ escalations: [{ key: 'drive', code: 'drive_reauth_required', title: 'إعادة ربط Drive', at: iso(-3600000), severity: 'critical' }] }));
assert.equal(escalation.verdict, 'degraded');
assert.equal(escalation.owner.open.length, 1);
assert.ok(escalation.warnings.some((w) => w.includes('تصعيد')));

// 9) التصعيد يزول بدليل حقيقي فقط، لا بالوقت ولا بفقد الدليل.
const items = [
  { key: 'drive', code: 'drive_reauth_required', title: 'إعادة ربط Drive', at: iso(-8 * 86400000), severity: 'critical' as const },
  { key: 'drive', code: 'drive_reauth_required', title: 'إعادة ربط Drive', at: iso(-7 * 86400000), severity: 'critical' as const },
];
const open = evaluateOwnerEscalations(items, { nowMs: NOW });
assert.equal(open.open.length, 1);
assert.equal(open.duplicatesCollapsed, 1);
assert.equal(open.stale.length, 1);
assert.equal(open.dueReminder.length, 1);
assert.equal(open.resolved.length, 0);
const cleared = evaluateOwnerEscalations(items, { nowMs: NOW, clearedEvidence: { drive: 'نسخة Drive نجحت بعد إعادة الربط' } });
assert.equal(cleared.open.length, 0);
assert.equal(cleared.resolved.length, 1);
assert.ok(cleared.resolved[0].evidence.includes('نجحت'));
const blank = evaluateOwnerEscalations(items, { nowMs: NOW, clearedEvidence: { drive: '   ' } });
assert.equal(blank.open.length, 1, 'دليل فارغ لا يغلق التصعيد');
assert.equal(blank.resolved.length, 0);

// 10) تنقية الأسرار.
const secret = evaluateOwnerEscalations([{ key: 'k', code: 'c', title: 'token=supersecret', at: iso(0) }], { nowMs: NOW });
assert.ok(!JSON.stringify(secret).includes('supersecret'));

console.log('engineer readiness and escalation safeguards: passed');
