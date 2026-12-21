import React, { useEffect, useState } from 'react';
import { Database, RefreshCw } from 'lucide-react';

/**
 * لافتة وضع الصيانة: تقرأ `/api/health` (503 مع mode=maintenance) وتعرض السبب
 * المنقّى. لا تُظهر أي تفاصيل داخلية أو أسرار، وتعمل قبل تسجيل الدخول لأن
 * الحالة نفسها (ومنها جلسات المالك) غير متاحة.
 */
interface MaintenanceInfo {
  active: boolean;
  reason: string | null;
  message: string | null;
  nextRetryAt: string | null;
  attempts: number;
}

export const MaintenanceBanner: React.FC = () => {
  const [info, setInfo] = useState<MaintenanceInfo>({ active: false, reason: null, message: null, nextRetryAt: null, attempts: 0 });
  const [checking, setChecking] = useState(false);

  const check = React.useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const body: any = await res.json().catch(() => null);
      const active = body?.mode === 'maintenance' || body?.status === 'maintenance';
      setInfo({
        active,
        reason: active ? String(body?.database?.reason || body?.error || '').slice(0, 200) || null : null,
        message: active ? String(body?.database?.failure?.hint || body?.error || '').slice(0, 400) || null : null,
        nextRetryAt: active ? (body?.database?.nextRetryAt || null) : null,
        attempts: active ? Number(body?.database?.attempts || 0) : 0,
      });
    } catch {
      // انقطاع شبكة لا يعني صيانة؛ لا لافتة كاذبة.
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check();
    const timer = setInterval(() => { void check(); }, 30_000);
    return () => clearInterval(timer);
  }, [check]);

  if (!info.active) return null;

  return (
    <div role="alert" className="fixed top-0 inset-x-0 z-[100] bg-rose-950/95 border-b border-rose-700/70 text-rose-50 px-3 py-2 text-xs sm:text-sm shadow-lg">
      <div className="max-w-6xl mx-auto flex items-start gap-2">
        <Database className="w-4 h-4 mt-0.5 shrink-0 text-rose-300" />
        <div className="flex-1 leading-relaxed">
          <p className="font-bold">قاعدة البيانات غير متاحة — وضع الصيانة الآمن</p>
          <p className="text-rose-200/90">
            لا يُحفظ أي تغيير ولا يُرسل أي رد أو نشر الآن. يحاول الخادم الاتصال تلقائياً
            {info.attempts ? ` (محاولة ${info.attempts})` : ''}.
            {info.reason ? ` السبب: ${info.reason}` : ''}
          </p>
          {info.message && <p className="text-rose-200/70 mt-0.5">{info.message}</p>}
        </div>
        <button
          type="button"
          onClick={() => { void check(); }}
          disabled={checking}
          className="shrink-0 flex items-center gap-1 rounded-lg border border-rose-600/60 px-2 py-1 text-[11px] font-bold hover:bg-rose-900/60 disabled:opacity-60"
        >
          <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
          إعادة الفحص
        </button>
      </div>
    </div>
  );
};
