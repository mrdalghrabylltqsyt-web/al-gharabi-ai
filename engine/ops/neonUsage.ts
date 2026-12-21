/**
 * قراءة استهلاك Neon **الفعلي** (compute + transfer) عبر واجهة Neon الرسمية —
 * منطق خالص قابل للاختبار (بلا سرّ في المخرَج، وبلا شبكة في الاختبار عبر fake).
 *
 * لماذا: كان مؤشّر النقل يُقدَّر من بايتات الكتابة الداخلية فيبالغ جوهرياً (96%
 * بينما لوحة Neon ~188MB). الأولوية الآن: قراءة الرقم الفعلي من Neon عند توفّر
 * اعتماد (`NEON_API_KEY` + `NEON_PROJECT_ID`)، وإلا يبقى التقدير من الصادر الفعلي
 * (egress) — ويُعلَن `basis` صراحةً (measured مقابل estimated).
 *
 * قواعد ملزمة:
 *  - **اختياري بالكامل**: بلا اعتماد ⇒ لا نداء شبكة إطلاقاً (`configured:false`).
 *  - **fail-safe**: أي خطأ (شبكة/HTTP/شكل) يُعيد null ولا يوقف أي شيء — يبقى التقدير.
 *  - **لا سرّ في المخرَج**: لا يُعاد الرمز ولا يُسجَّل؛ يُعاد الرقم فقط.
 *  - **حدّ نداء صريح**: النبضة دورية (لا استعلام متكرر) — انظر `NEON_USAGE_POLL_MIN_INTERVAL_MS`.
 */

export interface NeonUsageApiConfig {
  configured: boolean;
  apiKey: string | null;
  projectId: string | null;
  baseUrl: string;
}

export interface NeonActualUsage {
  /** CU-seconds المتراكمة في الفترة (compute_time_seconds موزون بحجم الحوسبة). */
  computeSeconds: number;
  /** بايتات نقل الشبكة الفعلية المتراكمة في الفترة (0 إن غابت). */
  transferBytes: number;
  /** مصدر الرقم (للتوثيق فقط، بلا سرّ). */
  source: 'neon_api';
}

/** الحدّ الأدنى بين نبضتين لقراءة Neon (ساعة) — يمنع أي استعلام متكرر. */
export const NEON_USAGE_POLL_MIN_INTERVAL_MS = 60 * 60 * 1000;

/** يقرأ إعداد Neon API من البيئة فقط. لا يُعلن configured بلا معرّف مشروع ومفتاح. */
export function neonUsageApiConfig(env: NodeJS.ProcessEnv = process.env): NeonUsageApiConfig {
  const apiKey = typeof env.NEON_API_KEY === 'string' && env.NEON_API_KEY.trim() ? env.NEON_API_KEY.trim() : null;
  const projectId = typeof env.NEON_PROJECT_ID === 'string' && env.NEON_PROJECT_ID.trim() ? env.NEON_PROJECT_ID.trim() : null;
  const baseUrl = typeof env.NEON_API_BASE === 'string' && env.NEON_API_BASE.trim()
    ? env.NEON_API_BASE.trim().replace(/\/+$/, '')
    : 'https://console.neon.tech/api/v2';
  return { configured: Boolean(apiKey && projectId), apiKey, projectId, baseUrl };
}

