/**
 * الإقلاع الآمن عند تعذّر قاعدة البيانات — منطق صافٍ قابل للاختبار.
 *
 * السبب: كان فشل قراءة الحالة من Postgres وقت الإقلاع يُسقط العملية
 * (`process.exit(1)`)، فيدخل Render حلقة إعادة تشغيل بلا نهاية ولا تبقى أي واجهة
 * تشرح السبب للمالك. هنا: تشخيص كامل منقّى، قرار «صيانة» لا يكتب شيئاً، إعادة
 * محاولة بتراجع أسّي، ثم انتقال للتشغيل الكامل فقط بعد نجاح قراءة الحالة
 * وسلامتها. لا يُطبع رابط اتصال ولا سرّ في أي مسار.
 */

import {
  describeStorageError,
  sanitizeDiagnosticText,
  type StorageRoutine,
} from "./errorDiagnostics";

export interface DatabaseTarget {
  /** اسم المضيف فقط — ليس سرّاً، ولا يُذكر المستخدم ولا كلمة المرور. */
  host: string;
  port: string | null;
  database: string | null;
  /** نقطة اتصال مجمّعة (Neon pooler) — تقلّل 53000/53300 أثناء تعايش نسختين. */
  pooled: boolean;
}

export interface BootFailureReport {
  /** وقت بدء المحاولة التي فشلت (ISO). */
  attemptAt: string;
  /** مدة المحاولة الكاملة بالمللي ثانية. */
  durationMs: number;
  /** عدد محاولات الاتصال داخل هذه المحاولة (تراجع أسّي داخلي). */
  connectAttempts: number;
  code: string;
  message: string;
  detail: string | null;
  hint: string;
  severity: "warning" | "critical";
  routine: StorageRoutine;
  retryable: boolean;
  target: DatabaseTarget | null;
}

/**
 * يستخرج اسم المضيف/القاعدة من رابط Postgres بلا أي اعتماد على كشف الرابط.
 * لا يُعاد المستخدم ولا كلمة المرور ولا أي معامل استعلام.
 */
