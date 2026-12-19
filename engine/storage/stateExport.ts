/**
 * تصدير الحالة الطارئ: نسخة قراءة فقط من الحالة الموجودة في الذاكرة، مع تنقية
 * كل سرّ/توكن/كلمة مرور/جلسة. الغرض تشخيصي بحت قبل أي إصلاح؛ لا يُعاد أي
 * اعتماد قابل للاستخدام ولا معرّف جلسة صالح.
 */

export const EXPORT_REDACTED = "[REDACTED]";

const SENSITIVE_KEY_RE =
  /(token|secret|password|passwd|pwd|hash|salt|api[_-]?key|authorization|cookie|session[_-]?id|private[_-]?key|credential|bearer|encryption[_-]?key|master[_-]?key|otp|jwt)/i;

const SENSITIVE_VALUE_PATTERNS: RegExp[] = [
  /postgres(?:ql)?:\/\/[^\s"']+/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
];

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key);
}

function isSensitiveValue(value: string): boolean {
  return SENSITIVE_VALUE_PATTERNS.some((pattern) => pattern.test(value));
}

/**
 * تنقية عميقة غير مُدمِّرة. تُبقي البنية والأرقام والحقول التقنية (الحجم/الحالة/
 * العدّادات) وتستبدل الحقول الحساسة بنص ثابت، فلا يضيع سياق التشخيص.
 */
export function sanitizeStateForExport(value: unknown, key = ""): unknown {
  if (value == null) return value;
  // الجلسات: نحفظ الانتهاء فقط، ونحجب معرّف الجلسة نفسه.
  if (key === "revokedSessions" && Array.isArray(value)) {
    return value.map((entry: any) => ({ exp: entry?.exp ?? null, sid: EXPORT_REDACTED }));
  }
  if (key && isSensitiveKey(key)) return EXPORT_REDACTED;
  if (typeof value === "string") return isSensitiveValue(value) ? EXPORT_REDACTED : value;
  if (Array.isArray(value)) return value.map((item) => sanitizeStateForExport(item, key));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      if (childKey === "providerTokens" || childKey === "providerToken") {
        out[childKey] = EXPORT_REDACTED;
        continue;
      }
      out[childKey] = sanitizeStateForExport(childValue, childKey);
    }
    return out;
  }
  return value;
}

export interface StateExportMeta {
  generatedAt: string;
  persist: Record<string, unknown>;
  storage: Record<string, unknown>;
  counts: Record<string, unknown>;
}

export function buildStateExportSnapshot(state: unknown, meta: StateExportMeta): Record<string, unknown> {
  return {
    generatedAt: meta.generatedAt,
    source: "in-memory",
    note: "نسخة تشخيصية طارئة من الذاكرة. كل سرّ/توكن/كلمة مرور/معرّف جلسة مُستبدل بـ[REDACTED]. لا تُستخدم للاستعادة الحرفية.",
    persist: meta.persist,
    storage: meta.storage,
    counts: meta.counts,
    state: sanitizeStateForExport(state),
  };
}
