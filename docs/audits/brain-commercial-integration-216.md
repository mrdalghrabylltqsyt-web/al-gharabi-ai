# Issue #216: Commercial integration evidence checkpoint

## Objective
One central brain, five advisory roles and one governed digital employee serving the measurable objective of increasing showroom **net profit**, not merely posts or engagement.

## Confirmed by source inspection
- `engine/brain/mandate.ts` centralizes decision authority and delegates advisors, engineer, employee, publishing and governance.
- The existing `MandateLiveInput` contains engineer, employee, publishing and approvals, but no direct commercial profit, stock, verified price or collection indicators. This is a gap in that mandate's live-priority contract, **not proof** that other commercial paths are disconnected.
- Commercial modules already exist: `campaignAttribution.ts`, `commercialSales.ts`, `profitAccounting.ts`, `verifiedCohort.ts` and others. Do not rebuild them.
- Brain market, timing and learning directories already exist. Their live connections have not been proven by this checkpoint.

## Implemented in this branch
`engine/brain/commercialJourney.ts` provides a pure, fail-closed, stage-by-stage evidence contract for product, inventory, pricing, draft, approval, publishing, engagement, lead, sale, profit and learning. A missing source, an image-only assertion or unverified profit cannot be marked ready. The contract makes **no external calls** and does not change production data.

## Not yet implemented / do not claim success
- The contract is **not yet wired** to live endpoints or the mandate priority engine.
- A live stock/price/specification source has not been established from this review.
- No end-to-end photo-to-published-post-to-sale-to-profit test has run.
- Provider publication and customer interactions require permissions and real provider evidence.
- No production financial reconciliation has been performed.

## Required acceptance
An isolated end-to-end scenario must prove product identity and specification provenance, stock/price freshness, owner approval, provider post IDs, comment/message-to-lead mapping, sale attribution evidence, financial net profit reconciliation and feedback to learning/timing. Report unavailable steps as BLOCKED, not PASS. No paid services, no secret changes, no production writes.

---

## Batch update (2026-12-26): what is now wired and proven

| Link | Status | Evidence |
|---|---|---|
| Records → brain commercial signals (revenue, cost, expenses, gross/net profit, stock, price approval, campaign finance, attribution split) | **CONNECTED + TESTED** | `engine/brain/commercialSignals.ts`, `GET /api/agent/brain/commercial-signals`, `test:commercial-signals` (32 checks) |
| Signals → central-brain priorities (`MandateLiveInput.commercial`) | **CONNECTED + TESTED** | `engine/brain/mandate.ts` (`derivePriorities`), same test group |
| Journey evidence (11 stages) → owner verdict endpoint | **CONNECTED + TESTED** | `engine/brain/journeyEvidence.ts` + `commercialJourney.ts`, `GET /api/agent/brain/commercial-journey`, `test:commercial-journey-wiring` (32) and `test:commercial-journey-server` (41, real server, read-only proven) |
| Owner photo → registered product + recorded facts (no invention) | **CONNECTED + TESTED** | `engine/social/productPhotoIntake.ts`, `POST /api/social/product-photo-intake` |
| Campaign outcomes → profit-first comparison + learning events + timing sample rule | **CONNECTED + TESTED** | `engine/brain/learning/campaignOutcomes.ts`, `GET /api/agent/brain/campaign-outcomes`, `test:campaign-outcomes` (19) |
| Patrol detects journey/profit/price gaps | **CONNECTED + TESTED** | `engine/ops/engineerPatrol.ts` checks `customers.journey`, `products.pricing`, `agents.profit`; `test:engineer-guardian` (117), `test:site-engineer` (96) |
| Brain view surfaces signals, journey verdict and campaign outcomes | **CONNECTED** | `src/components/agent/CentralBrainCognitionPanel.tsx` (read-only cards) |
| Photo → published post → live comment → sale with real provider IDs in production | **BLOCKED (owner session)** | Requires connected provider accounts, owner approval click and real customer traffic. Not claimed as PASS. |
| Production financial reconciliation with showroom books | **BLOCKED (owner session)** | Explicit `assurance.matchedWithShowroomBooks: false` in the legacy-exclusions audit; needs owner books session. |

Net profit is `null` unless every sale has a recorded device cost **and** the month has a recorded expense. Sales value is never labelled profit, and engagement is never treated as a sale.
