/**
 * تشخيص أخطاء التخزين والنسخ — مصدر واحد لسطر سجل كامل (بلا أسرار).
 *
 * السبب: كانت رسائل فشل الحفظ تُختصر إلى الرمز وحده (`53000`)، فلا يُعرف هل
 * السبب حدّ تخزين Neon أو نفاد CU-hours أو ضغط ذاكرة أو انقطاع شبكة. هنا نحتفظ
 * بكل ما يرسله السائق: code/message/detail/hint/severity/routine، ونضيف حجم
 * القيمة واسم المفتاح ومدة الاستعلام، مع تنقية أي رابط اتصال أو سرّ.
 */

export type StorageRoutine =
  | "state_write"
  | "state_read"
  | "idempotency"
  | "storage_init"
  | "backup"
  | "diagnostics";

export interface PgErrorFields {
  severity: string | null;
  code: string | null;
  detail: string | null;
  hint: string | null;
  routine: string | null;
  schema: string | null;
  table: string | null;
  column: string | null;
  constraint: string | null;
  position: string | null;
  where: string | null;
  file: string | null;
  line: string | null;
}

export interface StorageErrorDiagnostics {
  code: string;
  message: string;
  detail: string | null;
  hint: string;
  severity: "warning" | "critical";
  routine: StorageRoutine;
  retryable: boolean;
  pg: PgErrorFields | null;
}

export interface StorageErrorContext {
  routine?: StorageRoutine;
  key?: string;
  bytes?: number;
  durationMs?: number;
  operation?: string;
}

