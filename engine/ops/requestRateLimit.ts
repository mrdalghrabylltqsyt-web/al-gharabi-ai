/**
 * حدّ طلبات عام (دفاع ضد الغمر) — منطق صافٍ بلا Express ولا شبكة.
 *
 * قبل هذا: لا حدّ عام على أي مسار. حدود الدخول موجودة، والحارس يحظر هجمات
 * معروفة، لكن أي مصدر يستطيع إغراق `/api/*` أو تحميل `/api/health` (قراءة قاعدة
 * وحسابات) بلا سقف، فيستهلك حوسبة Neon ويُسقط الخدمة عن الزبائن.
 *
 * قواعد التصميم:
 *   - webhook المزوّدين **معفى دائماً**: خدمة الزبائن لا تُحجب بأي حارس؛ الحماية
 *     هناك بالتوقيع ومنع التكرار لا بالعدّ.
 *   - `/healthz` معفى: Render يعتمد عليه، وحجبه يعني إعادة تشغيل الخادم.
 *   - المصادر الداخلية (127.0.0.1، فاحص المهندس، فحص Render) معفاة.
 *   - هوية مجهولة تُعفى (fail-open) كي لا يُحجب الجميع خلف عنوان مشترك.
 */
export type RateLimitClass = 'webhook' | 'health' | 'auth' | 'api' | 'static';

export interface RateLimitRule {
  windowMs: number;
  max: number;
}

export const RATE_LIMIT_RULES: Record<Exclude<RateLimitClass, 'webhook' | 'health'>, RateLimitRule> = {
  auth: { windowMs: 60_000, max: 30 },
  api: { windowMs: 60_000, max: 240 },
  static: { windowMs: 60_000, max: 600 },
};

/** يصنّف الطلب. webhook/health لا حدّ لهما. */
export function classifyRateLimitClass(method: string, rawPath: string): RateLimitClass {
  const path = String(rawPath || '').split('?')[0].toLowerCase();
  if (path === '/healthz') return 'health';
  if (path.startsWith('/api/webhooks/') || path === '/api/webhooks') return 'webhook';
  if (path.startsWith('/api/auth/')) return 'auth';
  if (path.startsWith('/api/')) return 'api';
  return 'static';
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

interface Bucket { count: number; resetAt: number; }

/** نافذة ثابتة لكل مفتاح. الذاكرة محدودة: تنظيف عند التجاوز. */
export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxKeys: number;
  constructor(maxKeys = 20_000) { this.maxKeys = Math.max(100, maxKeys); }

  check(key: string, rule: RateLimitRule, nowMs: number): RateLimitDecision {
    const now = Number(nowMs) || Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + Math.max(1, rule.windowMs) };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > rule.max) {
      return { allowed: false, remaining: 0, retryAfterMs: Math.max(0, bucket.resetAt - now) };
    }
    return { allowed: true, remaining: Math.max(0, rule.max - bucket.count), retryAfterMs: 0 };
  }

  /** يزيل النوافذ المنتهية؛ يُستدعى دورياً أو عند تجاوز السقف. */
  prune(nowMs: number): number {
    const now = Number(nowMs) || Date.now();
    let removed = 0;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) { this.buckets.delete(key); removed += 1; }
    }
    return removed;
  }

  size(): number { return this.buckets.size; }

  /** عند امتلاء الذاكرة: تنظيف ثم حذف الأقدم إدراجاً. */
  ensureCapacity(nowMs: number): void {
    if (this.buckets.size < this.maxKeys) return;
    this.prune(nowMs);
    while (this.buckets.size >= this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}

/** مفتاح الحدّ: فئة + هوية الزائر (لا عنوان خام في أي سجل). */
export function rateLimitKey(cls: RateLimitClass, identity: string): string {
  return `${cls}:${identity || 'unknown'}`;
}

export interface RateLimitIdentity { ip?: string; internal?: boolean; }

/**
 * وسيط Express: يرفض 429 عند تجاوز السقف. webhook/health معفيان، والمصدر الداخلي
 * والهوية المجهولة معفيان (fail-open) كي لا يُحجب الجميع خلف عنوان مشترك.
 */
export function createRateLimitMiddleware(opts: {
  limiter: FixedWindowRateLimiter;
  identify: (req: any) => RateLimitIdentity | null;
  now?: () => number;
}) {
  return function rateLimitMiddleware(req: any, res: any, next: () => void): void {
    if (req.method === 'OPTIONS') return next();
    const cls = classifyRateLimitClass(req.method, req.path);
    if (cls === 'webhook' || cls === 'health') return next();
    let id: RateLimitIdentity | null = null;
    try { id = opts.identify(req); } catch { return next(); }
    if (!id || id.internal) return next();
    const identity = String(id.ip || '');
    if (!identity || identity === 'unknown') return next();
    const now = (opts.now || Date.now)();
    opts.limiter.ensureCapacity(now);
    const decision = opts.limiter.check(rateLimitKey(cls, identity), RATE_LIMIT_RULES[cls], now);
    if (!decision.allowed) {
      try { res.setHeader('Retry-After', String(Math.max(1, Math.ceil(decision.retryAfterMs / 1000)))); } catch { /* */ }
      try {
        res.status(429).json({ success: false, code: 'RATE_LIMITED', error: 'طلبات كثيرة من هذا المصدر؛ أعد المحاولة بعد قليل.' });
      } catch { /* */ }
      return;
    }
    try { res.setHeader('X-RateLimit-Remaining', String(decision.remaining)); } catch { /* */ }
    next();
  };
}
