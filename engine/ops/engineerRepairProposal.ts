import type { DefectGroup, DefectLedger } from './defectLedger';

/**
 * مقترح إصلاح كود آمن (2026-12-24): يبني خطة قابلة للمراجعة من عطل برمجي مفتوح.
 * لا يعدّل ملفاً ولا يفتح طلب دمج ولا ينفّذ شيئاً — مهندس الكود المجدول هو من ينفّذ
 * في فرع مستقل بعد مراجعة المالك. أي مسار حساس يُعلن أنه يحتاج موافقة صريحة.
 */
export interface RepairProposal {
  fingerprint: string;
  title: string;
  kind: DefectGroup['kind'];
  severity: DefectGroup['severity'];
  branch: string;
  suspectedFiles: string[];
  rootCauseHypothesis: string;
  proposedChange: string;
  regressionTest: string;
  verification: string;
  rollback: string;
  requiresOwnerApproval: boolean;
  autoExecute: false;
}

const SENSITIVE_PATH_RE = /^(?:\.github\/workflows\/|Dockerfile$|render\.ya?ml$|netlify\.toml$|\.env|engine\/tests\/tiktok|.*(?:migration|schema|migrations)\b)/i;
const FILE_RE = /^(?:\.?[\w@-]+\/)+[\w@.-]+\.(?:ts|tsx|js|mjs|cjs|json|yml|yaml|md|toml)$/i;

const clean = (s: string): string => String(s || '')
  .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .slice(0, 350);

export function sensitiveRepairPath(path: string): boolean {
  return SENSITIVE_PATH_RE.test(String(path || '').trim());
}

function suspectedFiles(g: DefectGroup): string[] {
  const out: string[] = [];
  const frame = String(g.frame || '').split(':')[0].trim().replace(/^\.\//, '');
  if (frame && FILE_RE.test(frame)) out.push(frame);
  for (const w of g.where || []) {
    const p = String(w || '').trim().replace(/^\.\//, '');
    if (FILE_RE.test(p) && !out.includes(p)) out.push(p);
  }
  return out.slice(0, 5);
}

export function buildRepairProposal(g: DefectGroup): RepairProposal {
  const files = suspectedFiles(g);
  const sensitive = files.some(sensitiveRepairPath);
  return {
    fingerprint: g.fp,
    title: clean(g.title),
    kind: g.kind,
    severity: g.severity,
    branch: `claude/code-engineer-${String(g.fp).replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'defect'}`,
    suspectedFiles: files.length ? files : ['(غير محدد — يحدده مهندس الكود من المكدّس)'],
    rootCauseHypothesis: `فرضية غير مؤكدة: ${clean(g.diagnosis || 'لم يتوفر سبب جذري مثبت')}`,
    proposedChange: clean(g.fix || 'تشخيص إضافي قبل أي تعديل'),
    regressionTest: `أضف اختبار انحدار يثبت غياب العطل: ${clean(g.title)} (البصمة ${g.fp})`,
    verification: 'شغّل npm run lint && npm run build && npm test && npm run final-audit، ثم تحقق من غياب البصمة 6 ساعات على النسخة الجديدة.',
    rollback: 'أغلق طلب الدمج أو ارجع الـcommit — لا تغيير مخطط أو أسرار أو إعدادات إنتاج ضمن المقترح.',
    requiresOwnerApproval: sensitive,
    autoExecute: false,
  };
}

/** مقترحات للأعطال البرمجية المفتوحة فقط. الأعطال التشغيلية يتولاها المهندس بخطته الآمنة. */
export function repairProposals(ledger: DefectLedger, limit = 10): RepairProposal[] {
  const cap = Math.max(0, Math.min(50, Math.floor(Number.isFinite(limit) ? limit : 10)));
  if (cap === 0) return [];
  return Object.values(ledger.groups)
    .filter((g) => g.status === 'open' && g.owner === 'developer')
    .sort((a, b) => (a.severity === b.severity ? b.lastAt.localeCompare(a.lastAt) : a.severity === 'critical' ? -1 : 1))
    .slice(0, cap)
    .map(buildRepairProposal);
}