const MAX_TEXT = 700;

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/postgres(?:ql)?:\/\/[^\s"']+/gi, "[redacted-connection-string]"],
  [/\bpassword\s*=\s*[^\s"']+/gi, "password=[redacted]"],
  [/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|bearer)\b\s*[:=]\s*[^\s,;"']+/gi, "$1=[redacted]"],
  [/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted-jwt]"],
];

export function sanitizeDiagnosticText(value: unknown, max = MAX_TEXT): string | null {
  if (value == null) return null;
  let text = String(value);
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement);
  text = text.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function pick(error: any, field: string): string | null {
  const candidates = [error, error?.cause, error?.originalError, error?.error];
  for (const candidate of candidates) {
    if (candidate && candidate[field] != null) return sanitizeDiagnosticText(candidate[field], 240);
  }
  return null;
}

function collectCodes(error: any): string[] {
  const out: string[] = [];
  const seen = new Set<any>();
  const walk = (value: any): void => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    for (const key of ["code", "errno", "name"]) {
      if (value[key] != null) out.push(String(value[key]).trim());
    }
    if (value.cause) walk(value.cause);
    if (value.originalError) walk(value.originalError);
    if (value.error) walk(value.error);
  };
  walk(error);
  return out.filter(Boolean);
}

function pgFields(error: any): PgErrorFields | null {
  const hasPgField = ["severity", "detail", "hint", "routine", "schema", "table", "column", "constraint", "where", "position", "file", "line"]
    .some((field) => pick(error, field) != null);
  if (!hasPgField) return null;
  return {
    severity: pick(error, "severity"),
    code: pick(error, "code"),
    detail: pick(error, "detail"),
    hint: pick(error, "hint"),
    routine: pick(error, "routine"),
    schema: pick(error, "schema"),
    table: pick(error, "table"),
    column: pick(error, "column"),
    constraint: pick(error, "constraint"),
    position: pick(error, "position"),
    where: pick(error, "where"),
    file: pick(error, "file"),
    line: pick(error, "line"),
  };
}

function hasCode(codes: string[], ...wanted: string[]): boolean {
  return codes.some((code) => wanted.includes(code.toUpperCase()));
}

/**
 * تصنيف خطأ التخزين إلى تشخيص قابل للتنفيذ. الرمز وحده لا يكفي: 53000 يحمل
 * معنى «موارد غير كافية» ويشمل تخزيناً ممتلئاً أو حوسبة منتهية أو ذاكرة مضغوطة.
 */
export function describeStorageError(error: any, context: StorageErrorContext = {}): StorageErrorDiagnostics {
  const routine = context.routine || "state_write";
  const codes = collectCodes(error);
  const upper = codes.map((code) => code.toUpperCase());
  const message = sanitizeDiagnosticText(error?.message || error?.detail || error, 500) || "storage_error";
  const pg = pgFields(error);
  const pgDetail = pg?.detail || pick(error, "detail");
  const pgHint = pg?.hint || pick(error, "hint");
  const code = pick(error, "code") || upper[0] || "storage_error";

  const base = { code, message, detail: pgDetail, hint: "", severity: "critical" as const, routine, retryable: false, pg };

  if (hasCode(upper, "53100") || /disk full|no space left/i.test(message)) {
    return { ...base, hint: "قاعدة Neon أبلغت أن مساحة التخزين ممتلئة. راجع حدّ 1 GB/مشروع (20 GB للحساب) في وثائق Neon، ونفّذ استعلامات القياس في docs/diagnostics/neon-measurement.sql. لا تكتب بيانات جديدة حتى تُفرّغ مساحة." };
  }
  if (hasCode(upper, "53000")) {
    return {
      ...base,
      hint: "insufficient_resources من Neon: الموارد غير كافية. الأسباب المحتملة بالترتيب: (1) تجاوز حدّ التخزين 1 GB/مشروع — يمنع الإدراج/التحديث/الحذف، (2) نفاد 100 CU-hours/شهر فتوقف الحوسبة، (3) ضغط ذاكرة بسبب JSONB كبير. نفّذ docs/diagnostics/neon-measurement.sql في Neon SQL Editor، وقارن pg_database_size وpg_column_size وحجم أكبر مفتاح قبل أي إصلاح.",
    };
  }
  if (hasCode(upper, "53200") || /out of memory/i.test(message)) {
    return { ...base, hint: "ذاكرة القاعدة مضغوطة. صغّر القيم المكتوبة (خصوصاً JSONB الكبير) أو ارفع حجم الحوسبة. نفّذ استعلامات القياس لتحديد أكبر مفتاح." };
  }
  if (hasCode(upper, "53300") || /too many connections/i.test(message)) {
    return { ...base, severity: "warning", retryable: true, hint: "ضغط اتصالات: استخدم نقطة اتصال Neon المجمّعة (pooled) وتأكد أن نسخة النشر القديمة أُغلقت. الإعادة التلقائية مسموحة." };
  }
  if (hasCode(upper, "57P03") || /cannot connect now|starting up/i.test(message)) {
    return { ...base, severity: "warning", retryable: true, hint: "القاعدة تستيقظ أو تتعافى. الإعادة التلقائية مسموحة؛ لا تغيّر إعداداً بسبب خطأ عابر." };
  }
  if (hasCode(upper, "28P01", "28000")) {
    return { ...base, retryable: false, hint: "بيانات اعتماد قاعدة البيانات مرفوضة. تحقق من DATABASE_URL/كلمة المرور في إعدادات الخدمة. لا تُعادة المحاولة بلا تصحيح." };
  }
  if (hasCode(upper, "3D000")) {
    return { ...base, retryable: false, hint: "اسم قاعدة البيانات غير موجود في DATABASE_URL. صحّح الرابط." };
  }
  if (hasCode(upper, "42P01")) {
    return { ...base, retryable: false, hint: "جدول مطلوب غير موجود (غالباً gharabi_state). تحقق من المخطط والترحيل." };
  }
  if (hasCode(upper, "25006") || /read-only/i.test(message)) {
    return { ...base, retryable: false, hint: "المعاملة للقراءة فقط (read-only). تحقق من حالة القاعدة/الفرع في Neon." };
  }
  if (hasCode(upper, "54000") || hasCode(upper, "22001")) {
    return { ...base, retryable: false, hint: "الاستعلام أو القيمة تجاوزت حدّاً. راجع حجم القيمة/طول النص." };
  }
  if (hasCode(upper, "57014") || /timeout|timed out/i.test(message)) {
    return { ...base, severity: "warning", retryable: true, hint: "الاستعلام تجاوز المهلة (45 ثانية). القاعدة بطيئة أو تحت ضغط؛ أعد المحاولة وراقب الحجم." };
  }
  if (hasCode(upper, "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE") || /network|connection terminated|server closed/i.test(message)) {
    return { ...base, severity: "warning", retryable: true, hint: "انقطاع شبكة عابر بين الخادم وNeon. الإعادة بتراجع مسموحة؛ إن تكرر فافحص حالة Neon." };
  }
  const lowerCode = code.toLowerCase();
  if (lowerCode === "database_dump_failed" || lowerCode === "database_unavailable") {
    return {
      ...base,
      severity: "critical",
      hint: "فشل إنشاء نسخة SQL من القاعدة. اقرأ detail/code الأصلي (قد يكون 53000 أو مهلة أو انقطاعاً). لا تُعلن النسخة ناجحة ولا تحذف النسخ السابقة؛ أصلح اتصال القاعدة ثم أعد المحاولة.",
    };
  }
  if (lowerCode === "secret_detected") {
    return { ...base, severity: "critical", retryable: false, hint: "فحص الأسرار أوقف النسخة قبل الرفع. أزل السرّ من الملف المذكور في detail ثم أعد المحاولة؛ لا تتجاوز الفحص." };
  }
  if (lowerCode === "drive_reauth_required" || lowerCode === "invalid_grant" || lowerCode === "unauthorized" || lowerCode === "no_refresh_token" || lowerCode === "refresh_token_undecryptable") {
    return { ...base, severity: "critical", retryable: false, hint: "رفض Google تفويض Drive. أعد الربط من «النسخ السحابي»؛ لا تتكرر المحاولة تلقائياً بلا رمز جديد." };
  }
  if (lowerCode === "quota_exceeded") {
    return { ...base, severity: "warning", retryable: true, hint: "مساحة Drive أو حصة API على وشك النفاد. لا تحذف نسخة قديمة قبل نجاح نسخة جديدة؛ راجع freeTierUsage." };
  }
  if (lowerCode === "source_incomplete" || lowerCode === "bundle_failed" || lowerCode === "no_structure") {
    return { ...base, severity: "critical", retryable: false, hint: "حزمة المصدر/بنية Drive غير مكتملة؛ رُفض إنشاء نسخة كاذبة. راجع sourceCollection وبنية Drive ثم أعد المحاولة." };
  }
  return { ...base, hint: pgHint || "خطأ تخزين غير مصنّف. سجّل الرمز والرسالة الكاملة قبل أي تغيير." };
}

/** سطر سجل JSON كامل — يُكتب في Render ويُقرأ عند التشخيص. */
export function formatStorageErrorLog(diagnostics: StorageErrorDiagnostics, context: StorageErrorContext = {}): string {
  const memory = process.memoryUsage();
  const line = {
    event: "storage_error",
    at: new Date().toISOString(),
    routine: context.routine || diagnostics.routine,
    operation: context.operation || null,
    key: context.key || null,
    // حجم القيمة المسلسلة التي حاولنا كتابتها (بايت) — يفصل ضغط التطبيق عن ضغط القاعدة.
    stateBytes: Number.isFinite(Number(context.bytes)) ? Number(context.bytes) : null,
    durationMs: Number.isFinite(Number(context.durationMs)) ? Number(context.durationMs) : null,
    // ذاكرة العملية نفسها: JSON.stringify لحالة ضخمة قد يقتل العملية أو يضغطها
    // قبل أن تصل القاعدة، فلا يجوز تفسير 53000 كعطل قاعدة بلا هذه الأرقام.
    rss: memory.rss,
    heapUsed: memory.heapUsed,
    heapTotal: memory.heapTotal,
    external: memory.external,
    code: diagnostics.code,
    severity: diagnostics.severity,
    message: diagnostics.message,
    detail: diagnostics.detail,
    hint: diagnostics.hint,
    retryable: diagnostics.retryable,
    pg: diagnostics.pg,
  };
  return JSON.stringify(line);
}

/** نسخة آمنة للرد على المالك (بلا stack ولا أسرار). */
export function publicStorageDiagnostics(diagnostics: StorageErrorDiagnostics) {
  return {
    code: diagnostics.code,
    severity: diagnostics.severity,
    routine: diagnostics.routine,
    message: diagnostics.message,
    detail: diagnostics.detail,
    hint: diagnostics.hint,
    retryable: diagnostics.retryable,
    pg: diagnostics.pg ? { code: diagnostics.pg.code, severity: diagnostics.pg.severity, detail: diagnostics.pg.detail, hint: diagnostics.pg.hint, table: diagnostics.pg.table, constraint: diagnostics.pg.constraint } : null,
  };
}

export function serializedByteLength(value: unknown): number {
  try { return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8"); } catch { return 0; }
}
