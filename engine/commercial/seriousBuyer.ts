/**
 * «زبون جاد» — إشارة تسليم للمالك، لا وعد بيع.
 *
 * لماذا: تنبيه المالك كان يُطلق لكل مسودة رد، فيختلط المدح بسؤال الشراء ولا يعرف
 * المالك من يستحق مكالمة الآن. هذه الوحدة تحكم على **إشارات مسجّلة فعلاً** في
 * الـlead (نص العميل، مرحلته، عدد تفاعلاته، اقتراح الصفقة المعلّق) وتعطي درجة
 * وأسباباً ورمز بصمة يمنع تكرار التنبيه بلا تغيّر.
 *
 * لا تخترع نية: «جاد» تعني «طلب سعر/قسط أو تفاوض أو نية شراء صريحة مع تكرار
 * التفاعل» — وقد يرفض بعد ذلك. لا تُعلن بيعاً ولا تقرر نيابة عن المالك.
 *
 * منطق صافٍ: لا شبكة، لا سرّ، ولا ساعة حقيقية.
 */

import { classifyComment } from '../social/comments';
import { hasBuyingSignal, requestsNegotiation, type CommercialLeadStage } from './commercialBrain';

export type SeriousBuyerLevel = 'hot' | 'warm' | 'not_yet';

export interface SeriousBuyerLeadView {
  id?: string | null;
  key?: string | null;
  platform?: string | null;
  stage?: CommercialLeadStage | string | null;
  touches?: number | null;
  lastCustomerText?: string | null;
  qualifiedQuestion?: boolean | null;
  archived?: boolean | null;
  pendingProposal?: { status?: string | null } | null;
  escalationReason?: string | null;
  interestedProductId?: string | null;
  interestedProductName?: string | null;
  customerName?: string | null;
}

export interface SeriousBuyerVerdict {
  serious: boolean;
  level: SeriousBuyerLevel;
  score: number;
  reasonsAr: string[];
  evidenceCodes: string[];
  /** إجراء المالك الدقيق عند الجدية. */
  handoffAr: string | null;
  /** بصمة مستقرة: تنبيه واحد لكل تغيّر إشارة. */
  fingerprint: string;
}

const clamp = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

/** يحكم على lead واحد. حتمي بالكامل. */
export function assessSeriousBuyer(lead: SeriousBuyerLeadView): SeriousBuyerVerdict {
  const reasons: string[] = [];
  const codes: string[] = [];
  const text = String(lead.lastCustomerText || '').trim();
  const cls = text ? classifyComment(text) : null;
  const touches = Number.isFinite(Number(lead.touches)) ? Number(lead.touches) : 0;
  const stage = String(lead.stage || '');
  const archived = lead.archived === true;
  const fingerprintBase = `${String(lead.id || lead.key || 'lead')}`;

  if (archived) {
    return {
      serious: false, level: 'not_yet', score: 0,
      reasonsAr: ['العميل مؤرشف (تفاعل غير تجاري).'], evidenceCodes: ['archived'],
      handoffAr: null, fingerprint: `${fingerprintBase}:archived`,
    };
  }

  const negotiation = requestsNegotiation(text);
  const buying = hasBuyingSignal(cls, text);
  const proposalPending = String(lead.pendingProposal?.status || '') === 'pending';
  let score = 0;

  if (negotiation) { score += 40; reasons.push('طلب تفاوض صريح في آخر رسالة.'); codes.push('negotiation'); }
  if (buying) { score += 35; reasons.push('إشارة نية شراء/حجز في نص العميل.'); codes.push('buying_signal'); }
  if (stage === 'PROPOSAL_PENDING') { score += 25; reasons.push('اقتراح صفقة معلّق بانتظار قرار المالك.'); codes.push('proposal_pending'); }
  else if (stage === 'NEGOTIATING') { score += 20; reasons.push('العميل في مرحلة تفاوض.'); codes.push('stage_negotiating'); }
  else if (stage === 'QUALIFIED') { score += 15; reasons.push('العميل مؤهل بسؤال شراء حقيقي.'); codes.push('stage_qualified'); }

  if (proposalPending) { score += 10; codes.push('proposal_record'); }
  if (touches >= 2) { score += 10; reasons.push(`تفاعل متكرر (${touches} مرات).`); codes.push('repeat_touch'); }
  if (touches >= 3) { score += 5; codes.push('high_touch'); }
  if (cls && (cls.topic === 'price' || cls.topic === 'installment' || cls.topic === 'installment_terms')) {
    score += 10; reasons.push('سأل عن السعر/القسط/شروط التقسيط.'); codes.push('price_or_installment');
  }
  if (lead.qualifiedQuestion === true) { codes.push('qualified_question'); }

  const decisive = negotiation || buying || stage === 'NEGOTIATING' || stage === 'PROPOSAL_PENDING';
  const level: SeriousBuyerLevel = decisive && score >= 60 ? 'hot' : (score >= 40 ? 'warm' : 'not_yet');
  const serious = level === 'hot';
  const product = lead.interestedProductName ? ` — المنتج: ${lead.interestedProductName}` : '';
  const handoffAr = serious
    ? `اتصل بالزبون الآن عبر ${lead.platform || 'المنصة'}${product}. المسودة جاهزة للموافقة، والاقتراح (إن وُجد) بانتظار تأكيدك قبل أي التزام.`
    : null;

  return {
    serious,
    level,
    score: clamp(score),
    reasonsAr: reasons.length ? reasons : ['لا إشارة شراء صريحة بعد.'],
    evidenceCodes: [...new Set(codes)],
    handoffAr,
    fingerprint: `${fingerprintBase}:${level}:${[...new Set(codes)].sort().join('+') || 'none'}`,
  };
}
