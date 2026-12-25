import React, { useEffect, useState } from 'react';

type Props = { text: string; disabled?: boolean };

/** Browser-only, opt-in speech output. Never starts automatically. */
export const VoiceResponsePlayer: React.FC<Props> = ({ text, disabled = false }) => {
  const [available, setAvailable] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setAvailable(typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (available) window.speechSynthesis.cancel();
    setSpeaking(false);
    setError('');
  }, [text, available]);

  const stop = () => {
    window.speechSynthesis.cancel();
    setSpeaking(false);
  };

  const play = () => {
    if (!available || disabled || !text.trim()) return;
    stop();
    setError('');
    try {
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 4000));
      utterance.lang = 'ar-IQ';
      utterance.rate = 0.92;
      const voices = window.speechSynthesis.getVoices();
      const arabic = voices.find((voice) => voice.lang.toLowerCase() === 'ar-iq') || voices.find((voice) => voice.lang.toLowerCase().startsWith('ar'));
      if (arabic) utterance.voice = arabic;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => { setSpeaking(false); setError('تعذر تشغيل الصوت على هذا الجهاز.'); };
      window.speechSynthesis.speak(utterance);
      setSpeaking(true);
    } catch {
      setSpeaking(false);
      setError('تعذر تشغيل الصوت على هذا المتصفح.');
    }
  };

  if (!text.trim()) return null;
  return (
    <div className="space-y-2" dir="rtl">
      {available ? (
        <button type="button" disabled={disabled} onClick={speaking ? stop : play}
          className="rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-xs text-white disabled:opacity-50"
          aria-pressed={speaking}>
          {speaking ? 'إيقاف قراءة الرد' : 'استمع إلى الرد'}
        </button>
      ) : <p role="status" className="text-xs text-amber-400">القراءة الصوتية غير مدعومة هنا؛ الرد مكتوب أعلاه.</p>}
      {error && <p role="alert" className="text-xs text-amber-400">{error}</p>}
      <p className="text-[11px] text-slate-400">نبرة الصوت واللهجة تتبع الأصوات المتاحة في جهازك؛ لا نضمن صوتاً عراقياً. القراءة اختيارية ولا تنفذ أي أمر.</p>
    </div>
  );
};
