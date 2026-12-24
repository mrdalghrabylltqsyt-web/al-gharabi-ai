# Engineer v3 delivery and acceptance

## Section 1: Diagnosis and learning
- [x] Add a conservative, bounded knowledge projection from previously **verified** incidents, without allowing remembered fixes to execute automatically.
- [x] Generate multiple evidence-linked hypotheses (never claim a historical match proves the current cause).
- [x] Connect knowledge to the persisted defect ledger and incident reporting path, with secret filtering, deduplication and owner visibility.
- [ ] Add causal correlation of deploys, telemetry and dependent services, with tests on novel incidents.

## Section 2: Repair and testing
- [x] Introduce isolated branch-based code repair proposals with human review and rollback (proposal + branch name + regression test + verification + rollback; no automatic execution).
- [ ] Add failure-injection tests and dependency-aware remediation ordering.
- [x] Enforce full CI and real post-fix verification before closing incidents (existing `verifiedOutcome` guard plus CI suites).

## Section 3: Prevention and reporting
- [x] Expose knowledge and hypotheses in the owner-only engineer room.
- [x] Measure recurrence and repair effectiveness using verified evidence.
- [ ] Test owner escalation and post-deployment readiness on the live service.

## Wiring in this increment
- `GET /api/engineer/knowledge` (owner only) returns verified lessons, recurrence and repair effectiveness.
- `GET /api/engineer/diagnosis` now attaches hypotheses built from verified lessons; a historical fix is evidence, never permission to execute.
- Engineer room adds a knowledge tab and shows hypotheses inside each diagnosis card.
- `GET /api/engineer/repair-proposals` (owner only) builds a review-only plan for open developer-owned defects: branch `claude/code-engineer-*`, suspected files, regression test, verification and rollback. `autoExecute` is always `false`, and sensitive paths require explicit owner approval.
- Both routes are included in proactive probes so a broken screen is detected before the owner sees it.

## Safety
No secret changes, production mutations, auto-merge, or paid dependencies. Do not merge before review and required checks.
