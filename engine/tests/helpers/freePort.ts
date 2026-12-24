/**
 * حجز منفذ حر من نظام التشغيل — مصدر واحد لكل اختبارات الخادم.
 *
 * السبب الجذري للفشل المتقطع: كانت الاختبارات تختار منفذاً من نطاق ثابت
 * (`6510 + Math.floor(Math.random() * 150)` وأمثاله). بعض المنافذ داخل تلك
 * النطاقات (6000, 5060, 5061, 6566, 6665..6669, 6679, 6697 ...) محظورة في
 * `fetch`/undici (قائمة WHATWG "bad port"). فبينما يقبل نظام التشغيل `listen`
 * على منفذ محظور، يرفض `fetch` الاتصال به فوراً بـ`bad port` — فيبدو الخادم
 * «مُقلعاً» (listen ناجح) لكن كل طلب HTTP يفشل. وإن تصادف منفذ يستعمله اختبار
 * آخر، يرد خادم الاختبار الآخر على `/api/health` ثم يُغلق.
 *
 * الإصلاح الحتمي: لا نخمّن أرقاماً في نطاق ثابت، بل نطلب من نظام التشغيل منفذاً
 * حراً عبر `listen(0)`. منافذ النظام المؤقتة (ephemeral) تبدأ من 32768 في Linux
 * (‏`/proc/sys/net/ipv4/ip_local_port_range`) — أي أعلى من كل المنافذ المحظورة —
 * فلا يمكن أن يقع منفذ الاختبار على منفذ محظور أو على منفذ ثابت يستعمله اختبار آخر.
 *
 * منطق صافٍ قابل للاختبار: لا شبكة خارجية ولا أسرار.
 */

import net from 'node:net';

/**
 * المنافذ المحظورة في `fetch` (قائمة WHATWG/undici "bad port").
 * نُبقيها هنا للفحص الصريح: لا يجوز أن يعيد الحاجز منفذاً منها.
 */
export const FETCH_BLOCKED_PORTS: readonly number[] = Object.freeze([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
]);

/** هل المنفذ محظور في `fetch`؟ (يُستخدم كفحص صريح داخل الحاجز وفي الاختبارات). */
export function isFetchBlockedPort(port: number): boolean {
  return FETCH_BLOCKED_PORTS.includes(port);
}

/**
 * المنافذ التي سلّمناها في هذه العملية. `listen(0)` ثم `close()` يُعيد المنفذ إلى
 * مجمّع النظام المؤقت، فقد يعيده الطلب التالي (سباق حقيقي نادر). الضمان الحتمي:
 * لا نسلّم المنفذ نفسه مرتين في العملية الواحدة — وإلا حجز خادم الاختبار المنفذ
 * نفسه لخادم آخر (مثلاً APP_PORT == FB_PORT) فأجاب خادم وهمي (Express) على
 * `/api/health` بـHTML 404، فيبدو الخادم «لم يقلع» ثم يفشل `res.json()` بـ
 * «Unexpected token '<'».
 */
const handedOut = new Set<number>();

/**
 * يحجز منفذاً حراً فعلياً من نظام التشغيل عبر `listen(0)` ثم يحرّره.
 * يرفض (لا يُخفي) أي منفذ محظور — وهو مستحيل عملياً لأن منافذ النظام المؤقتة
 * تبدأ من 32768، لكن الفحص يجعل الضمان صريحاً ومُختبَراً لا مفترضاً.
 */
export function reserveFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const attempt = (triesLeft: number): void => {
      const srv = net.createServer();
      srv.unref();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          srv.close(() => reject(new Error('free_port_no_address')));
          return;
        }
        const port = addr.port;
        srv.close(() => {
          if (isFetchBlockedPort(port)) {
            reject(new Error(`free_port_blocked:${port}`));
            return;
          }
          // ضمان حتمي: لا نسلّم المنفذ نفسه مرتين في العملية الواحدة. إن تكرّر
          // (بعد أن أعاده النظام إلى المجمّع المؤقت) نطلب منفذاً آخر بدل تسليمه.
          if (handedOut.has(port)) {
            if (triesLeft <= 0) {
              reject(new Error(`free_port_exhausted:${port}`));
              return;
            }
            attempt(triesLeft - 1);
            return;
          }
          handedOut.add(port);
          resolve(port);
        });
      });
    };
    attempt(20);
  });
}

/**
 * حجز عدة منافذ فريدة دفعة واحدة. الاختبارات التي تشغّل عدة خوادم وهمية كانت
 * تشتقّ منافذها بـ`BASE_PORT + n`، وهو رقم غير محجوز قد يساوي منفذ خادم آخر
 * (APP_PORT أو خادم اختبار سابق) فيفشل `listen` بـEADDRINUSE. كل منفذ هنا محجوز
 * فعلياً ومضمون عدم تكراره.
 */
export async function reserveFreePorts(count: number): Promise<number[]> {
  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new Error(`free_port_invalid_count:${count}`);
  }
  const ports: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < count; i += 1) {
    let port = await reserveFreePort();
    for (let retry = 0; seen.has(port) && retry < 10; retry += 1) port = await reserveFreePort();
    if (seen.has(port)) throw new Error('free_port_duplicate');
    seen.add(port);
    ports.push(port);
  }
  return ports;
}
