# Engineer v3 delivery and acceptance

## Section 1: Diagnosis and learning
- [x] Add a conservative, bounded knowledge projection from previously **verified** incidents, without allowing remembered fixes to execute automatically.
- [x] Generate multiple evidence-linked hypotheses (never claim a historical match proves the current cause).
- [x] Connect knowledge to the persisted defect ledger and incident reporting path, with secret filtering, deduplication and owner visibility.
- [x] Add causal correlation of deploys, telemetry and dependent services, with tests on novel incidents (`engine/ops/engineerCorrelation.ts`, `engine/tests/engineer.correlation.test.ts`, `engine/tests/engineer.failure.injection.test.ts`).

## Section 2: Repair and testing
- [x] Introduce isolated branch-based code repair proposals with human review and rollback (proposal + branch name + regression test + verification + rollback; no automatic execution).
- [x] Add failure-injection tests and dependency-aware remediation ordering (`engine/ops/engineerRemediation.ts`, `engine/tests/engineer.remediation.test.ts`, `engine/tests/engineer.failure.injection.test.ts`).
- [x] Enforce full CI and real post-fix verification before closing incidents (existing `verifiedOutcome` guard plus CI suites).

## Section 3: Prevention and reporting
- [x] Expose knowledge and hypotheses in the owner-only engineer room.
- [x] Measure recurrence and repair effectiveness using verified evidence.
- [x] Test owner escalation and post-deployment readiness on the live service (`engine/ops/engineerReadiness.ts`, `engine/tests/engineer.readiness.test.ts`, real-server `engine/tests/engineer.v3.integration.test.ts`, live probe `tools/verify-engineer-v3-live.mjs`).

## Wiring in this increment
- `GET /api/engineer/knowledge` (owner only) returns verified lessons, recurrence and repair effectiveness.
- `GET /api/engineer/diagnosis` now attaches hypotheses built from verified lessons; a historical fix is evidence, never permission to execute.
- Engineer room adds a knowledge tab and shows hypotheses inside each diagnosis card.
- `GET /api/engineer/repair-proposals` (owner only) builds a review-only plan for open developer-owned defects: branch `claude/code-engineer-*`, suspected files, regression test, verification and rollback. `autoExecute` is always `false`, and sensitive paths require explicit owner approval.
- Both routes are included in proactive probes so a broken screen is detected before the owner sees it.

## Safety
No secret changes, production mutations, auto-merge, or paid dependencies. Do not merge before review and required checks.


## Final increment (2026-12-24)

### Diagnosis and correlation
- `engine/ops/engineerCorrelation.ts` correlates an incident only with real evidence: a deploy inside a 6-hour window, an abnormal telemetry signal inside a 1-hour window, or a declared dependent service that is `down`/`degraded`.
- Every hypothesis is at most `suspected`, carries a visible score and sanitized evidence, and sets `safeToAutoApply: false`. With no evidence the incident is declared `novel` with an `unknown` hypothesis; no root cause is invented.
- `GET /api/engineer/correlation` (owner only) returns the deploy timeline, live telemetry signals, service dependency graph and per-incident hypotheses. It is in `PROBE_ROUTES` and the engineer room.

### Repair creation and testing
- `engine/ops/engineerRemediation.ts` builds a deterministic topological plan. Cycles, missing dependencies, and tasks gated by an owner action or a developer fix are blocked with an explicit reason; dependent tasks do not run around the gate. `autoExecute` is always `false`.
- `engine/ops/engineerRepairProposal.ts` proposals now include `failureInjection` (four concrete fault scenarios), `recurrenceGuard`, `verificationLayers`, and `dependsOnServices`, while remaining review-only.
- `GET /api/engineer/remediation-plan` (owner only) exposes the ordered executable steps, gates and blocked items.

### Operation, readiness and owner escalation
- `engine/ops/engineerReadiness.ts` requires a fresh probe round on the same version, healthy persistence, no new critical defect, and reports owner escalations. A missing or stale round yields `unknown`; `canCloseDeployIncident` is true only for `ready`.
- Owner escalations are resolved only with non-empty cleared evidence. Duplicates collapse, stale items (7 days) and reminder-due items (3 days) are reported separately.
- `GET /api/engineer/readiness` (owner only) and the engineer room tab “الجاهزية والارتباط” expose the verdict, blockers, warnings, evidence, and owner escalation state.

### Verification
- `test:engineer-correlation`, `test:engineer-remediation`, `test:engineer-readiness`, `test:engineer-failure-injection`, and `test:engineer-v3-integration` (real server: 401 without session, 403 for staff, 200 for owner).
- `verify:engineer-v3-live` checks `/healthz`, `/api/health`, expected commit, and that the three owner routes are protected (401, not 404) after deployment.
- CI: `.github/workflows/engineer-v3-final.yml`. Final-audit guards: `engineer-correlation-wired`, `engineer-remediation-wired`, `engineer-readiness-wired`, `engineer-v3-live-verifier`.

### Safety
No secret changes, no schema changes, no automatic execution, no auto-merge. Sensitive paths remain owner-gated. Only free-tier services are used.
