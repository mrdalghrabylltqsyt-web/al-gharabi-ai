import assert from 'node:assert/strict';
import { emptyEngineerState } from '../ops/siteEngineer';
import { diagnoseIncident } from '../ops/engineerDiagnosis';
import { engineerDiagnosisReports, engineerDiagnosisSummaryAr } from '../ops/engineerReport';

const state = emptyEngineerState();
assert.equal(engineerDiagnosisReports(state).length, 0);

const diagnosis = diagnoseIncident({ key: 'storage_down', kind: 'storage_down', module: 'storage', severity: 'critical', title: 'فشل', evidence: ['database unavailable'], needsOwner: 'تحقق من الاتصال' });
state.incidents.storage_down = { attempts: 0, lastAttemptAt: null, escalatedAt: null, firstSeenAt: Date.now(), title: 'قاعدة البيانات', diagnosis };
let reports = engineerDiagnosisReports(state);
assert.equal(reports.length, 1);
assert.equal(reports[0].status, 'escalated');
assert.equal(reports[0].verificationEvidence, null);
assert.ok(engineerDiagnosisSummaryAr(state).includes('بانتظار المالك'));

// تقرير «resolved» بلا دليل تحقق لا يُعلن نجاحاً.
state.reports.push({ id: 'r1', incidentKey: 'storage_down', kind: 'storage_down', module: 'storage', severity: 'critical', title: 'قاعدة البيانات', evidence: [], attempt: 1, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), durationMs: 1, status: 'resolved', steps: [], verification: '', summary: '', nextAction: null, diagnosis, verificationResult: '' });
reports = engineerDiagnosisReports(state);
assert.equal(reports[0].status, 'escalated');
assert.equal(reports[0].verificationEvidence, null);

// تقرير resolved بدليل تحقق حقيقي ⇒ verified_resolved (ويبقى بعد حذف الحادثة من الذاكرة).
state.reports.unshift({ id: 'r2', incidentKey: 'storage_down', kind: 'storage_down', module: 'storage', severity: 'critical', title: 'قاعدة البيانات', evidence: [], attempt: 1, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), durationMs: 1, status: 'resolved', steps: [], verification: 'قراءة وكتابة ناجحة', summary: '', nextAction: null, diagnosis, verificationResult: 'قراءة وكتابة ناجحة' });
delete state.incidents.storage_down;
reports = engineerDiagnosisReports(state);
assert.equal(reports.length, 1);
assert.equal(reports[0].status, 'verified_resolved');
assert.equal(reports[0].verificationEvidence, 'قراءة وكتابة ناجحة');
assert.ok(engineerDiagnosisSummaryAr(state).includes('تحقّق زواله بدليل'));
console.log('engineer report guard: passed');
