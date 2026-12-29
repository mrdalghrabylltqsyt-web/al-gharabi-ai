import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  BarChart3,
  TrendingUp,
  RefreshCw,
} from 'lucide-react';

export const AnalyticsView: React.FC = () => {
  const { platforms } = useApp();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const load = async () => { setLoading(true); try { const d = await (await import('../../services/api')).apiService.getAnalyticsOverview(); setData(d); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, []);
  const posts = data?.posts; const conversations = data?.conversations; const metrics = data?.metrics || {};
  const connectedPlatformsCount = data?.channels?.filter((x:any) => x.connected).length || 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="p-6 rounded-2xl glass flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-400" />
            تحليلات الأداء ومقارنة المنصات
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            رصد معدلات الوصول الحقيقية، نمو المتابعين، وتتبع تحويل الاستفسارات إلى عقود تقسيط فعلية.
          </p>
        </div>

        <div className="text-xs text-slate-300 bg-slate-950 px-4 py-2 rounded-xl border border-slate-800">
          الحالة: <span className="text-emerald-400 font-bold">بيانات مساحة العمل</span>
        </div><button onClick={() => void load()} disabled={loading} className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-white flex items-center gap-2"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> تحديث</button>
        <button onClick={async () => { setLoading(true); try { await (await import('../../services/api')).apiService.syncAnalytics(); } catch { /* يُعرض آخر حال بعد التحديث */ } finally { setLoading(false); } await load(); }} disabled={loading} className="px-3 py-2 rounded-xl bg-emerald-900/60 border border-emerald-700/50 text-xs font-bold text-emerald-200">جلب الأرقام من المنصات الآن</button>
      </div>

      <div className="p-4 rounded-2xl bg-amber-950/20 border border-amber-500/20 text-xs text-amber-200">الأرقام تُقرأ من المنصات نفسها تلقائياً كل {data?.metricsSync?.intervalHours ?? 6} ساعات (آخر جلب: {data?.metricsSync?.lastRunAt ? new Date(data.metricsSync.lastRunAt).toLocaleString('ar-IQ') : 'لم يتم بعد'} • {data?.metricsSync?.measuredRecords ?? 0} منشوراً مقاساً). ما لم تسمح به صلاحيات المنصة يظهر «—» ولا يُخترع.</div>

      {/* Main KPI Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl glass space-y-2">
          <span className="text-xs text-slate-400 block font-semibold">إجمالي المتابعين الموثقين</span>
          <div className="flex items-baseline gap-2">
            <span className={`text-2xl sm:text-3xl font-black ${typeof data?.followers === 'number' ? 'text-white' : 'text-slate-500'}`}>{typeof data?.followers === 'number' ? data.followers.toLocaleString() : '—'}</span>
          </div>
          <p className="text-[11px] text-slate-500">{typeof data?.followers === 'number' ? 'مجموع المتابعين المقروء فعلاً من المنصات' : 'لم يُقرأ عدد المتابعين من المنصات بعد'} • {connectedPlatformsCount} منصة متصلة</p>
        </div>

        <div className="p-5 rounded-2xl glass space-y-2">
          <span className="text-xs text-slate-400 block font-semibold">المنشورات والمحتوى</span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-black text-emerald-400">
              {posts?.verifiedPublished ?? posts?.total ?? 0}
            </span>
          </div>
          <p className="text-[11px] text-slate-500">منشور وصل فعلاً بمعرّف من المنصة ({posts?.verifiedPublishes ?? 0} نشر على المنصات{posts?.scheduledPublishes ? ` · ${posts.scheduledPublishes} مجدول` : ''}) • {posts?.total || 0} في مركز المحتوى</p>
        </div>

        <div className="p-5 rounded-2xl glass space-y-2">
          <span className="text-xs text-slate-400 block font-semibold">استفسارات التقسيط الواردة</span>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl sm:text-3xl font-black text-white">
              {data?.inquiries?.total ?? conversations?.total ?? 0}
            </span>
          </div>
          <p className="text-[11px] text-slate-500">تعليق/رسالة صنّفها النظام استفسار سعر/قسط/توفر • {data?.inquiries?.customers ?? 0} زبون متابَع</p>
        </div>

        <div className="p-5 rounded-2xl glass space-y-2">
          <span className="text-xs text-slate-400 block font-semibold">صفقات مسجّلة هذا الشهر</span>
          <div className="flex items-baseline gap-2">
            <span className={`text-2xl sm:text-3xl font-black ${typeof data?.commercial?.salesRecorded === 'number' ? 'text-emerald-400' : 'text-slate-500'}`}>
              {typeof data?.commercial?.salesRecorded === 'number' ? data.commercial.salesRecorded : '—'}
            </span>
          </div>
          <p className="text-[11px] text-slate-500">
            {typeof data?.commercial?.salesValue === 'number' ? `قيمة مسجّلة ${Number(data.commercial.salesValue).toLocaleString()} د.ع (ليست ربحاً)` : 'لا مبيعات مسجّلة بعد'}
            {' • '}
            {data?.commercial?.netProfitStatus === 'verified' && typeof data?.commercial?.netProfit === 'number'
              ? `صافي متحقق ${Number(data.commercial.netProfit).toLocaleString()} د.ع`
              : 'صافي الربح غير مؤكد (مدخلات ناقصة)'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">{[['المشاهدات',metrics.views],['الإعجابات',metrics.likes],['التعليقات والرسائل المستلمة',data?.inbound?.total ?? null],['المشاركات',metrics.shares],['الوصول',metrics.reach]].map(([label,value])=><div key={label} className="p-4 rounded-2xl glass"><p className="text-[11px] text-slate-500">{label}</p><p className={`text-lg font-black mt-1 ${value === null || value === undefined ? 'text-slate-500' : 'text-white'}`}>{value === null || value === undefined ? '—' : Number(value).toLocaleString()}</p></div>)}</div>
      {!data?.externalMetricsAvailable && <p className="text-[11px] text-slate-500 -mt-3">«—» = لم يُجلب هذا المؤشر من المنصات بعد (لا نعرض صفراً غير حقيقي). التعليقات والرسائل رقم حقيقي مستلم فعلاً.</p>}

      {/* Platform Comparison Table */}
      <div className="p-6 rounded-2xl glass space-y-4">
        <h3 className="font-bold text-sm text-white flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-emerald-400" />
          أداء المنصات الاجتماعية وقنوات التواصل المربوطة
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="pb-3 font-semibold">المنصة</th>
                <th className="pb-3 font-semibold">المعرّف / الحساب</th>
                <th className="pb-3 font-semibold">حالة الاتصال</th>
                <th className="pb-3 font-semibold">المتابعون</th>
                <th className="pb-3 font-semibold">معدل التفاعل</th>
                <th className="pb-3 font-semibold">منشورات فعلية</th>
                <th className="pb-3 font-semibold">تعليقات/رسائل مستلمة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {(data?.channels || platforms.map((p:any)=>({platform:p.id,name:p.name,connected:p.status==='connected',posts:p.postsCount||0,conversations:p.unreadMessages||0}))).map((p:any) => (
                <tr key={p.platform || p.id} className="hover:bg-slate-950/40 transition">
                  <td className="py-3.5 font-bold text-white flex items-center gap-2">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        p.connected ? 'bg-emerald-400' : 'bg-slate-600'
                      }`}
                    />
                    {p.name}
                  </td>
                  <td className="py-3.5 text-slate-400 font-mono text-[11px]">
                    {p.connected ? 'اتصال فعلي مسجل' : 'لم يُربط بعد'}
                  </td>
                  <td className="py-3.5">
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-md font-bold ${
                        p.connected
                          ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {p.connected ? 'متصل' : 'غير متصل'}
                    </span>
                  </td>
                  <td className="py-3.5 text-slate-300 font-mono">
                    {typeof p.followers === 'number' ? p.followers.toLocaleString() : '—'}
                  </td>
                  <td className="py-3.5 text-emerald-400 font-mono font-bold">
                    {typeof p.engagementRate === 'number' ? `${p.engagementRate}%` : '—'}
                  </td>
                  <td className="py-3.5 text-slate-300 font-mono" title={p.planned !== undefined ? `مستهدفة في ${p.planned} منشور • فشل ${p.failed || 0}` : undefined}>{p.posts || 0}{p.failed ? <span className="text-rose-400/80 text-[10px] mr-1">({p.failed} فشل)</span> : null}</td>
                  <td className="py-3.5 text-slate-300 font-mono">{p.inbound ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
