/** Evidence-based commercial journey contract. No external action or invented commercial data. */
export type JourneyStage = 'product' | 'inventory' | 'pricing' | 'draft' | 'approval' | 'publishing' | 'engagement' | 'lead' | 'sale' | 'profit' | 'learning';
export type JourneyEvidence = { available: boolean; verified: boolean; sourceId?: string | null; reason?: string | null };
export type JourneySnapshot = Partial<Record<JourneyStage, JourneyEvidence>>;
export type JourneyVerdict = 'blocked' | 'unverified' | 'ready';
export interface JourneyAssessment {
  verdict: JourneyVerdict;
  stages: Record<JourneyStage, { verdict: JourneyVerdict; sourceId: string | null; reason: string }>;
  blockers: JourneyStage[];
  unverified: JourneyStage[];
  /** Never a claim of financial profit. */
  verifiedEndToEnd: boolean;
}
export const JOURNEY_STAGES: readonly JourneyStage[] = Object.freeze([
  'product', 'inventory', 'pricing', 'draft', 'approval', 'publishing',
  'engagement', 'lead', 'sale', 'profit', 'learning',
]);
/**
 * Pure fail-closed assessment. Missing data cannot become success. A product image
 * alone cannot prove stock, specifications, price, sales or actual profit.
 */
export function assessCommercialJourney(snapshot: JourneySnapshot = {}): JourneyAssessment {
  const stages = {} as JourneyAssessment['stages'];
  const blockers: JourneyStage[] = [];
  const unverified: JourneyStage[] = [];
  for (const stage of JOURNEY_STAGES) {
    const item = snapshot[stage];
    const sourceId = typeof item?.sourceId === 'string' && item.sourceId.trim() ? item.sourceId.trim() : null;
    const verdict: JourneyVerdict = item?.available !== true ? 'blocked' : item.verified === true && sourceId ? 'ready' : 'unverified';
    if (verdict === 'blocked') blockers.push(stage);
    if (verdict === 'unverified') unverified.push(stage);
    stages[stage] = {
      verdict,
      sourceId,
      reason: verdict === 'ready' ? 'evidence_present' : (item?.reason?.trim() || (verdict === 'blocked' ? 'missing_or_unavailable' : 'evidence_not_verified')),
    };
  }
  const verdict: JourneyVerdict = blockers.length ? 'blocked' : unverified.length ? 'unverified' : 'ready';
  return { verdict, stages, blockers, unverified, verifiedEndToEnd: verdict === 'ready' };
}
