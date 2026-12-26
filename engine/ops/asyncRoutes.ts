/**
 * أمان المسارات غير المتزامنة: Express 4 يلتقط الرمي المتزامن فقط، ولا يعرف شيئاً عن
 * رفض الوعود. معالج `async` يرمي بعد أول `await` يترك الطلب معلّقاً إلى الأبد (لا رد
 * ولا مهلة) ويظهر كـ`unhandledRejection` عام — فلا يراه المالك في سجل الأعطال ولا يعرف
 * أي مسار تعطّل. هنا نُمرّر الرفض إلى `next(error)` فتصله معالجة الأخطاء المركزية
 * القائمة (تصنيف + سجل أعطال + رد 500 منقّى) بلا تغيير أي منطق تجاري.
 */

export const ASYNC_ROUTE_METHODS = ["get", "post", "put", "patch", "delete", "all"] as const;
export type AsyncRouteMethod = (typeof ASYNC_ROUTE_METHODS)[number];

const WRAPPED = Symbol.for("gharabi.asyncRouteWrapped");

type AnyHandler = ((...args: any[]) => any) & { [WRAPPED]?: true };

/**
 * يغلّف معالجاً واحداً فقط إن كان دالة تنتهي بpromise. معالج الأخطاء (٤ وسائط) لا
 * يُغلَّف كي لا يفقد Express تمييزه، والراوتر الفرعي (له `.stack`) يبقى كما هو،
 * والتغليف المزدوج ممنوع بعلامة على الدالة نفسها.
 */
export function wrapAsyncHandler(handler: unknown): unknown {
  if (typeof handler !== "function") return handler;
  const fn = handler as AnyHandler;
  if (fn.length >= 4) return handler;
  if (Array.isArray((fn as any).stack)) return handler;
  if (fn[WRAPPED]) return handler;

  const wrapped = function gharabiAsyncRoute(this: unknown, req: any, res: any, next: any) {
    // الرمي المتزامن يلتقطه Express بنفسه؛ نُمرّر الرفض وحده.
    const result = fn.call(this, req, res, next);
    if (result && typeof result.then === "function") {
      result.then(undefined, (error: unknown) => next(error));
    }
    return result;
  } as AnyHandler;
  // الحفاظ على arity: Express يعتمد على `fn.length` لتمييز معالج الأخطاء، وأي كود
  // آخر قد يفحص العدد — فلا نُغيّره.
  Object.defineProperty(wrapped, "length", { value: fn.length, configurable: true });
  wrapped[WRAPPED] = true;
  return wrapped;
}

/**
 * يطبّق الحماية على تطبيق Express القائم: كل `app.get/post/...` يُغلّف معالجاته.
 * لا يُنشئ راوتراً بديلاً ولا يغيّر أولوية الوسائط — الطلب يمرّ كما كان تماماً.
 */
export function installAsyncRouteSafety(app: any): void {
  if (!app || app.__gharabiAsyncRouteSafety) return;
  for (const method of ASYNC_ROUTE_METHODS) {
    const original = app[method];
    if (typeof original !== "function") continue;
    app[method] = function patchedRouteMethod(this: unknown, ...args: any[]) {
      // `app.get('env')` قارئ إعدادات لا تسجيل مسار — يبقى كما هو.
      if (method === "get" && args.length === 1) return original.apply(this, args);
      const mapped = args.map((arg: unknown) => (Array.isArray(arg) ? arg.map(wrapAsyncHandler) : wrapAsyncHandler(arg)));
      return original.apply(this, mapped);
    };
  }
  app.__gharabiAsyncRouteSafety = true;
}
