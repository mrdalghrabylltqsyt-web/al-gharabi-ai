import React, { useEffect, useRef, useState } from 'react';

type RecognitionResult = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: RecognitionResult) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type RecognitionConstructor = new () => Recognition;

type Props = { onTranscript: (text: string) => void; disabled?: boolean };

/** Optional dictation only. Never submits a command or performs an external action. */
export const VoiceCommandInput: React.FC<Props> = ({ onTranscript, disabled = false }) => {
  const recognition = useRef<Recognition | null>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const browser = window as typeof window & {
      SpeechRecognition?: RecognitionConstructor;
      webkitSpeechRecognition?: RecognitionConstructor;
    };
    setSupported(Boolean(browser.SpeechRecognition || browser.webkitSpeechRecognition));
    return () => {
      if (recognition.current) {
        recognition.current.onend = null;
        recognition.current.onresult = null;
        recognition.current.onerror = null;
        recognition.current.abort();
        recognition.current = null;
      }
    };
  }, []);

  const start = () => {
    const browser = window as typeof window & {
      SpeechRecognition?: RecognitionConstructor;
      webkitSpeechRecognition?: RecognitionConstructor;
    };
    const Constructor = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    if (!Constructor || disabled) return;
    setError('');
    setDraft('');
    try {
      const instance = new Constructor();
      instance.lang = 'ar-IQ';
      instance.continuous = false;
      instance.interimResults = false;
      instance.onresult = (event) => {
        const text = Array.from(event.results).map((result) => result[0]?.transcript || '').join(' ').trim();
        setDraft(text);
      };
      instance.onerror = (event) => {
        setError(event.error === 'not-allowed' ? 'اسمح للمتصفح باستخدام الميكروفون.' : `تعذر التعرف على الكلام: ${event.error}`);
        setListening(false);
      };
      instance.onend = () => { setListening(false); recognition.current = null; };
      recognition.current = instance;
      instance.start();
      setListening(true);
    } catch {
      setError('تعذر بدء التسجيل في هذا المتصفح.');
      setListening(false);
      recognition.current = null;
    }
  };

  const stop = () => { recognition.current?.stop(); setListening(false); };
  const cancel = () => {
    recognition.current?.abort();
    recognition.current = null;
    setListening(false);
    setDraft('');
  };

  if (supported === null) return null;
  if (!supported) return <p className="text-xs text-amber-400" role="status">الإملاء الصوتي غير متاح في هذا المتصفح. يمكنك كتابة الأمر بشكل طبيعي.</p>;

  return (
    <div className="space-y-2" dir="rtl">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={listening ? stop : start} disabled={disabled}
          aria-pressed={listening} className="px-3 py-2 rounded-xl bg-slate-700 text-white text-xs disabled:opacity-50">
          {listening ? '⏹ إيقاف الاستماع' : '🎙️ إملاء باللهجة العراقية'}
        </button>
        {(listening || draft) && <button type="button" onClick={cancel} className="px-3 py-2 rounded-xl border border-slate-600 text-white text-xs">إلغاء</button>}
      </div>
      {listening && <p role="status" className="text-xs text-emerald-400">أسمعك هسه... اضغط إيقاف إذا خلصت.</p>}
      {error && <p role="alert" className="text-xs text-amber-400">{error}</p>}
      {draft && <div className="space-y-2">
        <label htmlFor="voice-command-draft" className="block text-xs text-slate-300">راجع النص وعدّله قبل إضافته للأمر:</label>
        <textarea id="voice-command-draft" dir="auto" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)}
          className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm" />
        <button type="button" disabled={disabled || !draft.trim()} onClick={() => { onTranscript(draft.trim()); setDraft(''); }}
          className="px-3 py-2 rounded-xl bg-emerald-700 text-white text-xs disabled:opacity-50">إضافة النص للمربع (بدون إرسال)</button>
      </div>}
      <p className="text-[11px] text-slate-400">قد يعالج المتصفح الصوت عبر خدمة خارجية. لا تذكر كلمات المرور أو بيانات العملاء الحساسة. لا يُرسل أي أمر حتى تضغط زر التنفيذ بنفسك.</p>
    </div>
  );
};
