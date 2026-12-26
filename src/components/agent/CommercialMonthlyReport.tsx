import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { apiService } from '../../services/api';

/**
 * تقرير الشهر التجاري (ربط 2026-10-26): مسار `/api/commercial/monthly-report` كان موجوداً
 * في الخادم بلا أي شاشة تعرضه. يعرض لكل منصة: الاستفسارات، والمبيعات المؤكدة، وقيمتها —
 * من السجلات الحقيقية فقط (لا تقدير).
 */
const PLATFORM_AR: Record<string, string> = { facebook: 'فيسبوك', instagram: 'إنستغرام', youtube: 'يوتيوب', threads: 'ثريدز', tiktok: 'تيك توك', telegram: 'تيليغرام', whatsapp: 'واتساب', x: 'X', snapchat: 'سناب شات', google_business: 'Google Business', unknown: 'غير محدد' };

function monthOptions(n = 6): string[] {
  const out: string[] = [];
  const d = new Date();
  for (let i = 0; i < n; i += 1) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export function CommercialMonthlyReport() {
  const months = monthOptions();
  const [month, setMonth] = useState(months[0]);
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setReport(await apiService.getCommercialMonthlyReport(month)); }
    catch (e: any) { setError(e?.message || 'تعذر تحميل التقرير'); }
    finally { setLoading(false); }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const rows: any[] = Array.isArray(report?.rows) ? report.rows : [];
  const t = report?.totals || { inquiries: 0, sales: 0, salesValue: 0 };
  const fmt = (n: number) => Number(n || 0).toLocaleString('ar-IQ');
  // التعاقب من الـcohort الذي يحسبه الخادم بالـleadId — لا قسمة مجاميع شهرية.
  const cohortRows: any[] = Array.isArray(report?.cohort) ? report.cohort : [];
  const cohortOf = (platform: string) => cohortRows.find((c) => c.platform === platform) || null;
  const attribution = report?.attribution || null;
  const profit = report?.profit || null;
  const invalidAmountSales = Number(report?.excluded?.invalidAmountSales || 0);

  return (
    <section className="glass rounded-2xl p-5 space-y-3" dir="rtl" aria-label="تقرير الشهر التجاري">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-semibold text-slate-100 flex items-center gap-2"><BarChart3 className="w-4 h-4 text-emerald-300" /> تقرير الشهر — من أي منصة جاء الزبائن والمبيعات</h3>
        <div className="flex items-center gap-2">
          <select value={month} onChange={(e) => setMonth(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white" aria-label="الشهر">
            {months.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <button type="button" onClick={() => void load()} disabled={loading} className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white flex items-center gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> تحديث
          </button>
        </div>
      </div>
      {error && <p className="text-xs text-rose-300">{error}</p>}
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800"><p className="text-[10px] text-slate-400">استفسارات</p><p className="text-lg font-bold text-white">{fmt(t.inquiries)}</p></div>
        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800"><p className="text-[10px] text-slate-400">مبيعات مؤكدة</p><p className="text-lg font-bold text-emerald-300">{fmt(t.sales)}</p></div>
        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800"><p className="text-[10px] text-slate-400">قيمة المبيعات (د.ع)</p><p className="text-lg font-bold text-cyan-300">{fmt(t.salesValue)}</p></div>
      </div>
      {attribution && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800"><p className="text-[10px] text-slate-400">إسناد متحقق</p><p className="text-sm font-bold text-emerald-300">{fmt(attribution.verified?.sales)} · {fmt(attribution.verified?.value)} د.ع</p></div>
          <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800"><p className="text-[10px] text-slate-400">إقرار المالك</p><p className="text-sm font-bold text-sky-300">{fmt(attribution.ownerAsserted?.sales)} · {fmt(attribution.ownerAsserted?.value)} د.ع</p></div>
          <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800"><p className="text-[10px] text-slate-400">غير منسوب</p><p className="text-sm font-bold text-slate-300">{fmt(attribution.unattributed?.sales)} · {fmt(attribution.unattributed?.value)} د.ع</p></div>
        </div>
      )}
      {profit && (
        <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3">
          <p className="text-[11px] font-bold text-slate-200">الربح: {profit.status === 'verified' ? `صافي ${fmt(profit.totals?.netProfit)} د.ع` : 'غير متاح (مدخلات ناقصة)'}</p>
          <p className="text-[10px] text-slate-500">{profit.note} • مدخلات ناقصة: {Array.isArray(profit.missingInputs) ? profit.missingInputs.length : 0} • مصروفات ملغاة: {fmt(profit.totals?.voidedExpenses)} • مرتجعات ملغاة: {fmt(profit.totals?.voidedReturns)}</p>
        </div>
      )}
      {invalidAmountSales > 0 && <p className="text-[10px] text-amber-300">{invalidAmountSales} صفقة مستبعدة لأن مبلغها غير صالح (الدينار الصحيح فقط).</p>}
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500 text-center py-3">{loading ? 'جارٍ التحميل…' : 'لا استفسارات ولا مبيعات مسجّلة لهذا الشهر.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-slate-400"><th className="text-right p-2">المنصة</th><th className="p-2">استفسارات</th><th className="p-2">مبيعات</th><th className="p-2">القيمة</th><th className="p-2">تعاقب مسجّل (cohort)</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.platform} className="border-t border-slate-800 text-slate-200">
                  <td className="p-2">{PLATFORM_AR[r.platform] || r.platform}</td>
                  <td className="p-2 text-center">{fmt(r.inquiries)}</td>
                  <td className="p-2 text-center">{fmt(r.sales)}</td>
                  <td className="p-2 text-center">{fmt(r.salesValue)}</td>
                  <td className="p-2 text-center">{(() => {
                    const c = cohortOf(r.platform);
                    return c && typeof c.conversionRate === 'number'
                      ? `${Math.round(c.conversionRate * 100)}% (${fmt(c.convertedLeads)}/${fmt(c.leads)})`
                      : '—';
                  })()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[10px] text-slate-500">من السجلات الحقيقية فقط — البيع يُحسب عند تأكيده من صندوق الزبائن. التعاقب من cohort: مبيعات مرتبطة بـlead من الشهر نفسه بأدلة، لا قسمة مجاميع ولا سببية.</p>
    </section>
  );
}
