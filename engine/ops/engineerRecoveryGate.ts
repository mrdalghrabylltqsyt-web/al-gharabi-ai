/**
 * بوابة دليل التعافي (2026-12-26): «لم تعد الحادثة تظهر» ليست دليلاً على أنها زالت.
 *
 * كانت الحادثة تُغلق بمجرد غيابها عن الفحص اللحظي: دورة «قيد التشغيل» أو نسخة «تعمل الآن»
 * أو حفظ لم يبدأ بعد تُخفي العطل دقيقة، فيُغلق بتقرير ✅ ثم يعود. البوابة تجعل الإغلاق
 * مشروطاً بدليل **لاحق لوقت رصد الحادثة**: نسخة متحققة، دورة أكملت بعد الرصد، حفظ نجح بعده،
 * استقبال/نشر وقع بعده. ما لا دليل له يُعلن `waitingFor` صريحاً ويبقى مفتوحاً.
 */

/** حقيقة النسخ الاحتياطي كما تُعرض في `/api/health` و`/api/dr/health` (بلا أي سرّ). */
export interface BackupRecoveryFacts {
  lastSuccessAt: string | null;
  lastSuccessVerified: boolean;
  lastResultState: string | null;
  running: boolean;
}

export interface RecoveryFacts {
  nowMs: number;
  backup: BackupRecoveryFacts;
  /** آخر حفظ ناجح للحالة (ISO) — دليل أن الكتابة تعمل من جديد. */
  persist: { lastSuccessAt: string | null };
  /** الدورات: آخر تشغيل وحالته (FAILED يعني لم تكتمل). */
  cycles: Record<string, { lastRunAt: string | null; lastStatus: string | null }>;
  /** آخر وارد حقيقي لكل منصة (ISO) — دليل أن الاستقبال يعمل. */
  inbound: Record<string, { lastAt: string | null }>;
  /** آخر نشر ناجح بمعرّف مزوّد حقيقي (ISO). */
  publish: { lastSuccessAt: string | null };
}

export interface RecoveryGate {
  key: string;
  canClose: boolean;
  /** دليل التعافي عند توفره (نص عربي بلا قيمة سرّية). */
  proof: string | null;
  /** ما ينتظره المهندس قبل الإغلاق — يظهر للمالك بدل إغلاق صامت. */
  waitingFor: string | null;
}

const ISO = (v: string | null | undefined): string | null => {
  if (!v) return null;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const after = (at: string | null, sinceMs: number | null): boolean => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) && sinceMs != null && Number.isFinite(sinceMs) && t > sinceMs;
};
const hours = (ms: number): string => `${Math.max(0, Math.round((ms / 3_600_000) * 10) / 10)} ساعة`;

/**
 * نسخة متحققة بعد رصد الحادثة = الدليل الوحيد المقبول لإغلاق `backup_stale`.
 * (منطق `backupIncidentClosable` نفسه — البوابة لا تكرّر قاعدة ثانية.)
 */
export function backupRecoveryProof(facts: BackupRecoveryFacts, firstSeenMs: number | null): RecoveryGate['proof'] | null {
  if (facts.running) return null;
  const last = ISO(facts.lastSuccessAt);
  if (!last || !facts.lastSuccessVerified) return null;
  if (!after(last, firstSeenMs)) return null;
  if (!['backed_up', 'no_change'].includes(String(facts.lastResultState || ''))) return null;
  return `نسخة سحابية متحققة بعد الرصد (${last}) — الحالة ${facts.lastResultState}`;
}

/**
 * حكم واحد لكل حادثة: هل زوالها من الفحص مدعوم بدليل لاحق للرصد؟
 * المفاتيح غير المدرجة تُغلق بالزوال (لا دليل إضافي متاح)، وتُعلن ذلك صراحةً في `proof`.
 */
