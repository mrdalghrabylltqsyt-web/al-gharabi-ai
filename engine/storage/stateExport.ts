/**
 * تصدير الحالة الطارئ: نسخة قراءة فقط من الحالة الموجودة في الذاكرة، مع تنقية
 * كل سرّ/توكن/كلمة مرور/جلسة. الغرض تشخيصي بحت قبل أي إصلاح؛ لا يُعاد أي
 * اعتماد قابل للاستخدام ولا معرّف جلسة صالح.
 *
 * التصدير الكبير يُبَثّ (stream) عبر gzip بدل بناء نص كامل في الذاكرة. قبل
 * البثّ يُقدَّر الحجم تقديراً محافظاً؛ إن تجاوز السقف يُرفض 413 مع إرشاد.
 */

import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

export const EXPORT_REDACTED = "[REDACTED]";

/** سقف الحجم غير المضغوط لتصدير الحالة. فوقه 413 بدل استهلاك ذاكرة غير محدود. */
export const STATE_EXPORT_MAX_BYTES = 32 * 1024 * 1024;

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

function redactedString(value: string): string {
  return isSensitiveValue(value) ? EXPORT_REDACTED : value;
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
  if (typeof value === "string") return redactedString(value);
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

const EXPORT_NOTE =
  "نسخة تشخيصية طارئة من الذاكرة. كل سرّ/توكن/كلمة مرور/معرّف جلسة مُستبدل بـ[REDACTED]. لا تُستخدم للاستعادة الحرفية.";

export function buildStateExportSnapshot(state: unknown, meta: StateExportMeta): Record<string, unknown> {
  return {
    generatedAt: meta.generatedAt,
    source: "in-memory",
    note: EXPORT_NOTE,
    persist: meta.persist,
    storage: meta.storage,
    counts: meta.counts,
    state: sanitizeStateForExport(state),
  };
}

function headerFor(meta: StateExportMeta): Record<string, unknown> {
  return {
    generatedAt: meta.generatedAt,
    source: "in-memory",
    note: EXPORT_NOTE,
    persist: meta.persist,
    storage: meta.storage,
    counts: meta.counts,
  };
}

function safeJsonString(value: string): string {
  return JSON.stringify(redactedString(value));
}

/**
 * تقدير محافظ لحجم JSON الناتج بلا بناء النص كاملاً. يُستخدم للسقف قبل البثّ.
 * الحقول الحساسة تُقدَّر بحجم [REDACTED] لا بحجم قيمتها.
 */
export function estimateJsonBytes(value: unknown, key = "", seen?: WeakSet<object>): number {
  if (value == null) return 4; // null
  if (key === "revokedSessions" && Array.isArray(value)) {
    let total = 2 + Math.max(0, value.length - 1);
    for (const entry of value) {
      total += Buffer.byteLength(JSON.stringify({ exp: (entry as any)?.exp ?? null, sid: EXPORT_REDACTED }), "utf8");
    }
    return total;
  }
  if (key && isSensitiveKey(key)) return Buffer.byteLength(JSON.stringify(EXPORT_REDACTED), "utf8");
  if (typeof value === "string") return Buffer.byteLength(safeJsonString(value), "utf8");
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value).length;
  if (Array.isArray(value)) {
    const guard = seen || new WeakSet<object>();
    if (guard.has(value)) return 4;
    guard.add(value);
    let total = 2 + Math.max(0, value.length - 1);
    for (const item of value) total += estimateJsonBytes(item, key, guard);
    guard.delete(value);
    return total;
  }
  if (typeof value === "object") {
    const guard = seen || new WeakSet<object>();
    if (guard.has(value)) return 4;
    guard.add(value);
    let total = 2;
    let first = true;
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      if (childValue === undefined) continue;
      if (!first) total += 1;
      first = false;
      total += Buffer.byteLength(JSON.stringify(childKey), "utf8") + 1;
      if (childKey === "providerTokens" || childKey === "providerToken") {
        total += Buffer.byteLength(JSON.stringify(EXPORT_REDACTED), "utf8");
      } else {
        total += estimateJsonBytes(childValue, childKey, guard);
      }
    }
    guard.delete(value);
    return total;
  }
  return 4;
}

export function estimateStateExportBytes(state: unknown, meta: StateExportMeta): number {
  return estimateJsonBytes({ ...headerFor(meta), state });
}

function* jsonChunks(value: unknown, key = "", seen?: WeakSet<object>): Generator<string> {
  if (value === undefined || value === null) {
    yield "null";
    return;
  }
  if (key === "revokedSessions" && Array.isArray(value)) {
    yield "[";
    for (let i = 0; i < value.length; i += 1) {
      if (i) yield ",";
      const entry: any = value[i];
      yield `{"exp":${JSON.stringify(entry?.exp ?? null)},"sid":${JSON.stringify(EXPORT_REDACTED)}}`;
    }
    yield "]";
    return;
  }
  if (key && isSensitiveKey(key)) {
    yield JSON.stringify(EXPORT_REDACTED);
    return;
  }
  if (typeof value === "string") {
    yield safeJsonString(value);
    return;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    yield String(value);
    return;
  }
  if (Array.isArray(value)) {
    const guard = seen || new WeakSet<object>();
    if (guard.has(value)) { yield "null"; return; }
    guard.add(value);
    yield "[";
    for (let i = 0; i < value.length; i += 1) {
      if (i) yield ",";
      yield* jsonChunks(value[i], key, guard);
    }
    yield "]";
    guard.delete(value);
    return;
  }
  if (typeof value === "object") {
    const guard = seen || new WeakSet<object>();
    if (guard.has(value)) { yield "null"; return; }
    guard.add(value);
    yield "{";
    let first = true;
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      if (childValue === undefined) continue;
      if (!first) yield ",";
      first = false;
      yield `${JSON.stringify(childKey)}:`;
      if (childKey === "providerTokens" || childKey === "providerToken") {
        yield JSON.stringify(EXPORT_REDACTED);
      } else {
        yield* jsonChunks(childValue, childKey, guard);
      }
    }
    yield "}";
    guard.delete(value);
    return;
  }
  yield "null";
}

function* bufferedChunks(source: Generator<string>, targetBytes = 64 * 1024): Generator<string> {
  let buffer = "";
  for (const chunk of source) {
    buffer += chunk;
    if (buffer.length >= targetBytes) {
      yield buffer;
      buffer = "";
    }
  }
  if (buffer) yield buffer;
}

/**
 * يبثّ JSON الحالة (منقّى) عبر gzip إلى كاتب HTTP. لا يبني النص كاملاً.
 * على المستدعي فحص `estimateStateExportBytes` أولاً وإرسال 413 عند التجاوز.
 */
export async function streamStateExport(
  destination: NodeJS.WritableStream,
  state: unknown,
  meta: StateExportMeta,
): Promise<void> {
  const source = Readable.from(bufferedChunks(jsonChunks({ ...headerFor(meta), state })), { objectMode: false });
  const gzip = zlib.createGzip({ level: 6 });
  await pipeline(source, gzip, destination);
}
