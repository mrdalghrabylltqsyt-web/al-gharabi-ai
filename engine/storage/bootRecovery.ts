import { describeStorageError, sanitizeDiagnosticText, type StorageRoutine } from './errorDiagnostics';

export interface DatabaseTarget { host: string; port: string | null; database: string | null; pooled: boolean }
export interface BootFailureReport {
  attemptAt: string; durationMs: number; connectAttempts: number; code: string;
  message: string; detail: string | null; hint: string; severity: 'warning' | 'critical';
  routine: StorageRoutine; retryable: boolean; target: DatabaseTarget | null;
}
export function describeDatabaseTarget(connectionString: string | null | undefined): DatabaseTarget | null {
  const raw = String(connectionString || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw.replace(/^postgres(ql)?:/i, 'postgres:'));
    if (!url.hostname) return null;
    const database = decodeURIComponent(url.pathname.replace(/^\//, '')).trim();
    return { host: url.hostname, port: url.port || null, database: database ? database.slice(0, 80) : null, pooled: /-pooler|pgbouncer/i.test(url.hostname) };
  } catch { return null; }
}
export interface BootFailureInput { error: unknown; routine: StorageRoutine; connectionString?: string | null; connectAttempts?: number; attemptAt?: string; durationMs?: number }
export function bootFailureReport(input: BootFailureInput): BootFailureReport {
  const d = describeStorageError(input.error, { routine: input.routine });
  return {
    attemptAt: input.attemptAt || new Date().toISOString(),
    durationMs: Math.max(0, Number(input.durationMs) || 0),
    connectAttempts: Math.max(0, Number(input.connectAttempts) || 0),
    code: sanitizeDiagnosticText(d.code, 80) || 'storage_error',
    message: sanitizeDiagnosticText(d.message, 500) || 'storage_error',
    detail: sanitizeDiagnosticText(d.detail, 500),
    hint: sanitizeDiagnosticText(d.hint, 700) || 'خطأ تخزين غير مصنّف.',
    severity: d.severity, routine: d.routine, retryable: d.retryable,
    target: describeDatabaseTarget(input.connectionString),
  };
}
export interface SnapshotValidationOptions { requireExisting?: boolean }
export interface SnapshotValidation { ok: boolean; present?: boolean; reason?: string; detail?: string }
export function validateStateSnapshotForBoot(snapshot: unknown, options: SnapshotValidationOptions = {}): SnapshotValidation {
  if (snapshot === null || snapshot === undefined) {
    return options.requireExisting
      ? { ok: false, reason: 'state_missing', detail: 'مفتاح الحالة غير موجود في القاعدة بعد عودتها — لا نُقلع بحالة فارغة.' }
      : { ok: true, present: false };
  }
  if (typeof snapshot !== 'object' || Array.isArray(snapshot)) return { ok: false, reason: 'state_corrupt', detail: 'لقطة الحالة ليست كائناً.' };
  const r = snapshot as Record<string, unknown>;
  if ('workspace' in r && (r.workspace === null || typeof r.workspace !== 'object' || Array.isArray(r.workspace))) return { ok: false, reason: 'state_corrupt:workspace', detail: 'حقل workspace ليس كائناً.' };
  if ('users' in r && !Array.isArray(r.users)) return { ok: false, reason: 'state_corrupt:users', detail: 'حقل users ليس مصفوفة.' };
  if ('platformConnections' in r && r.platformConnections !== null && !Array.isArray(r.platformConnections)) return { ok: false, reason: 'state_corrupt:platformConnections', detail: 'حقل platformConnections ليس مصفوفة.' };
  return { ok: true, present: true };
}
export interface BackoffOptions { baseDelayMs?: number; capDelayMs?: number }
export function nextRetryDelayMs(attempt: number, options: BackoffOptions = {}): number {
  const base = Math.max(1_000, Number(options.baseDelayMs) || 15_000);
  const cap = Math.max(base, Number(options.capDelayMs) || 300_000);
  const n = Math.max(1, Math.floor(Number(attempt) || 1));
  return Math.min(cap, base * 2 ** Math.min(n - 1, 10));
}
export function isMaintenanceAllowedRequest(method: string, requestPath: string): boolean {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'OPTIONS') return true;
  const path = String(requestPath || '').split('?')[0].replace(/\/+$/, '') || '/';
  if (['/healthz', '/api/health', '/api/maintenance/status', '/api/maintenance/diagnostics'].includes(path)) return m === 'GET' || m === 'HEAD';
  if (path === '/api' || path.startsWith('/api/')) return false;
  return m === 'GET' || m === 'HEAD';
}
export interface MaintenanceSnapshot {
  mode: 'maintenance' | 'ready'; active: boolean; since: string | null; reason: string;
  attempts: number; lastAttemptAt: string | null; nextRetryAt: string | null;
  recoveredAt: string | null; lastFailure: BootFailureReport | null;
}
export interface SafeBootDeps {
  initStorage: () => Promise<{ ok: boolean; failure?: BootFailureReport | null }>;
  loadState: () => Promise<{ ok: boolean; failure?: BootFailureReport | null }>;
  onRecovered: () => void | Promise<void>;
  log: (line: string) => void;
  now?: () => number; setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void; baseDelayMs?: number; capDelayMs?: number;
  maxAttempts?: number;
}
/** Fail closed: ready is published only after onRecovered completes successfully. */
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
    this.setTimer = deps.setTimer || ((fn, ms) => { const h = setTimeout(fn, ms); (h as any)?.unref?.(); return h; });
    this.clearTimer = deps.clearTimer || ((h) => clearTimeout(h as any));
    this.baseDelayMs = deps.baseDelayMs || 15_000;
    this.capDelayMs = deps.capDelayMs || 300_000;
    this.maxAttempts = Math.max(0, Number(deps.maxAttempts) || 0);
    this.state = { mode: 'maintenance', active: true, since: new Date(this.now()).toISOString(), reason: initial.reason,
      attempts: 0, lastAttemptAt: null, nextRetryAt: null, recoveredAt: null, lastFailure: initial.failure };
  }
  snapshot(): MaintenanceSnapshot { return { ...this.state, lastFailure: this.state.lastFailure ? { ...this.state.lastFailure } : null }; }
  start(): void { if (this.stopped || !this.state.active || this.timer !== null || this.inFlight) return; this.scheduleNext(); }
  stop(): void {
    this.stopped = true;
    if (this.timer !== null) { try { this.clearTimer(this.timer); } catch { /* ignore */ } this.timer = null; }
    this.state.nextRetryAt = null;
  }
  private scheduleNext(): void {
    if (this.stopped || !this.state.active) return;
    const next = this.state.attempts + 1;
    if (this.maxAttempts > 0 && next > this.maxAttempts) {
      this.state.nextRetryAt = null;
      this.deps.log(`[boot] recovery_stopped attempts=${this.state.attempts} max=${this.maxAttempts}`);
      return;
    }
    const delay = nextRetryDelayMs(next, { baseDelayMs: this.baseDelayMs, capDelayMs: this.capDelayMs });
    this.state.nextRetryAt = new Date(this.now() + delay).toISOString();
    this.timer = this.setTimer(() => { void this.attempt(); }, delay);
  }
  async attempt(): Promise<'recovered' | 'still_down' | 'skipped'> {
    if (this.stopped || !this.state.active || this.inFlight) return 'skipped';
    this.inFlight = true;
    if (this.timer !== null) { try { this.clearTimer(this.timer); } catch { /* ignore */ } this.timer = null; }
    this.state.attempts++;
    this.state.lastAttemptAt = new Date(this.now()).toISOString();
    this.state.nextRetryAt = null;
    const n = this.state.attempts;
    this.deps.log(`[boot] recovery_attempt n=${n}`);
    try {
      const init = await this.deps.initStorage();
      if (!init.ok) {
        this.state.lastFailure = init.failure || this.state.lastFailure;
        this.state.reason = 'database_unavailable';
        this.deps.log(`[boot] recovery_failed n=${n} stage=init code=${this.state.lastFailure?.code || 'unknown'}`);
        this.scheduleNext(); return 'still_down';
      }
      const loaded = await this.deps.loadState();
      if (!loaded.ok) {
        this.state.lastFailure = loaded.failure || this.state.lastFailure;
        this.state.reason = loaded.failure?.code || 'state_load_failed';
        this.deps.log(`[boot] recovery_failed n=${n} stage=load reason=${this.state.reason}`);
        this.scheduleNext(); return 'still_down';
      }
      // Keep the maintenance gate closed while starting services. If startup fails,
      // remain in maintenance; do not falsely advertise ready. Retrying the callback
      // requires idempotent startup routines, which must be verified at integration level.
      await this.deps.onRecovered();
      this.state.active = false;
      this.state.mode = 'ready';
      this.state.recoveredAt = new Date(this.now()).toISOString();
      this.state.nextRetryAt = null;
      this.stopped = true;
      this.deps.log(`[boot] recovered n=${n} afterMs=${this.state.recoveredAt}`);
      return 'recovered';
    } catch (error: any) {
      this.state.active = true;
      this.state.mode = 'maintenance';
      this.state.recoveredAt = null;
      this.state.lastFailure = bootFailureReport({ error, routine: 'storage_init', connectAttempts: 0 });
      this.state.reason = 'recovery_attempt_failed';
      this.deps.log(`[boot] recovery_failed n=${n} stage=exception code=${this.state.lastFailure.code}`);
      this.scheduleNext(); return 'still_down';
    } finally { this.inFlight = false; }
  }
}
