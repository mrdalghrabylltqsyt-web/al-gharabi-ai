import React, { useRef, useState } from 'react';
import { apiService } from '../../services/api';

const MAX_BYTES = 12 * 1024 * 1024;
const TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/x-msvideo']);

export interface HostedProductVideo {
  url: string;
  name: string;
  size: number;
  mimeType: string;
}

/** Reuses the existing server video host; never accesses device files without user selection. */
export function ProductVideoPicker({ value, onChange, disabled = false }: {
  value: HostedProductVideo | null;
  onChange: (value: HostedProductVideo | null) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lastFile, setLastFile] = useState<File | null>(null);
  const requestId = useRef(0);

  const upload = async (file: File) => {
    const id = ++requestId.current;
    onChange(null);
    setError('');
    setLastFile(file);
    if (!TYPES.has(file.type) || file.size < 12 || file.size > MAX_BYTES) {
      setError('اختر فيديو MP4/WebM/MOV/MKV/AVI بحجم لا يتجاوز 12 ميغابايت.');
      return;
    }
    setBusy(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('تعذرت قراءة الفيديو من الجهاز.'));
        reader.onload = () => {
          const result = String(reader.result || '');
          resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : '');
        };
        reader.readAsDataURL(file);
      });
      if (!base64) throw new Error('الفيديو فارغ أو غير صالح.');
      const hosted = await apiService.hostContentVideo({ videoBase64: base64, mimeType: file.type, filename: file.name });
      if (!hosted.url || !/^https:\/\//i.test(hosted.url)) throw new Error('لم يرجع الخادم رابط فيديو عاماً صالحاً.');
      if (requestId.current === id) onChange({ url: hosted.url, name: file.name, size: file.size, mimeType: file.type });
    } catch (e: any) {
      if (requestId.current === id) setError(e?.message || 'فشل رفع الفيديو.');
    } finally {
      if (requestId.current === id) setBusy(false);
    }
  };
  const clear = () => {
    ++requestId.current;
    setBusy(false); setError(''); setLastFile(null);
    onChange(null);
    if (input.current) input.current.value = '';
  };
  return <div dir="rtl" className="space-y-2 text-xs">
    <label className="block font-bold text-slate-200" htmlFor="product-launch-video">فيديو الجهاز الحقيقي من الهاتف أو الحاسبة (اختياري)</label>
    <input ref={input} id="product-launch-video" type="file" accept="video/mp4,video/webm,video/quicktime,video/x-matroska,video/x-msvideo" disabled={disabled || busy} onChange={e => { const f = e.currentTarget.files?.[0]; if (f) void upload(f); }} className="block w-full text-slate-200 file:rounded-lg file:bg-emerald-700 file:px-3 file:py-2 file:text-white" />
    {busy && <p role="status" className="text-sky-300">جارٍ رفع الفيديو إلى الاستضافة الموجودة في المشروع…</p>}
    {value && <p role="status" className="text-emerald-300">تم تجهيز فيديو: {value.name} ({Math.ceil(value.size / 1024)} كيلوبايت). جاهز لإرفاقه بالمسودة، وليس منشوراً بعد.</p>}
    {error && <div role="alert" className="text-rose-300">{error} {lastFile && <button type="button" disabled={busy} onClick={() => void upload(lastFile)} className="underline">إعادة المحاولة</button>}</div>}
    {(value || lastFile) && <button type="button" disabled={disabled} onClick={clear} className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200">إزالة الفيديو</button>}
    <p className="text-slate-400">الرفع لا ينشر إعلاناً. تُراجع المسودات ويعتمدها المالك أولاً. المنصات غير المصرح لها أو غير المتوافقة تبقى مستبعدة.</p>
  </div>;
}
