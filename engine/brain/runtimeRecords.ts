/**
 * تُحوّل سجلات مساحة العمل الخام إلى مدخلات العقل المركزي (Runtime*).
 *
 * لماذا ملف مستقل: الربط كان مكتوباً داخل الخادم، فانكسر بلا اختبار —
 * سجل Facebook/Instagram يحفظ معرّف المنشور في `providerPostId` لا في
 * `externalVideoId`، فكان العقل يقرأ المعرّف null ثم يعلن النشر الفاشل «غير
 * مُتحقَّق» رغم أن المنصة أكّدت النشر (تعلّم من نتيجة معاكسة للحقيقة).
 * الآن التحويل منطق صافٍ يُختبر ببيانات اصطناعية معزولة.
 *
 * قواعد: لا اختراع معرّف، ولا تُحسب رسالة صادرة عن حساب المعرض تعلّماً جماهيرياً.
 */
import type { PlatformId } from '../social/adapter';
import { isSupportedPlatform } from '../social/registry';
import type { RuntimeComment, RuntimePublish, RuntimeReply } from './runtime';

/** معرّف المنشور الحقيقي أياً كان اسم الحقل الذي كتبه الموصل. */
export function providerPostIdOf(row: any): string | null {
  const id = row?.externalVideoId ?? row?.providerPostId ?? row?.receipt?.videoId ?? row?.receipt?.postId ?? null;
  const value = id == null ? '' : String(id).trim();
  return value || null;
}

export function publishRowsToRuntime(rows: readonly any[], limit = 1000): RuntimePublish[] {
  return (rows || [])
    .filter((r) => r && isSupportedPlatform(String(r.platform)))
    .slice(0, limit)
    .map((r) => ({
      platform: String(r.platform) as PlatformId,
      externalId: providerPostIdOf(r),
      state: r.state ?? r.reconciled ?? null,
      verified: r.verified === true || r.deliveryVerified === true,
      error: r.error ?? null,
      createdAt: r.at ?? r.createdAt ?? null,
    }));
}

export function commentRowsToRuntime(rows: readonly any[], limit = 1000): RuntimeComment[] {
  return (rows || [])
    .filter((c) => c && isSupportedPlatform(String(c.platform)) && typeof c.text === 'string' && c.text.trim())
    .slice(0, limit)
    .map((c) => ({
      platform: String(c.platform) as PlatformId,
      externalId: String(c.externalId || c.id || ''),
      text: String(c.text),
      authorName: c.authorName ?? null,
      at: c.createdAt ?? null,
      selfAuthored: c.selfAuthored === true,
      ownedByMe: c.ownedByMe === true,
    }));
}

export function replyRowsToRuntime(rows: readonly any[], limit = 1000): RuntimeReply[] {
  return (rows || [])
    .filter((r) => r && isSupportedPlatform(String(r.platform)))
    .slice(0, limit)
    .map((r) => ({
      platform: String(r.platform) as PlatformId,
      externalId: String(r.externalId || r.id || ''),
      delivered: r.delivered === true,
      providerReplyId: r.providerReplyId ?? r.externalReplyId ?? null,
      reviewStatus: r.reviewStatus ?? null,
      deliveryError: r.deliveryError ?? null,
      repliedAt: r.repliedAt ?? null,
      parentExternalId: r.replyTarget?.commentId ?? null,
    }));
}