export function recoveryGate(key: string, firstSeenAt: string | null, facts: RecoveryFacts): RecoveryGate {
  const firstSeenMs = firstSeenAt ? Date.parse(firstSeenAt) : NaN;
  const since = Number.isFinite(firstSeenMs) ? firstSeenMs : null;
  const base: RecoveryGate = { key, canClose: false, proof: null, waitingFor: null };
  if (key === 'backup_stale') {
    const proof = backupRecoveryProof(facts.backup, since);
    if (proof) return { ...base, canClose: true, proof };
    const waiting = facts.backup.running
      ? 'نسخة قيد التشغيل الآن — لا يُغلق العطل قبل نتيجتها'
      : !facts.backup.lastSuccessVerified
        ? 'لا نسخة متحققة بعد الرصد — يلزم نسخة جديدة مُتحقَّق منها'
        : `آخر نسخة متحققة (${ISO(facts.backup.lastSuccessAt) || 'لا توجد'}) أقدم من وقت رصد الحادثة`;
    return { ...base, waitingFor: waiting };
  }
  if (key.startsWith('cycle_stale:')) {
    const target = key.slice('cycle_stale:'.length);
    const c = facts.cycles[target];
    if (!c) return { ...base, waitingFor: `لا قياس لدورة «${target}» — لا دليل` };
    const status = String(c.lastStatus || '').toUpperCase();
    if (after(ISO(c.lastRunAt), since) && status !== 'FAILED') {
      return { ...base, canClose: true, proof: `الدورة «${target}» أكملت بعد الرصد (${ISO(c.lastRunAt)})${status ? ` — ${status}` : ''}` };
    }
    return { ...base, waitingFor: status === 'FAILED' ? `آخر دورة «${target}» فشلت — يلزم دورة ناجحة بعد الرصد` : `بانتظار دورة «${target}» تكتمل بعد وقت الرصد` };
  }
  if (key === 'persist_failing') {
    const last = ISO(facts.persist.lastSuccessAt);
    if (after(last, since)) return { ...base, canClose: true, proof: `حفظ ناجح بعد الرصد (${last})` };
    return { ...base, waitingFor: 'بانتظار أول حفظ ناجح بعد الرصد' };
  }
  if (key.startsWith('meta_read_failing:')) {
    const platform = key.slice('meta_read_failing:'.length);
    const cycle = facts.cycles.meta;
    if (after(ISO(cycle?.lastRunAt), since)) return { ...base, canClose: true, proof: `دورة قراءة Meta أكملت بعد الرصد (${ISO(cycle?.lastRunAt)})` };
    const inbound = facts.inbound[platform];
    if (after(ISO(inbound?.lastAt), since)) return { ...base, canClose: true, proof: `وارد جديد من ${platform} بعد الرصد (${ISO(inbound?.lastAt)})` };
    return { ...base, waitingFor: `بانتظار دورة قراءة ${platform} أو وارد جديد بعد الرصد` };
  }
  if (key === 'youtube_errors') {
    const cycle = facts.cycles.youtube;
    if (after(ISO(cycle?.lastRunAt), since) && String(cycle?.lastStatus || '').toUpperCase() !== 'FAILED') {
      return { ...base, canClose: true, proof: `دورة يوتيوب أكملت بعد الرصد (${ISO(cycle?.lastRunAt)})` };
    }
    return { ...base, waitingFor: 'بانتظار دورة يوتيوب ناجحة بعد الرصد' };
  }
  if (key.startsWith('publish')) {
    const last = ISO(facts.publish.lastSuccessAt);
    if (after(last, since)) return { ...base, canClose: true, proof: `نشر ناجح بمعرّف مزوّد بعد الرصد (${last})` };
    return { ...base, waitingFor: 'بانتظار نشر ناجح واحد بعد الرصد' };
  }
  if (key.startsWith('defect:')) {
    return { ...base, canClose: true, proof: 'سجل الأعطال يملك دليل إغلاقه (نسخة جديدة/قياس) — لا بوابة ثانية' };
  }
  return { ...base, canClose: true, proof: 'لا دليل إضافي متاح لهذه الحادثة — الإغلاق بالزوال بعد إعادة الفحص' };
}

/** الحوادث التي لا يجوز إغلاقها بعد: يُرجع خريطة المفتاح ← سبب الانتظار. */
export function blockedRecoveryNotes(entries: Array<{ key: string; firstSeenAt: string | null }>, facts: RecoveryFacts): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of entries) {
    const g = recoveryGate(e.key, e.firstSeenAt, facts);
    if (!g.canClose) out[e.key] = g.waitingFor || 'بانتظار دليل تعافٍ';
  }
  return out;
}

/** أدلة الإغلاق المقدَّمة للتصعيدات (تصعيد يُغلق فقط بحادثة زالت + دليل). */
export function clearedEvidenceFromGates(entries: Array<{ key: string; firstSeenAt: string | null }>, facts: RecoveryFacts): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of entries) {
    const g = recoveryGate(e.key, e.firstSeenAt, facts);
    if (g.canClose && g.proof) out[e.key] = g.proof;
  }
  return out;
}

/** نص مختصر لعرض عمر الانتظار في التقرير (لا يخترع زمناً). */
export function waitingAgeText(firstSeenAt: string | null, nowMs: number): string | null {
  const t = firstSeenAt ? Date.parse(firstSeenAt) : NaN;
  if (!Number.isFinite(t)) return null;
  return hours(Math.max(0, nowMs - t));
}
