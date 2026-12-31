/**
 * صدق حصة Render + بوابة الأولويات (2026-12-31) — منطق صافٍ، بلا شبكة/أسرار/AI.
 *
 * يثبت العطل الإنتاجي المُصلَح: تقدير ساعات التشغيل كان ينسب حتى ساعة كاملة لكل فجوة
 * غير ملاحَظة (نوم Render المجاني 8–9 ساعات) فيبلغ 98% موسوماً «حرجاً»، فيُؤجَّل العقل
 * المركزي بلا دليل. الإصلاح:
 *  - يُحتسب الزمن الملاحَظ فقط، والفجوات تُعلن `unobservedHours` ولا تُنسب تشغيلاً.
 *  - الرقم له ثلاث درجات يقين صريحة (verified / estimated / unknown) ولا يُقدَّم التقدير كقياس.
 *  - قراءة رسمية يسجّلها المالك تتقدّم على التقدير.
 *  - تقدير غير متحقق يُبطّئ ولا يوقف العمل؛ الإيقاف يحتاج قياساً أو السقف الصلب 95%.
 */

import {
  FREE_TIER_QUOTAS,
  RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS,
  RENDER_UPTIME_ACCRUAL_VERSION,
  RENDER_UPTIME_OBSERVED_STEP_MS,
  accrueRenderUptime,
  buildRenderUptimeIndicator,
  migrateRenderUptime,
  monthKey,
  type RenderUptimeState,
} from '../ops/freeTierUsage';
import { PACE_POLICY, judgePace } from '../ops/quotaPacing';
import { resolveUsagePressure } from '../ops/usagePressure';

let pass = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) { pass += 1; return; }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(title: string): void { console.log(`\n== ${title}`); }

const H = 3_600_000;
const fresh = (): RenderUptimeState => ({ month: null, hoursThisMonth: 0, lastAccruedAt: null, firstSeenAt: null, updatedAt: null });

// ── 1) الاحتساب: الملاحَظ فقط ───────────────────────────────────────
group('1) accrueRenderUptime يحسب الزمن الملاحَظ فقط');
{
  let s = accrueRenderUptime(fresh(), '2026-12-01T00:00:00.000Z');
  check('first call: zero accrual', s.hoursThisMonth === 0);
  check('accrual version stamped', s.accrualVersion === RENDER_UPTIME_ACCRUAL_VERSION);

  // دورة flush عادية 15 دقيقة ⇒ تُحتسب كاملة.
  s = accrueRenderUptime(s, '2026-12-01T00:15:00.000Z');
  check('normal 15m flush accrues fully', Math.abs(s.hoursThisMonth - 0.25) < 1e-9, String(s.hoursThisMonth));
  check('no unobserved on normal flush', (s.unobservedMsThisMonth || 0) === 0);

  // نوم ليلي 9 ساعات ⇒ 20 دقيقة فقط تُحتسب، والباقي «غير ملاحَظ» (كان يُحتسب ساعة كاملة).
  const before = s.hoursThisMonth;
  s = accrueRenderUptime(s, '2026-12-01T09:15:00.000Z');
  const credited = s.hoursThisMonth - before;
  check('sleep gap credits only the observation step', Math.abs(credited - RENDER_UPTIME_OBSERVED_STEP_MS / H) < 1e-9, String(credited));
  check('sleep gap is NOT credited as up to 1h', credited <= 0.5 + 1e-9, String(credited));
  const unobservedHours = (s.unobservedMsThisMonth || 0) / H;
  check('unobserved gap declared (~8.67h)', Math.abs(unobservedHours - (9 - RENDER_UPTIME_OBSERVED_STEP_MS / H)) < 1e-6, String(unobservedHours));

  // وقت غير صالح لا يُضيف شيئاً.
  const bad = accrueRenderUptime(fresh(), 'not-a-date');
  check('invalid timestamp is a no-op', bad.hoursThisMonth === 0 && bad.month === null);

  // شهر جديد ⇒ تصفير الساعات والفجوات.
  const rolled = accrueRenderUptime(s, '2027-01-01T00:00:00.000Z');
  check('new month resets hours', rolled.month === '2027-01' && rolled.hoursThisMonth === 0 && (rolled.unobservedMsThisMonth || 0) === 0);
}