export function describeDatabaseTarget(connectionString: string | null | undefined): DatabaseTarget | null {
  const raw = String(connectionString || "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw.replace(/^postgres(ql)?:/i, "postgres:"));
    const host = url.hostname;
    if (!host) return null;
    const database = decodeURIComponent(url.pathname.replace(/^\//, "")).trim();
    return {
      host,
      port: url.port || null,
      database: database ? database.slice(0, 80) : null,
      pooled: /-pooler|pgbouncer/i.test(host),
    };
  } catch {
    return null;
  }
}

export interface BootFailureInput {
  error: unknown;
  routine: StorageRoutine;
  connectionString?: string | null;
  connectAttempts?: number;
  attemptAt?: string;
  durationMs?: number;
}

/** تقرير فشل إقلاع كامل ومنقّى — مصدر واحد للسجل ولوحة الصيانة. */
export function bootFailureReport(input: BootFailureInput): BootFailureReport {
  const diagnostics = describeStorageError(input.error, { routine: input.routine });
  return {
    attemptAt: input.attemptAt || new Date().toISOString(),
    durationMs: Math.max(0, Number(input.durationMs) || 0),
    connectAttempts: Math.max(0, Number(input.connectAttempts) || 0),
    code: sanitizeDiagnosticText(diagnostics.code, 80) || "storage_error",
    message: sanitizeDiagnosticText(diagnostics.message, 500) || "storage_error",
    detail: sanitizeDiagnosticText(diagnostics.detail, 500),
    hint: sanitizeDiagnosticText(diagnostics.hint, 700) || "خطأ تخزين غير مصنّف.",
    severity: diagnostics.severity,
    routine: diagnostics.routine,
    retryable: diagnostics.retryable,
    target: describeDatabaseTarget(input.connectionString),
  };
}

export interface SnapshotValidationOptions {
  /**
   * في مسار الاستعادة فقط: غياب مفتاح الحالة يعني قاعدة مختلفة/أُفرغت، فلا
   * نُقلع بحالة فارغة فوق تاريخ المشروع. أول إقلاع مشروع (بلا حالة) يبقى مسموحاً.
   */
  requireExisting?: boolean;
  /**
   * هل توجد مفاتيح حالة أخرى (control/usage/watcher…) في نفس القاعدة؟ إن وُجدت
   * ومفتاح الحالة غائب فالقاعدة ليست جديدة: مفتاح الحالة حُذف/ضاع، أو الرابط
   * يشير إلى قاعدة أخرى. الإقلاع بحالة فارغة هنا يطمس تاريخ المشروع عند أول كتابة.
   */
  otherStatePresent?: boolean;
}

export interface SnapshotValidation {
  ok: boolean;
  present?: boolean;
  reason?: string;
  detail?: string;
}

/**
 * حارس حالة قبل التطبيق: لا نطبّق لقطة غير كائن، ولا نُكمل بحالة تالفة.
 * الغياب مسموح في أول إقلاع فقط، وممنوع في الاستعادة (fail-closed).
 */
export function validateStateSnapshotForBoot(snapshot: unknown, options: SnapshotValidationOptions = {}): SnapshotValidation {
  if (snapshot === null || snapshot === undefined) {
    if (options.requireExisting) return { ok: false, reason: "state_missing", detail: "مفتاح الحالة غير موجود في القاعدة بعد عودتها — لا نُقلع بحالة فارغة." };
    if (options.otherStatePresent) return { ok: false, reason: "state_missing_partial", detail: "مفاتيح حالة أخرى موجودة لكن مفتاح الحالة غائب — القاعدة ليست جديدة؛ لا نُقلع بحالة فارغة ولا نكتب فوق تاريخ قائم." };
    return { ok: true, present: false };
  }
  if (typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return { ok: false, reason: "state_corrupt", detail: "لقطة الحالة ليست كائناً." };
  }
  const record = snapshot as Record<string, unknown>;
  if ("workspace" in record && (record.workspace === null || typeof record.workspace !== "object" || Array.isArray(record.workspace))) {
    return { ok: false, reason: "state_corrupt:workspace", detail: "حقل workspace ليس كائناً." };
  }
  if ("users" in record && !Array.isArray(record.users)) {
    return { ok: false, reason: "state_corrupt:users", detail: "حقل users ليس مصفوفة." };
  }
  if ("platformConnections" in record && record.platformConnections !== null && !Array.isArray(record.platformConnections)) {
    return { ok: false, reason: "state_corrupt:platformConnections", detail: "حقل platformConnections ليس مصفوفة." };
  }
  return { ok: true, present: true };
}

export interface BackoffOptions {
  baseDelayMs?: number;
  capDelayMs?: number;
}

/**
 * تراجع أسّي بسقف: 15ث، 30ث، 60ث، 120ث، 240ث، ثم 5 دقائق. بلا ارتجاف هنا
 * (حتمي للاختبار)؛ الارتجاف يُضاف في المجدول عند الحاجة.
 */
export function nextRetryDelayMs(attempt: number, options: BackoffOptions = {}): number {
  const base = Math.max(1_000, Number(options.baseDelayMs) || 15_000);
  const cap = Math.max(base, Number(options.capDelayMs) || 300_000);
  const n = Math.max(1, Math.floor(Number(attempt) || 1));
  const raw = base * 2 ** Math.min(n - 1, 10);
  return Math.min(cap, raw);
}

/**
 * ما المسموح في وضع الصيانة؟ liveness، الجاهزية (503)، حالة الصيانة العامة
 * المنقّاة، تشخيص المالك للقراءة فقط (بمصادقة المالك)، وملفات الواجهة (GET).
 * كل ما عدا ذلك — خصوصاً كل POST/PUT/PATCH/DELETE وتحت /api — مرفوض قبل أي معالجة.
 */
export function isMaintenanceAllowedRequest(method: string, requestPath: string): boolean {
  const m = String(method || "GET").toUpperCase();
  if (m === "OPTIONS") return true;
  const path = String(requestPath || "").split("?")[0].replace(/\/+$/, "") || "/";
  if (path === "/healthz" || path === "/api/health" || path === "/api/maintenance/status" || path === "/api/maintenance/diagnostics") {
    return m === "GET" || m === "HEAD";
  }
  const underApi = path === "/api" || path.startsWith("/api/");
  if (!underApi) return m === "GET" || m === "HEAD";
  return false;
}

export interface MaintenanceSnapshot {
  mode: "maintenance" | "ready";
  active: boolean;
  since: string | null;
  reason: string;
  attempts: number;
  lastAttemptAt: string | null;
  nextRetryAt: string | null;
  recoveredAt: string | null;
  lastFailure: BootFailureReport | null;
}

export interface SafeBootDeps {
  /** يعيد تهيئة المخزن (pool جديد) ويعلن نجاح الاتصال فقط. */
  initStorage: () => Promise<{ ok: boolean; failure?: BootFailureReport | null }>;
  /** يقرأ الحالة كاملة ويتحقق من سلامتها قبل تطبيقها. */
  loadState: () => Promise<{ ok: boolean; failure?: BootFailureReport | null }>;
  /** يُستدعى مرة واحدة فقط بعد نجاح الاستعادة (بدء المؤقتات/المراقبين). */
  onRecovered: () => void | Promise<void>;
  /**
   * هل يمكن استدعاء `onRecovered` ثانيةً بأمان بعد فشل جزئي؟ الافتراضي false:
   * بلا هذا الإقرار لا نعيد محاولة تشغيل الخدمات، لأن البدء الجزئي قد يتكرر
   * فتتضاعف المؤقتات. الفشل يبقى صيانةً مغلقة بلا ادّعاء جاهزية.
   */
  onRecoveredIdempotent?: boolean;
  log: (line: string) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  baseDelayMs?: number;
  capDelayMs?: number;
  /** 0 أو غياب = بلا حد (إعادة محاولة دائمة بسقف زمني بينها). */
  maxAttempts?: number;
}

/**
 * متحكّم الاستعادة: يحفظ حالة الصيانة، يجدول المحاولات، ولا يسمح بانتقال
 * مزدوج أو بتشغيل الخدمات مرتين. كل الاعتماديات مُحقَنة فيُختبر بلا قاعدة.
 */
export class SafeBootRecovery {
  private timer: unknown = null;
  private inFlight = false;
  private stopped = false;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly baseDelayMs: number;
  private readonly capDelayMs: number;
  private readonly maxAttempts: number;
  private readonly state: MaintenanceSnapshot;

  constructor(private readonly deps: SafeBootDeps, initial: { reason: string; failure: BootFailureReport | null }) {
    this.now = deps.now || (() => Date.now());
    this.setTimer = deps.setTimer || ((fn, ms) => {
      const handle = setTimeout(fn, ms);
      (handle as any)?.unref?.();
      return handle;
    });
    this.clearTimer = deps.clearTimer || ((handle) => clearTimeout(handle as any));
    this.baseDelayMs = deps.baseDelayMs || 15_000;
    this.capDelayMs = deps.capDelayMs || 300_000;
    this.maxAttempts = Math.max(0, Number(deps.maxAttempts) || 0);
    this.state = {
      mode: "maintenance",
      active: true,
      since: new Date(this.now()).toISOString(),
      reason: initial.reason,
      attempts: 0,
      lastAttemptAt: null,
      nextRetryAt: null,
      recoveredAt: null,
      lastFailure: initial.failure,
    };
  }

  snapshot(): MaintenanceSnapshot {
    return { ...this.state, lastFailure: this.state.lastFailure ? { ...this.state.lastFailure } : null };
  }

  start(): void {
    if (this.stopped || !this.state.active || this.timer !== null || this.inFlight) return;
    this.scheduleNext();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) {
      try { this.clearTimer(this.timer); } catch { /* تجاهل */ }
      this.timer = null;
    }
    this.state.nextRetryAt = null;
  }

  private scheduleNext(): void {
    if (this.stopped || !this.state.active) return;
    const nextAttempt = this.state.attempts + 1;
    if (this.maxAttempts > 0 && nextAttempt > this.maxAttempts) {
      this.state.nextRetryAt = null;
      this.deps.log(`[boot] recovery_stopped attempts=${this.state.attempts} max=${this.maxAttempts}`);
      return;
    }
    const delay = nextRetryDelayMs(nextAttempt, { baseDelayMs: this.baseDelayMs, capDelayMs: this.capDelayMs });
    this.state.nextRetryAt = new Date(this.now() + delay).toISOString();
    this.timer = this.setTimer(() => { void this.attempt(); }, delay);
  }

  async attempt(): Promise<"recovered" | "still_down" | "callback_failed" | "skipped"> {
    if (this.stopped || !this.state.active || this.inFlight) return "skipped";
    this.inFlight = true;
    if (this.timer !== null) {
      try { this.clearTimer(this.timer); } catch { /* تجاهل */ }
      this.timer = null;
    }
    this.state.attempts += 1;
    this.state.lastAttemptAt = new Date(this.now()).toISOString();
    this.state.nextRetryAt = null;
    const attemptNumber = this.state.attempts;
    this.deps.log(`[boot] recovery_attempt n=${attemptNumber}`);
    try {
      const init = await this.deps.initStorage();
      if (!init.ok) {
        this.state.lastFailure = init.failure || this.state.lastFailure;
        this.state.reason = "database_unavailable";
        this.deps.log(`[boot] recovery_failed n=${attemptNumber} stage=init code=${this.state.lastFailure?.code || "unknown"}`);
        this.scheduleNext();
        return "still_down";
      }
      const loaded = await this.deps.loadState();
      if (!loaded.ok) {
        this.state.lastFailure = loaded.failure || this.state.lastFailure;
        this.state.reason = loaded.failure?.code || "state_load_failed";
        this.deps.log(`[boot] recovery_failed n=${attemptNumber} stage=load reason=${this.state.reason}`);
        this.scheduleNext();
        return "still_down";
      }
      // لا نعلن الجاهزية قبل نجاح تهيئة الخدمات: كانت الجاهزية تُعلَن ثم تُستدعى
      // `onRecovered`، فإن فشلت بقي العلم ready بلا خدمات فعلية (fail-open).
      try {
        await this.deps.onRecovered();
      } catch (callbackError: any) {
        const callbackFailure = bootFailureReport({ error: callbackError, routine: "storage_init", connectAttempts: 0 });
        this.state.lastFailure = callbackFailure;
        this.state.reason = "recovery_callback_failed";
        this.state.mode = "maintenance";
        this.state.recoveredAt = null;
        this.state.nextRetryAt = null;
        this.deps.log(`[boot] recovery_callback_failed n=${attemptNumber} code=${callbackFailure.code}`);
        if (this.deps.onRecoveredIdempotent === true) {
          // إقرار صريح بأن التهيئة قابلة للتكرار: نبقى في الصيانة ونعيد المحاولة.
          this.scheduleNext();
          return "still_down";
        }
        // بلا إقرار: التوقف آمن. البقاء في الصيانة يمنع أي كتابة أو تنفيذ خارجي،
        // ولا يُعاد تشغيل الخدمات جزئياً حتى يتدخل المالك/إعادة النشر.
        this.state.active = false;
        this.stopped = true;
        return "callback_failed";
      }
      this.state.active = false;
      this.state.mode = "ready";
      this.state.recoveredAt = new Date(this.now()).toISOString();
      this.state.nextRetryAt = null;
      this.stopped = true;
      this.deps.log(`[boot] recovered n=${attemptNumber} afterMs=${this.state.recoveredAt}`);
      return "recovered";
    } catch (error: any) {
      this.state.lastFailure = bootFailureReport({ error, routine: "storage_init", connectAttempts: 0 });
      this.state.reason = "recovery_attempt_failed";
      this.deps.log(`[boot] recovery_failed n=${attemptNumber} stage=exception code=${this.state.lastFailure.code}`);
      this.scheduleNext();
      return "still_down";
    } finally {
      this.inFlight = false;
    }
  }
}
