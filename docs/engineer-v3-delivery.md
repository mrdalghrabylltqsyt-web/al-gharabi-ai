# Engineer v3 delivery and acceptance

## Section 1: Diagnosis and learning
- [x] Add a conservative, bounded knowledge projection from previously **verified** incidents, without allowing remembered fixes to execute automatically.
- [x] Generate multiple evidence-linked hypotheses (never claim a historical match proves the current cause).
- [ ] Connect knowledge to the persisted defect ledger and incident reporting path, with secret filtering, deduplication and owner visibility.
- [ ] Add causal correlation of deploys, telemetry and dependent services, with tests on novel incidents.

## Section 2: Repair and testing
- [ ] Introduce isolated branch-based code repair proposals with human review and rollback.
- [ ] Add failure-injection tests and dependency-aware remediation ordering.
- [ ] Enforce full CI and real post-fix verification before closing incidents.

## Section 3: Prevention and reporting
- [ ] Expose knowledge and hypotheses in the owner-only engineer room.
- [ ] Measure recurrence and repair effectiveness using verified evidence.
- [ ] Test owner escalation and post-deployment readiness on the live service.

## Safety
No secret changes, production mutations, auto-merge, or paid dependencies. This PR is the first tested module, not a claim that all three sections are complete. Do not merge before review and required checks.