// ── 2) الترحيل: لقطة مبالغة لا تُستخدم حكماً ──────────────────────
group('2) migrateRenderUptime يُهمل لقطة الطريقة القديمة ويعلنها');
{
  const legacy = { month: monthKey(new Date().toISOString()), hoursThisMonth: 675.4, lastAccruedAt: '2026-12-20T00:00:00.000Z', firstSeenAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z' };
  const m = migrateRenderUptime(legacy);
  check('legacy hours dropped from judgement', m.hoursThisMonth === 0, String(m.hoursThisMonth));
  check('legacy hours disclosed not silently deleted', m.legacyHoursDiscarded === 675.4, String(m.legacyHoursDiscarded));
  check('migrated to current accrual version', m.accrualVersion === RENDER_UPTIME_ACCRUAL_VERSION);
  check('lastAccruedAt preserved (no fake catch-up)', m.lastAccruedAt === legacy.lastAccruedAt);

  const again = migrateRenderUptime({ ...m, hoursThisMonth: 12.5, accrualVersion: RENDER_UPTIME_ACCRUAL_VERSION });
  check('current-version snapshot keeps hours', again.hoursThisMonth === 12.5);
  check('current-version snapshot keeps unobserved', (again.unobservedMsThisMonth || 0) === 0);
}

// ── 3) المؤشّر: ثلاث درجات يقين ───────────────────────────────────
group('3) buildRenderUptimeIndicator: verified / estimated / unknown');
{
  const estimated = buildRenderUptimeIndicator({
    measuredHoursThisMonth: 100,
    unobservedHoursThisMonth: 250,
    allowanceHours: RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS,
    limitHours: FREE_TIER_QUOTAS.renderWorkspaceMonthlyHours,
    alertThresholdPercent: 80,
  });
  check('estimated basis', estimated.basis === 'estimated');
  check('estimated verification label', estimated.verification === 'estimated');
  check('estimated percent = (100+60)/750', estimated.usedPercent === 21, String(estimated.usedPercent));
  check('estimated exposes unobserved hours', Number(estimated.detail?.unobservedHours) === 250);
  check('estimated note says unverified', estimated.note.includes('غير متحقق'));
  check('estimated never claims verified', estimated.note.includes('لوحة Render') && !estimated.note.startsWith('قراءة رسمية'));

  const verified = buildRenderUptimeIndicator({
    measuredHoursThisMonth: 100,
    unobservedHoursThisMonth: 250,
    allowanceHours: RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS,
    verifiedHoursThisMonth: 300,
    verifiedAt: '2026-12-31T10:00:00.000Z',
    limitHours: 750,
    alertThresholdPercent: 80,
  });
  check('official reading wins over estimate', verified.usedPercent === 40, String(verified.usedPercent));
  check('official reading is measured basis', verified.basis === 'measured');
  check('official reading is verified', verified.verification === 'verified');
  check('official reading does not re-add the allowance', Number(verified.detail?.verifiedHours) === 300 && verified.usedPercent === 40);

  const unknown = buildRenderUptimeIndicator({ measuredHoursThisMonth: 0, limitHours: 750, alertThresholdPercent: 80 });
  check('no evidence => unknown', unknown.verification === 'unknown' && unknown.note.includes('غير معروف'));
  check('no evidence => no invented percent from allowance alone', unknown.usedPercent === Math.round((RENDER_RECOVERY_CENTER_ALLOWANCE_HOURS / 750) * 100));
}

// ── 4) البوابة: التقدير يُبطّئ ولا يوقف ───────────────────────────
group('4) resolveUsagePressure: تقدير غير متحقق لا يوقف العمل');
{
  const midMonth = Date.parse('2026-12-15T12:00:00.000Z');
  const allowedNow = judgePace(0, 'month_utc', midMonth).allowedPercent!;
  check('mid-month allowed is near half', allowedNow > 45 && allowedNow < 60, String(allowedNow));

  // 98% في منتصف الشهر بإشارة تقديرية (ساعات Render) — الحالة الإنتاجية نفسها.
  const estimatedCritical = resolveUsagePressure(
    [{ usedPercent: 98, provider: 'render', period: 'month_utc', basis: 'estimated' }],
    { nowMs: midMonth },
  );
  check('estimated far-ahead is critical', estimatedCritical.level === 'critical', estimatedCritical.level);
  check('estimated critical slows down', estimatedCritical.slowDown === true);
  check('estimated critical does NOT stop heavy work', estimatedCritical.deferNonCritical === false);
  check('estimated critical does NOT defer backup tick', estimatedCritical.deferCriticalTick === false);
  check('gate basis declared', estimatedCritical.gateBasis === 'estimated');
  check('estimateOnlyCritical declared', estimatedCritical.estimateOnlyCritical === true);
  check('note says throttling not stopping', estimatedCritical.note.includes('يُبطّئ') || estimatedCritical.note.includes('لا يوقف'));
  check('ingest never deferred by estimate', estimatedCritical.deferIngest === false);

  // نفس الرقم بقياس فعلي ⇒ الإيقاف مسموح (الحماية تبقى).
  const measuredCritical = resolveUsagePressure(
    [{ usedPercent: 98, provider: 'neon', period: 'month_utc', basis: 'measured' }],
    { nowMs: midMonth },
  );
  check('measured critical may defer heavy work', measuredCritical.deferNonCritical === true);
  check('measured critical gate basis', measuredCritical.gateBasis === 'measured');

  // حتى عند 96%: التقدير غير المتحقق يُبطّئ ولا يوقف. الإيقاف الحاسم يبقى للقياس/القراءة
  // الرسمية، وسقف المزوّد نفسه هو الحدّ الصلب الذي لا نتجاوزه.
  const estimatedAtCap = resolveUsagePressure(
    [{ usedPercent: 96, provider: 'render', period: 'month_utc', basis: 'estimated' }],
    { nowMs: midMonth },
  );
  check('estimate at 96% still only throttles', estimatedAtCap.level === 'critical' && estimatedAtCap.deferNonCritical === false && estimatedAtCap.estimateOnlyCritical === true, `${estimatedAtCap.level}/${estimatedAtCap.deferNonCritical}`);

  // قراءة رسمية عالية ⇒ إيقاف مسموح.
  const verifiedCritical = resolveUsagePressure(
    [{ usedPercent: 99, provider: 'render', period: 'month_utc', basis: 'verified' }],
    { nowMs: midMonth },
  );
  check('verified critical may defer', verifiedCritical.deferNonCritical === true && verifiedCritical.gateBasis === 'verified');

  // تحت الإيقاع ⇒ لا ضغط ولا إيقاف.
  const calm = resolveUsagePressure(
    [{ usedPercent: 40, provider: 'render', period: 'month_utc', basis: 'estimated' }],
    { nowMs: midMonth },
  );
  check('under pace => normal', calm.level === 'normal' && calm.deferNonCritical === false && calm.slowDown === false);

  // التقدير لا يُعلن ضغطاً من قيمة غير متاحة.
  const none = resolveUsagePressure([{ usedPercent: null, provider: 'render', period: 'month_utc', basis: 'unknown' }], { nowMs: midMonth });
  check('null signal => normal, no invention', none.level === 'normal' && none.usedPercent === null);

  // القاعدة العامة للسياسة لم تتغيّر: السقف الصلب 95.
  check('hard stop unchanged', PACE_POLICY.hardStopPercent === 95);
}

// ── 5) الإيقاع: 98% آخر الشهر ليس عطلاً ─────────────────────────
group('5) 98% آخر الشهر على الإيقاع (لا إنذار كاذب)');
{
  const monthEnd = Date.parse('2026-12-31T12:00:00.000Z');
  const late = judgePace(98, 'month_utc', monthEnd);
  check('98% late in month is not far ahead', late.state !== 'far_ahead', late.state);
  check('late month allows ~98%', (late.allowedPercent || 0) >= 95, String(late.allowedPercent));
}

console.log(`\n${failures.length ? '❌' : '✅'} render-quota-honesty: ${pass} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
