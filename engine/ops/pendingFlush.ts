/**
 * طابور كتابات معلّقة يُفرَّغ في flush المركزي، ويحتفظ بما فشل (لا يُسقط بيانات).
 *
 * السبب: عند رمز فشل مؤقّت (مثل 53000 من Neon) يجب ألا يضيع التغيير المعلّق؛
 * يبقى في الطابور ويُعاد في الدورة التالية. نجاح الكتابة فقط يُزيله.
 */

export type PendingWriter<T> = (key: string, value: T) => void | Promise<void>;

export interface PendingFlushResult { attempted: number; written: number; failed: number; }

export class PendingFlushQueue<T = unknown> {
  private readonly pending = new Map<string, T>();
  private lastError: { code: string; atMs: number } | null = null;
  private flushing = false;

  constructor(private readonly write: PendingWriter<T>) {}

  enqueue(key: string, value: T): void { this.pending.set(key, value); }
  size(): number { return this.pending.size; }
  keys(): string[] { return [...this.pending.keys()]; }
  has(key: string): boolean { return this.pending.has(key); }
  lastFailure(): { code: string; atMs: number } | null { return this.lastError; }

  /**
   * يحاول كتابة كل المعلّق. يبقي ما فشل في الطابور (لا حذف عند الفشل). لا يتداخل
   * مع نفسه (نداء متزامن أثناء flush يُتجاهل بأمان).
   */
  async flush(nowMs: number): Promise<PendingFlushResult> {
    if (this.flushing) return { attempted: 0, written: 0, failed: 0 };
    this.flushing = true;
    let attempted = 0, written = 0, failed = 0;
    try {
      for (const [k, v] of [...this.pending.entries()]) {
        attempted += 1;
        try {
          await this.write(k, v);
          this.pending.delete(k);
          written += 1;
        } catch (e: any) {
          failed += 1;
          this.lastError = { code: String(e?.code || e?.name || 'flush_failed'), atMs: nowMs };
        }
      }
    } finally {
      this.flushing = false;
    }
    return { attempted, written, failed };
  }
}
