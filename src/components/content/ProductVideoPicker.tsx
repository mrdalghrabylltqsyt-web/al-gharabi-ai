import React, { useRef, useState } from 'react';
import { apiService } from '../../services/api';

/** نفس حدود مخزن المحتوى على الخادم — تحقّق مبكر في الواجهة، والخادم يبقى الحَكَم. */
const MAX_VIDEO_BYTES = 12 * 1024 * 1024;
const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska', 'video/x-msvideo',
]);
const ALLOWED_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv', 'avi']);

export interface HostedProductVideo {
  /** رابط الخادم الموقّع — يُمرَّر للإطلاق ويُتحقق منه على الخادم مرة أخرى. */
  url: string;
  name: string;
  size: number;
  mimeType: string;
}

type UploadState = 'idle' | 'uploading' | 'uploaded' | 'failed';

const fileExtension = (name: string): string => String(name || '').toLowerCase().split('.').pop() || '';
const fmtSize = (bytes: number): string => (bytes >= 1048576
  ? `${(bytes / 1048576).toFixed(1)} ميغابايت`
  : `${Math.max(1, Math.ceil(bytes / 1024))} كيلوبايت`);

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذرت قراءة الفيديو من الجهاز.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.slice(result.indexOf(',') + 1) : '');
    };
    reader.readAsDataURL(file);
  });
}

/**
 * اختيار فيديو المنتج من هاتف المالك أو حاسوبه — يستخدم مسار الاستضافة الموجود
 * (`apiService.hostContentVideo`) بلا أي رفع مكرر ولا مصنع فيديو.
 *
 * الرفع لا ينشر شيئاً: يُجهّز مرجع مادة متحقَّقاً منه فقط. الحالة معلنة للمالك
 * (جارٍ الرفع / تم / فشل مع إعادة المحاولة / إزالة)، والمنصات غير المتوافقة تبقى
 * خارج الخطة بسببها في الخادم.
 */
export function ProductVideoPicker({
  value,
  onChange,
  disabled = false,
  onUploadingChange,
}: {
  value: HostedProductVideo | null;
  onChange: (value: HostedProductVideo | null) => void;
  disabled?: boolean;
  onUploadingChange?: (uploading: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const [state, setState] = useState<UploadState>(value ? 'uploaded' : 'idle');
  const [error, setError] = useState('');
  const [lastFile, setLastFile] = useState<File | null>(null);

  const upload = async (file: File) => {
    const id = ++requestId.current;
    setLastFile(file);
    setError('');
    onChange(null);
    const type = String(file.type || '').toLowerCase();
    const ext = fileExtension(file.name);
    if (!ALLOWED_VIDEO_TYPES.has(type) && !ALLOWED_EXTENSIONS.has(ext)) {
      setState('failed');
      setError(`نوع الملف غير مدعوم (${type || ext || 'غير معروف'}). اختر MP4 أو WebM أو MOV أو MKV أو AVI.`);
      return;
    }
    if (file.size <= 12) {
      setState('failed');
      setError('الملف فارغ أو أصغر من أن يكون فيديو صالحاً.');
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setState('failed');
      setError(`حجم الفيديو أكبر من الحد (12 ميغابايت). اختر ملفاً أصغر.`);
      return;
    }
    setState('uploading');
    onUploadingChange?.(true);
    try {
      const base64 = await fileToBase64(file);
      if (!base64) throw new Error('الفيديو فارغ أو غير صالح.');
      const hosted = await apiService.hostContentVideo({
        videoBase64: base64,
        mimeType: type || 'video/mp4',
        filename: file.name,
      });
      if (!hosted?.url || !/^https?:\/\//i.test(hosted.url)) throw new Error('لم يرجع الخادم رابط فيديو صالحاً.');
      if (requestId.current !== id) return;
      setState('uploaded');
      onChange({ url: hosted.url, name: file.name, size: file.size, mimeType: type || 'video/mp4' });
    } catch (e: any) {
      if (requestId.current !== id) return;
      setState('failed');
      setError(e?.message || 'فشل رفع الفيديو. أعد المحاولة أو أكمل بلا فيديو.');
    } finally {
      if (requestId.current === id) onUploadingChange?.(false);
    }
  };

  const clear = () => {
    ++requestId.current;
    setState('idle');
    setError('');
    setLastFile(null);
    onChange(null);
    onUploadingChange?.(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const busy = state === 'uploading';
  return (
    <section dir="rtl" className="space-y-2 text-xs" aria-label="اختيار فيديو المنتج">
      <div className="flex items-center justify-between gap-2">
        <label className="font-bold text-slate-100" htmlFor="product-launch-video">
          اختر فيديو المنتج من الهاتف أو الحاسوب (اختياري)
        </label>
        <span className="text-[10px] text-slate-400">رفع مرة واحدة — لا مصنع فيديو</span>
      </div>
      <input
        ref={inputRef}
        id="product-launch-video"
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/x-matroska,video/x-msvideo,.mp4,.m4v,.mov,.webm,.mkv,.avi"
        disabled={disabled || busy}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) void upload(file);
        }}
        className="block w-full text-slate-200 file:me-3 file:rounded-lg file:border-0 file:bg-emerald-700 file:px-3 file:py-2 file:text-white file:cursor-pointer disabled:opacity-50"
      />
      {state === 'uploading' && (
        <p role="status" className="text-sky-300">جارٍ رفع الفيديو إلى استضافة المشروع الموجودة… لا نشر قبل اعتمادك.</p>
      )}
      {state === 'uploaded' && value && (
        <p role="status" className="text-emerald-300">
          تم رفع الفيديو: {value.name} ({fmtSize(value.size)}). أُرفق بالمنصات التي تقبل الفيديو، ولم يُنشر شيء بعد.
        </p>
      )}
      {state === 'failed' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-rose-300">
          <span>{error}</span>
          {lastFile && (
            <button type="button" disabled={busy} onClick={() => void upload(lastFile)} className="underline disabled:opacity-40">
              إعادة المحاولة
            </button>
          )}
        </div>
      )}
      {(value || lastFile) && (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={clear}
          className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200 disabled:opacity-40"
        >
          إزالة الفيديو
        </button>
      )}
      <p className="text-[10px] text-slate-400">
        يُرفع الفيديو مرة واحدة إلى استضافة المشروع. المنصات التي لا تقبل الفيديو أو لا تملك صلاحية النشر تبقى مستبعدة بأسبابها المعلنة.
      </p>
    </section>
  );
}
