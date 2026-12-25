/**
 * الغرابي AI — تنبيه مالك **مركز الاستعادة المستقل** عبر قناة خارجية.
 *
 * لماذا: المركز خدمة منفصلة عن التطبيق الرئيسي، وكان فشل تفويض Drive فيها
 * **صامتاً تماماً** — لا سجل أعطال ولا إشعار، فيكتشفه المالك فقط إن فتح المركز
 * بنفسه. هذا الملف يمنح المركز قناة تنبيه واحدة رخيصة ومستقلة (Telegram Bot API)
 * بلا أي اعتماد على كود التطبيق الرئيسي ولا على جلسته.
 *
 * الضمانات:
 *  - لا سرّ يُسجَّل ولا يُعاد: رمز البوت يُقرأ من البيئة ويُستخدم في الرابط فقط،
 *    ورسالة الخطأ تُنقّى من أي أثر للرمز.
 *  - بلا قناة مضبوطة: يُعلن `configured:false` صراحةً ولا يدّعي تسليماً.
 *  - منع إغراق: تنبيه واحد لكل مفتاح داخل نافذة 6 ساعات (حالة في الذاكرة فقط،
 *    مقصودة: خدمة بعملية واحدة، وبلا كتابة في قاعدة الحالة).
 *  - مهلة صريحة: لا يبقى الطلب معلّقاً إن تعثّرت الشبكة.
 */

import { settleWithTimeout } from './drive-timeouts.mjs';

export const CENTER_ALERT_DEDUP_MS = 6 * 60 * 60 * 1000;
export const CENTER_ALERT_TIMEOUT_MS = 8000;
export const TELEGRAM_BOT_TOKEN_ENV = 'TELEGRAM_BOT_TOKEN';
export const OWNER_CHAT_ID_ENV = 'OWNER_TELEGRAM_CHAT_ID';

/** حالة قناة التنبيه (بلا أي قيمة سرّية). */
export function alertChannelStatus(env = process.env) {
  const token = String(env?.[TELEGRAM_BOT_TOKEN_ENV] ?? '').trim();
  const chatId = String(env?.[OWNER_CHAT_ID_ENV] ?? '').trim();
  if (token && chatId) return { channel: 'telegram', configured: true, reason: null };
  const missing = [token ? null : TELEGRAM_BOT_TOKEN_ENV, chatId ? null : OWNER_CHAT_ID_ENV].filter(Boolean);
  return {
    channel: 'none',
    configured: false,
    reason: `قناة التنبيه غير مضبوطة في بيئة المركز (${missing.join(' + ')}). أضفها من لوحة Render لخدمة المركز كي يصل التنبيه بلا فتح المركز.`,
  };
}

/** يمنع ظهور رمز البوت في أي رسالة خطأ تُسجَّل أو تُعاد. */
function redact(text, token) {
  const s = String(text ?? '').slice(0, 300);
  return token ? s.split(token).join('[redacted]') : s;
}

/**
 * مُنبّه بسيط بحالة داخل الذاكرة. `notify` لا يرمي أبداً ويعيد نتيجة صادقة
 * (`delivered`/`deduped`/`error`) فلا يُعلن تسليم لم يحدث.
 *
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: Function, now?: () => number }} [options]
 * @returns {{ notify: (message: { key?: string, text: string }) => Promise<{ delivered: boolean, channel: string | null, error?: string, deduped?: boolean }>, status: () => Record<string, any> }}
 */
export function createOwnerAlerter({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const sent = new Map();
  let last = null;
  return {
    status() {
      const channel = alertChannelStatus(env);
      return { ...channel, lastAttemptAt: last?.at ?? null, lastDelivered: last?.delivered ?? null, lastError: last?.error ?? null };
    },
    async notify({ key = 'generic', text } = {}) {
      const channel = alertChannelStatus(env);
      if (!channel.configured) {
        last = { at: new Date(now()).toISOString(), delivered: false, error: 'alert_channel_not_configured' };
        return { delivered: false, channel: channel.channel, error: 'alert_channel_not_configured', deduped: false };
      }
      const lastAt = sent.get(key) ?? 0;
      if (lastAt && now() - lastAt < CENTER_ALERT_DEDUP_MS) {
        return { delivered: false, channel: channel.channel, error: null, deduped: true };
      }
      const token = String(env[TELEGRAM_BOT_TOKEN_ENV]).trim();
      const chatId = String(env[OWNER_CHAT_ID_ENV]).trim();
      try {
        const res = await settleWithTimeout(
          fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: String(text ?? '').slice(0, 3800), disable_web_page_preview: true }),
          }),
          CENTER_ALERT_TIMEOUT_MS,
        );
        const ok = Boolean(res && res.ok);
        const detail = ok ? null : `telegram_http_${res?.status ?? 'unknown'}`;
        if (ok) sent.set(key, now());
        last = { at: new Date(now()).toISOString(), delivered: ok, error: detail };
        return { delivered: ok, channel: channel.channel, error: detail, deduped: false };
      } catch (err) {
        const error = redact(err?.code || err?.name || err?.message || 'telegram_failed', token);
        last = { at: new Date(now()).toISOString(), delivered: false, error };
        return { delivered: false, channel: channel.channel, error, deduped: false };
      }
    },
  };
}