function num(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * يحلّل استجابة استهلاك Neon من الشكلين الرسميين:
 *  - `GET /projects/{id}` (متاح على Free وLaunch): `compute_time_seconds` (CU-seconds)
 *    و`data_transfer_bytes`.
 *  - `GET /consumption_history/v2/projects` (Launch+): صفوف فيها `compute_unit_seconds`
 *    و`public/private_network_transfer_bytes` (أو `{metric,value}`).
 *
 * لا يجمع `active_time_seconds` (زمن جدار غير موزون) مع compute، ولا يعدّ
 * `written_data_bytes` نقل شبكة — كلاهما كان يضاعف الرقم. أي شكل بلا رقم معروف ⇒ null
 * (لا صفر كاذب).
 */
export function parseNeonConsumption(json: any): NeonActualUsage | null {
  if (!json || typeof json !== 'object') return null;
  const metrics = new Map<string, number>();
  const add = (name: unknown, value: unknown) => {
    const v = num(value);
    if (v == null) return;
    const key = String(name || '').toLowerCase();
    if (!key) return;
    metrics.set(key, (metrics.get(key) || 0) + v);
  };
  const DIRECT_KEYS = [
    'compute_unit_seconds', 'compute_time_seconds',
    'data_transfer_bytes', 'public_network_transfer_bytes', 'private_network_transfer_bytes', 'transfer_bytes',
  ];
  const walk = (node: any): void => {
    if (Array.isArray(node)) { for (const x of node) walk(x); return; }
    if (!node || typeof node !== 'object') return;
    if (node.metric !== undefined) add(node.metric, node.value ?? node.amount);
    for (const key of DIRECT_KEYS) if (node[key] !== undefined) add(key, node[key]);
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
  };
  walk(json);
  // compute_unit_seconds (v2) وcompute_time_seconds (project detail) كلاهما CU-seconds.
  const computeSeconds = metrics.get('compute_unit_seconds') ?? metrics.get('compute_time_seconds') ?? null;
  const publicTransfer = metrics.get('public_network_transfer_bytes');
  const privateTransfer = metrics.get('private_network_transfer_bytes');
  const transferBytes = publicTransfer != null || privateTransfer != null
    ? (publicTransfer || 0) + (privateTransfer || 0)
    : (metrics.get('data_transfer_bytes') ?? metrics.get('transfer_bytes') ?? null);
  if (computeSeconds == null && transferBytes == null) return null;
  return { computeSeconds: Math.max(0, computeSeconds || 0), transferBytes: Math.max(0, transferBytes || 0), source: 'neon_api' };
}

interface NeonHttp { ok: boolean; status?: number; json: () => Promise<any>; }

/**
 * يقرأ الاستهلاك الفعلي من الواجهات الرسمية:
 *  1. `GET /users/me/organizations` لمعرفة الخطة والمعرّف (لا سرّ في المخرَج).
 *  2. على خطة مدفوعة بعرّف واحد: `GET /consumption_history/v2/projects` (الواجهة
 *     الرسمية الحالية؛ المسار القديم `/projects/{id}/consumption_history/v2` غير موجود).
 *  3. احتياطي على كل الخطط (ومنها Free): `GET /projects/{id}` الذي يعيد
 *     `compute_time_seconds` (CU-seconds) و`data_transfer_bytes`.
 *
 * fail-safe: أي خطأ ⇒ null (يبقى التقدير)؛ لا يرمي ولا يسجّل سرّاً.
 */
export async function fetchNeonActualUsage(
  config: NeonUsageApiConfig,
  range: { fromIso: string; toIso: string },
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<NeonActualUsage | null> {
  if (!config.configured || !config.apiKey || !config.projectId) return null;
  const fetchImpl = deps.fetchImpl || (globalThis as any).fetch;
  if (typeof fetchImpl !== 'function') return null;
  const headers = { Authorization: `Bearer ${config.apiKey}`, Accept: 'application/json' };
  const getJson = async (url: string): Promise<any | null> => {
    try {
      const res = (await fetchImpl(url, { method: 'GET', headers })) as NeonHttp;
      if (!res || !res.ok) return null;
      return await res.json();
    } catch { return null; }
  };
  try {
    // العضوية: عرّف واحد فقط يُستخدم لمسار v2. تعدد العضويات أو تعذّر القراءة ⇒
    // الاحتياطي `/projects/{id}` (يعمل على كل الخطط) بدل تخمين عضوية.
    const orgsJson = await getJson(`${config.baseUrl}/users/me/organizations`);
    const orgs = Array.isArray(orgsJson?.organizations) ? orgsJson.organizations : [];
    const org = orgs.length === 1 ? orgs[0] : null;
    const orgId = org && typeof org.id === 'string' && org.id.trim() ? org.id.trim() : null;
    const plan = org && typeof org.plan === 'string' ? org.plan.trim().toLowerCase() : '';
    if (orgId && plan !== 'free') {
      const qs = new URLSearchParams({
        org_id: orgId,
        from: range.fromIso,
        to: range.toIso,
        granularity: 'monthly',
        metrics: 'compute_unit_seconds,public_network_transfer_bytes,private_network_transfer_bytes',
        project_ids: config.projectId,
      });
      const v2 = await getJson(`${config.baseUrl}/consumption_history/v2/projects?${qs.toString()}`);
      const parsed = parseNeonConsumption(v2);
      if (parsed) return parsed;
    }
    const detail = await getJson(`${config.baseUrl}/projects/${encodeURIComponent(config.projectId)}`);
    return parseNeonConsumption(detail);
  } catch {
    return null;
  }
}

/** يحوّل ثواني compute إلى CU-ساعات (وحدة حدّ Neon الموثّق 100 CU-ساعة/شهر). */
export function computeCuHours(computeSeconds: number): number {
  return Math.max(0, Number(computeSeconds) || 0) / 3600;
}
