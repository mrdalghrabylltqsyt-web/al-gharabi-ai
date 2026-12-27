import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { apiService } from '../../services/api';

const OVERALL_AR: Record<string, string> = {
  operational: 'تشغيلية',
  degraded: 'متصلة مع مؤشر فاشل',
  not_connected: 'غير متصلة',
  not_configured: 'إعداد ناقص',
  unavailable: 'لا موصل منفّذ',
};

const OVERALL_TONE: Record<string, string> = {
  operational: 'bg-emerald-950/60 border-emerald-500/30 text-emerald-300',
  degraded: 'bg-amber-950/50 border-amber-500/30 text-amber-300',
  not_connected: 'bg-rose-950/50 border-rose-500/30 text-rose-300',
  not_configured: 'bg-amber-950/50 border-amber-500/30 text-amber-300',
  unavailable: 'bg-slate-900 border-slate-700 text-slate-400',
};

const dim = (state: string) => {
  const ok = ['ready', 'valid', 'connected', 'verified', 'active'].includes(state);
  const bad = ['blocked', 'failing', 'failed', 'expired', 'missing', 'reauth_needed', 'disconnected', 'not_connected'].includes(state);
  if (state === 'failed_stale') return 'text-amber-400';
  return ok ? 'text-emerald-400' : bad ? 'text-rose-400' : 'text-slate-400';
};

/**
 * حقيقة حالة المنصات: سبعة معانٍ منفصلة في صف واحد. تعرض ما يعرفه الخادم فعلاً
 * (لا تقدير)، وتفصل «فشل نشر سابق للربط» عن «الحالة الراهنة».
 */
export const PlatformTruthPanel: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setData(await apiService.getPlatformStatusTruth());
    } catch (e: any) {
      setError(e?.message || 'تعذر تحميل حقيقة حالة المنصات');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (error) {
    return (
      <div className="p-4 rounded-2xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
        <TriangleAlert className="w-4 h-4" /> {error}
      </div>
    );
  }
  if (!data) return null;

  const rows: any[] = Array.isArray(data.platforms) ? data.platforms : [];
  const counts = data.counts || {};

  return (
    <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" /> حقيقة حالة المنصات
          </h3>
          <p className="text-[10px] text-slate-500 mt-1">
            جاهزية الكود ≠ الإعداد ≠ التفويض ≠ الاتصال ≠ القراءة ≠ النشر ≠ الاستقبال. لا «متصل» بلا تحقق المزوّد.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={busy}
          className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs font-bold text-slate-300 hover:text-white disabled:opacity-50 flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> تحديث
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-slate-500 text-right border-b border-slate-800">
              <th className="py-2 px-2">المنصة</th>
              <th className="py-2 px-2">الكود</th>
              <th className="py-2 px-2">الإعداد</th>
              <th className="py-2 px-2">التفويض</th>
              <th className="py-2 px-2">الاتصال</th>
              <th className="py-2 px-2">القراءة</th>
              <th className="py-2 px-2">النشر</th>
              <th className="py-2 px-2">الاستقبال</th>
              <th className="py-2 px-2">الحالة</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.platform} className="border-b border-slate-800/60 align-top">
                <td className="py-2 px-2 font-bold text-white whitespace-nowrap">{r.name}</td>
                <td className="py-2 px-2">{r.codeReady ? <span className="text-emerald-400">منفّذ</span> : <span className="text-slate-500">غير منفّذ</span>}</td>
                <td className={`py-2 px-2 ${dim(r.configuration?.state)}`}>{r.configuration?.state === 'ready' ? 'مضبوط' : 'ناقص'}</td>
                <td className={`py-2 px-2 ${dim(r.authorization?.state)}`}>{r.authorization?.state}</td>
                <td className={`py-2 px-2 ${dim(r.connection?.state)}`}>
                  {r.connection?.state === 'connected' && !r.connection?.providerVerified
                    ? <span className="text-amber-400">connected (غير متحقق)</span>
                    : <>{r.connection?.state}{r.connection?.providerVerified ? ' ✓' : ''}</>}
                </td>
                <td className={`py-2 px-2 ${dim(r.read?.state)}`}>{r.read?.state}</td>
                <td className={`py-2 px-2 ${dim(r.publish?.state)}`}>
                  {r.publish?.state}
                  {r.publish?.staleForCurrentConnection && <span className="block text-[9px] text-amber-400">سابق للربط</span>}
                </td>
                <td className={`py-2 px-2 ${dim(r.receive?.state)}`}>{r.receive?.state}{r.receive?.channel !== 'none' ? ` (${r.receive.channel})` : ''}</td>
                <td className="py-2 px-2">
                  <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${OVERALL_TONE[r.overall] || OVERALL_TONE.unavailable}`}>
                    {OVERALL_AR[r.overall] || r.overall}
                  </span>
                  <p className="text-[9px] text-slate-500 mt-1 max-w-[240px]">{r.explainAr}</p>
                  {r.ownerBlocker?.required && (
                    <p className="text-[9px] text-amber-300 mt-1">بيد المالك: {r.ownerBlocker.actionAr}</p>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid md:grid-cols-2 gap-2 text-[10px] text-slate-400">
        <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800">
          <span className="font-bold text-slate-300">نطاق الأعداد: </span>
          {counts.explanationAr}
        </div>
        <div className="p-2 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1">
          <div>منشورات: <b className="text-white">{counts.posts?.total ?? 0}</b> (منشور {counts.posts?.published ?? 0} · مجدول {counts.posts?.scheduled ?? 0})</div>
          <div>محاولات نشر: <b className="text-white">{counts.publishRecords?.total ?? 0}</b> (متحقق {counts.publishRecords?.verified ?? 0} · فشل {counts.publishRecords?.failed ?? 0})</div>
          <div>طابور محتوى: <b className="text-white">{counts.contentQueue?.total ?? 0}</b> · مهام أتمتة: <b className="text-white">{counts.automationJobs?.total ?? 0}</b></div>
        </div>
      </div>
    </div>
  );
};
