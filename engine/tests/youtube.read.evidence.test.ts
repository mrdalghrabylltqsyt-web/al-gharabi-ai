/**
 * دليل قراءة المراقب (2026-12-31) — منطق صافٍ، بلا شبكة/أسرار.
 *
 * يثبت العطل المُصلَح: YouTube كان يعرض «آخر قراءة» من `lastPollAt` (وقت آخر محاولة)
 * وهو يُحدَّث حتى عند تخطّي الحصة أو فشل القراءة، فيبدو «سليماً» بلا قراءة فعلية،
 * وتظهر «0 تفاعل» كأنها نتيجة مؤكدة. الآن القراءة الناجحة لها دليل مستقل، والتخطّي
 * يُعلن سببه ولا يُحوَّل إلى نجاح أو إلى صفر مؤكد.
 */

import { READ_OUTCOME_AR, deriveReadEvidence, readAgeMinutes } from '../ops/readEvidence';

let pass = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) { pass += 1; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(title: string): void { console.log(`\n== ${title}`); }

const NOW = Date.parse('2026-12-31T15:00:00.000Z');
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();

// ── 1) الحالة الإنتاجية: محاولة حديثة، قراءة قديمة ────────────────
group('1) تخطّي الحصة لا يُعلن قراءة سليمة');
{
  const ev = deriveReadEvidence({
    lastPollAt: iso(5),
    lastReadOkAt: iso(180),
    lastPollOutcome: 'skipped_quota_paced',
    lastError: null,
    consecutiveErrors: 0,
  }, NOW);
  check('not attempted (a skip is not a read)', ev.attempted === false);
  check('ok is null, not true', ev.ok === null, String(ev.ok));
  check('lastReadAt is the real successful read', ev.lastReadAt === iso(180), String(ev.lastReadAt));
  check('attempt time preserved separately', ev.lastAttemptAt === iso(5));
  check('outcome declared', ev.outcome === 'skipped_quota_paced');
  check('reason names the skip', ev.reasonAr.includes('إيقاع الحصة'), ev.reasonAr);
  check('read age reflects the real read', readAgeMinutes(ev.lastReadAt, NOW) === 180);
}

// ── 2) العطل القديم: محاولة فقط بلا دليل قراءة ──────────────────
group('2) lastPollAt وحده لا يعني قراءة ناجحة (العطل القديم)');
{
  const ev = deriveReadEvidence({ lastPollAt: iso(2), lastReadOkAt: null, lastPollOutcome: null }, NOW);
  check('no read evidence => ok null', ev.ok === null, String(ev.ok));
  check('no read evidence => lastReadAt null', ev.lastReadAt === null);
  check('no read evidence => attempted false', ev.attempted === false);
  check('reason declares no read yet', ev.reasonAr.includes('لا محاولة قراءة'), ev.reasonAr);
}

// ── 3) فشل القراءة ──────────────────────────────────────────────
group('3) فشل القراءة لا يُعلن سليماً');
{
  const ev = deriveReadEvidence({
    lastPollAt: iso(3), lastReadOkAt: iso(90), lastPollOutcome: 'read_ok', lastError: 'VIDEO_LIST_FAILED', consecutiveErrors: 2,
  }, NOW);
  check('error wins over stale success marker', ev.outcome === 'error' && ev.ok === false, `${ev.outcome}/${ev.ok}`);
  check('last successful read still reported', ev.lastReadAt === iso(90));
  check('error reason quotes the technical code', ev.reasonAr.includes('VIDEO_LIST_FAILED'), ev.reasonAr);
  const privateErr = deriveReadEvidence({ lastPollAt: iso(3), lastReadOkAt: null, lastError: 'PRIVACY_CANARY_AUTHOR wrote: secret text', consecutiveErrors: 1 }, NOW);
  check('free-text error is never surfaced', !privateErr.reasonAr.includes('PRIVACY_CANARY') && !privateErr.reasonAr.includes('secret'), privateErr.reasonAr);
}

// ── 4) قراءة ناجحة ──────────────────────────────────────────────
group('4) قراءة ناجحة = الدليل الوحيد للسليم');
{
  const ev = deriveReadEvidence({ lastPollAt: iso(1), lastReadOkAt: iso(1), lastPollOutcome: 'read_ok', lastError: null, consecutiveErrors: 0 }, NOW);
  check('read_ok => ok true', ev.ok === true && ev.attempted === true);
  check('read_ok => lastReadAt = read time', ev.lastReadAt === iso(1));
  check('read_ok reason', ev.reasonAr.includes('قراءة ناجحة'));
}

// ── 5) نافذة النوم + بوابة معطّلة + لا قراءة ────────────────────
group('5) النوم والتعطّل يعلنان سببهما لا صفراً مؤكداً');
{
  const sleep = deriveReadEvidence({ lastPollAt: iso(600), lastReadOkAt: iso(600), lastPollOutcome: 'outside_window' }, NOW);
  check('outside window => not ok and not attempted', sleep.ok === null && sleep.attempted === false);
  check('outside window reason', sleep.reasonAr.includes('نافذة العمل'), sleep.reasonAr);
  const gate = deriveReadEvidence({ lastPollAt: iso(10), lastReadOkAt: null, lastPollOutcome: 'skipped_gate' }, NOW);
  check('gate skip reason declared', gate.reasonAr.includes('بوابة'), gate.reasonAr);
  const low = deriveReadEvidence({ lastPollAt: iso(10), lastReadOkAt: iso(30), lastPollOutcome: 'skipped_quota_low' }, NOW);
  check('quota low reason declared', low.reasonAr.includes('الحصة'), low.reasonAr);
  const never = deriveReadEvidence({}, NOW);
  check('never attempted', never.outcome === 'never' && never.ok === null && never.lastReadAt === null);
}

// ── 6) كل نتيجة لها نصّ عربي ─────────────────────────────────────
group('6) نصوص النتائج مكتملة');
{
  const keys = ['read_ok', 'skipped_gate', 'skipped_quota_low', 'skipped_quota_paced', 'outside_window', 'error', 'never'] as const;
  for (const k of keys) check(`label for ${k}`, typeof READ_OUTCOME_AR[k] === 'string' && READ_OUTCOME_AR[k].length > 5);
}

console.log(`\n${failures.length ? '❌' : '✅'} youtube-read-evidence: ${pass} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
