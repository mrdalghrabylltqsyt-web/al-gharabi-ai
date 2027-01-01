import React from 'react';

/**
 * لوحة «نافذة العمل والاستئناف الصباحي» (Issue #246): حالة دورة اليوم من الخادم الحقيقي
 * (GET /api/owner/daily-cycle) — النافذة 08:00–23:00 بغداد، النوم الليلي، ما استُعيد صباحاً،
 * وما بقي بيد المالك. الأرقام من سجلات الخادم فقط؛ لا رقم مخترع ولا ادعاء استعادة كاملة.
 */

type Props = {
  dc: any;
  now: number;
  busy: boolean;
  onRecover: () => void;
};

const PHASE_COLOR: Record<string, string> = {
  ACTIVE: '#34D399',
  DEGRADED: '#FBBF24',
  NEEDS_OWNER: '#F87171',
  SLEEPING: '#93A1C3',
  QUIESCING: '#93A1C3',
  WAKING: '#60A5FA',
  RECONCILING: '#A78BFA',
};

const stamp = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  return new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
};

export const DailyCyclePanel: React.FC<Props> = ({ dc, now, busy, onRecover }) => {
  if (!dc) return <div style={{ fontSize: 12, color: '#93A1C3' }}>دورة اليوم: تُقرأ الحالة من الخادم…</div>;
  const phase = String(dc.phase || '');
  const color = PHASE_COLOR[phase] || '#93A1C3';
  const window = dc.window || {};
  const pending = dc.pending || {};
  const report = dc.lastReport || null;
  const quota = dc.quota || {};
  const offline = Number.isFinite(Number(dc.offlineMinutes)) ? `${dc.offlineMinutes} دقيقة` : 'غير معروفة';
  const plannedQuiet = Number(dc.plannedQuietMinutes) > 0 ? `${dc.plannedQuietMinutes} دقيقة` : null;
  const quietWin = dc.quietWindow || null;
  const unprocessed = Number.isFinite(Number(dc.unprocessedIntervalMinutes)) ? `${dc.unprocessedIntervalMinutes} دقيقة` : null;
  const wakeDelay = report && Number.isFinite(Number(report.wakeDelayMinutes)) ? Number(report.wakeDelayMinutes) : null;
  const recoverySecs = report && Number.isFinite(Number(report.recoveryDurationSeconds)) ? Number(report.recoveryDurationSeconds) : null;
  const offSchedule = report && Number.isFinite(Number(report.offScheduleMinutes)) ? Number(report.offScheduleMinutes) : null;
  return (
    <div aria-label="نافذة العمل والاستئناف الصباحي" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: 13, color: '#A5B4FC' }}>🌙 نافذة العمل والاستئناف الصباحي</h3>
        <span data-station="check:window.active" data-st-name="نافذة العمل" className="lbr-eng-badge" style={{ borderColor: window.active ? '#34D399' : '#93A1C3', color: window.active ? '#6EE7B7' : '#C9D3EA' }}>
          {window.active ? 'مفتوحة الآن' : 'نائمة الآن'} · {window.labelAr || '08:00–23:00 بغداد'}
        </span>
        <span className="lbr-eng-badge" style={{ borderColor: color, color }} title={dc.phaseLabelAr}>
          {dc.phaseLabelAr || phase}
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" className="lbr-tab" disabled={busy || dc?.recovery?.running} onClick={onRecover}>استأنف الآن</button>
      </div>

      <div style={{ fontSize: 11.5, color: '#C9D3EA', lineHeight: 1.8 }}>
        آخر نقطة تفتيش: {stamp(dc.lastQuiescedAt)} · البدء المتحقق: {stamp(dc.lastWakeVerifiedAt)}
        {' '}· فجوة آخر نقطة تفتيش ← الاستيقاظ: {offline} (ليست كامل النافذة الهادئة)
        {plannedQuiet ? <div style={{ color: '#93A1C3' }}>النافذة الهادئة المخطّطة: {plannedQuiet}{quietWin ? ` (${stamp(quietWin.startAt)} → ${stamp(quietWin.endAt)})` : ''}{unprocessed ? ` · الفترة غير المعالجة: ${unprocessed}` : ''}</div> : null}
        {(dc.recoveryStartedAt || dc.recoveryCompletedAt) ? <div style={{ color: '#93A1C3' }}>بدأ الاستئناف: {stamp(dc.recoveryStartedAt)} · اكتمل: {stamp(dc.recoveryCompletedAt)}{recoverySecs != null ? ` (${recoverySecs} ثانية)` : ''}</div> : null}
        {wakeDelay != null ? <div style={{ color: wakeDelay > 0 ? '#FBBF24' : '#6EE7B7' }}>{wakeDelay > 0 ? `تأخر الاستيقاظ: ${wakeDelay} دقيقة بعد نهاية النافذة الهادئة` : 'الاستيقاظ في موعده: بلا تأخر'}</div> : null}
        {report?.verdictAr ? <div style={{ color: '#93A1C3' }}>الحكم: {report.verdictAr}</div> : null}
        {offSchedule != null ? <div style={{ color: '#FBBF24' }}>تشغيل خارج الجدول: رُصدت العملية حيّة حتى {stamp(report?.offScheduleObservedUntil)} ({offSchedule} دقيقة بعد بدء النوم) — تُحتسب ضمن الساعات الملاحَظة.</div> : null}
        {dc.blocksPublishing ? <div style={{ color: '#FBBF24' }}>⏳ النشر الخارجي محجوب الآن أثناء الاستئناف (لا نشر بلا موافقة ولا اندفاع عند الاستيقاظ).</div> : null}
        {dc.leaseHeld ? <div style={{ color: '#93A1C3' }}>قفل استئناف حيّ (يمنع تشغيلاً مزدوجاً).</div> : null}
        {dc.recovery?.lastError ? <div style={{ color: '#F87171' }}>آخر خطأ استئناف: {dc.recovery.lastError}</div> : null}
        {dc.recovery?.degradedReasonAr ? <div style={{ color: '#FBBF24' }}>{dc.recovery.degradedReasonAr}</div> : null}
        <div>
          معلّق: {Number(pending.inquiries) || 0} استفسار · {Number(pending.comments) || 0} تعليق · {Number(pending.scheduledPosts) || 0} نشر مجدول · {Number(pending.uncertainOperations) || 0} عملية غير محسومة
        </div>
        <div>
          حصة Render: {quota.renderHoursThisMonth == null ? 'غير متاحة' : `${quota.renderHoursThisMonth} / ${quota.renderLimitHours} ساعة`}
          {' '}({quota.renderBasis === 'measured' ? 'مقيسة' : 'تقديرية'})
          {quota.asOf ? <span style={{ color: '#93A1C3' }}> · لقطة محفوظة عند {stamp(quota.asOf)} (الرقم اللحظي في مؤشر الحصص)</span> : null}
        </div>
        {report ? (
          <div style={{ marginTop: 2, borderTop: '1px solid #1E293B', paddingTop: 4 }}>
            <b style={{ color: '#A5B4FC' }}>تقرير استئناف الغرابي AI الصباحي</b> · {stamp(report.generatedAt)}
            <div>
              استُعيد: {Number(report.recovered?.messages) || 0} رسالة · {Number(report.recovered?.comments) || 0} تعليق · {Number(report.recovered?.seriousBuyers) || 0} زبون جاد
              {' '}· مكرر مُنع: {Number(report.duplicatesPrevented) || 0}
            </div>
            <div>
              جداول فاتت: {Number(report.missedSchedules) || 0} · أُعيدت جدولتها: {Number(report.rescheduled) || 0} · بيد المالك: {Number(report.heldForOwner) || 0}
              {' '}· فجوات غير قابلة للاستعادة: {(report.unrecoverableGaps || []).length}
            </div>
            {(report.ownerActions || []).length ? <div style={{ color: '#FDE68A' }}>مطلوب منك: {(report.ownerActions || []).join(' · ')}</div> : null}
            {(report.limitationsAr || []).length ? <div style={{ color: '#93A1C3', fontSize: 11 }}>{(report.limitationsAr || []).join(' ')}</div> : null}
          </div>
        ) : <div style={{ color: '#93A1C3' }}>لا تقرير صباحي بعد (يُبنى بعد أول استئناف متحقق).</div>}
      </div>
    </div>
  );
};
