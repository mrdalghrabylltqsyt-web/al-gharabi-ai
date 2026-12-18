/**
 * دورة الإصلاح (2026-12-18): تشخيص الجذر ← إصلاح آمن ← تحقق حقيقي ← إغلاق التصعيد.
 * يثبت هذا الاختبار:
 *  1. تصنيف عطل Drive كإعداد بيد المالك (لا إعادة محاولة بلا نهاية) واستخراج السبب الجذري.
 *  2. الإصلاح الآمن فقط (إعادة محاولة/إعادة تشغيل/تنظيف/تحقق/تصحيح) + سقف المحاولات والتباعد.
 *  3. لا إغلاق بلا تحقق؛ والتصعيد للمالك مرة واحدة برابط جاهز (Drive/رمز/مخطط/إعدادات).
 *  4. تصنيف التصعيدات والإشعارات المتراكمة وإغلاق المكرر/الزوال فقط.
 *  5. ربط الخادم ومسار النسخ بهذه الدورة (بلا 500 لعطل تفويض معروف).
 */
import fs from 'node:fs';
import path from 'node:path';
import { classifyFailure, repairPlanFor, recordRepair, recordFailure, emptyLedger } from '../ops/defectLedger';
import {
  buildRepairCycle, canAttempt, recordAttempt, recordVerification, closeVerifiedGone, markOwner,
  ownerNeedFor, escalateOwnerOnce, clearOwnerEscalation, pruneRepairState, triageEscalations,
  triageNotifications, summarizeRepairCycles, isSafeRepairAction, REPAIR_CYCLE_POLICY, type RepairCycle,
} from '../ops/repairCycle';
import { decideAutoBackupRun, backupOwnerAction, isOwnerActionableBackupFailure } from '../../engine/dr/autoBackup';
import { normalizeEngineerState, emptyEngineerState } from '../ops/siteEngineer';

let passed = 0;
const failures: string[] = [];
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
function check(name: string, cond: boolean, detail = '') { if (cond) passed += 1; else failures.push(`${name}${detail ? ` — ${detail}` : ''}`); }

const NOW = Date.parse('2026-12-18T08:00:00.000Z');
const line = '[dr-backup] outcome=failed state=failed trigger=scheduled decision=retry_after_failure reason=drive_reauth_required ms=4321';

// 1) تصنيف العطل والسبب الجذري
{
  const ledger = emptyLedger();
  const res = recordFailure(ledger, { source: 'log', text: line } as any, { nowMs: NOW, version: 'v1' });
  const c = res?.group;
  check('drive reauth classified', Boolean(c), 'لا تصنيف');
  check('drive reauth kind=config', c?.kind === 'config', c?.kind);
  check('drive reauth owner=owner', c?.owner === 'owner', c?.owner);
  check('drive reauth rule', c?.rule === 'backup-reauth', c?.rule);
  const plan = repairPlanFor(c!);
  check('drive reauth plan owner (no auto retry)', plan.action === 'owner', plan.action);
}

// 2) دورة عطل Drive: سبب جذري صريح + إجراء المالك + رابط جاهز
{
  const g = { rule: 'backup-reauth', diagnosis: 'رفض Google رمز التجديد', samples: [line], title: 'النسخة الاحتياطية متوقفة' } as any;
  const cycle = buildRepairCycle({ key: 'defect:abc', fp: 'abc', title: g.title, rule: g.rule, diagnosis: g.diagnosis, evidence: g.samples, plan: { action: 'owner', instructions: 'أعد الربط' } }, NOW);
  check('cycle root cause names invalid_grant', /invalid_grant/.test(cycle.rootCause.summary), cycle.rootCause.summary);
  check('cycle action owner', cycle.action === 'owner' && cycle.safe === false, cycle.action);
  check('cycle owner need drive', cycle.outcome === 'owner');
  const need = ownerNeedFor({ rule: g.rule, title: g.title, diagnosis: g.diagnosis, evidence: g.samples, plan: { action: 'owner', instructions: 'أعد الربط' } });
  check('owner need code drive_reauth_required', need?.code === 'drive_reauth_required', need?.code);
  check('owner need ready link cloud_backup', need?.link === 'cloud_backup', need?.link);
  check('owner need says one-click', /بنقرة واحدة/.test(need?.linkLabel || ''), need?.linkLabel);
}

// 3) الإصلاح الآمن: إعادة محاولة بسقف وتباعد متدرّج، ولا محاولة قبل موعدها
{
  const cycle = buildRepairCycle({ key: 'defect:http', fp: 'http', title: 'طلب فشل', rule: 'http:GET:/api/x:500', diagnosis: 'انهيار داخلي', evidence: ['500'], plan: { action: 'replay_route', path: '/api/x' } }, NOW);
  check('safe retry classified', cycle.action === 'retry_operation' && cycle.safe === true && isSafeRepairAction(cycle.action), cycle.action);
  check('first attempt allowed', canAttempt(cycle, NOW).ok === true);
  recordAttempt(cycle, NOW);
  check('attempt counted', cycle.attempts === 1, String(cycle.attempts));
  check('backoff 2m', Date.parse(cycle.nextAttemptAt || '') - NOW === REPAIR_CYCLE_POLICY.backoffMs[0], cycle.nextAttemptAt || '');
  check('blocked before backoff', canAttempt(cycle, NOW + 60000).ok === false);
  check('allowed after backoff', canAttempt(cycle, NOW + 2 * 60000).ok === true);
  recordAttempt(cycle, NOW + 2 * 60000);
  check('second backoff 10m', Date.parse(cycle.nextAttemptAt || '') - (NOW + 2 * 60000) === REPAIR_CYCLE_POLICY.backoffMs[1], cycle.nextAttemptAt || '');
  recordAttempt(cycle, NOW + 12 * 60000);
  check('max attempts => failed, no next', cycle.attempts === 3 && cycle.outcome === 'failed' && cycle.nextAttemptAt === null, cycle.outcome);
  check('failed cannot retry', canAttempt(cycle, NOW + 99999999).ok === false);
}

// 3ب) لا تكرار أعمى: فشل الإجراء نفسه مرتين ⇒ تصعيد بالسبب الجذري، لا محاولة ثالثة.
{
  const cycle = buildRepairCycle({ key: 'defect:repeat', fp: 'repeat', title: 'طلب فشل', rule: 'http:GET:/api/x:500', diagnosis: 'خطأ داخلي متكرر', evidence: ['500'], plan: { action: 'replay_route', path: '/api/x' } }, NOW);
  recordAttempt(cycle, NOW);
  recordVerification(cycle, { ok: false, method: 'live_check', detail: 'ما زال 500' }, NOW + 1000);
  check('★ فشل واحد يبقي الدورة مفتوحة (محاولة ثانية مسموحة)', cycle.outcome === 'pending' && cycle.attempts === 1, cycle.outcome);
  recordAttempt(cycle, NOW + 2 * 60000);
  recordVerification(cycle, { ok: false, method: 'live_check', detail: 'ما زال 500 بعد إعادة الطلب' }, NOW + 2 * 60000 + 1000);
  check('★ فشل الإجراء نفسه مرتين ⇒ failed بلا محاولة ثالثة', cycle.outcome === 'failed' && cycle.attempts === 2 && cycle.nextAttemptAt === null, `${cycle.outcome}/${cycle.attempts}`);
  check('★ لا محاولة ثالثة مطابقة بعد الفشلين', canAttempt(cycle, NOW + 99999999).ok === false);
  check('★ حد التكرار المطابق = 2', REPAIR_CYCLE_POLICY.maxIdenticalAttempts === 2);
  check('★ التصعيد يذكر تكرار الإجراء والسبب الجذري', read('server.ts').includes('تكرر الإجراء «${cycle.actionDetail}» ${mem.attempts} مرات بلا أثر') && read('server.ts').includes('السبب الجذري: ${cycle.rootCause.summary}'));
}

// 4) لا إغلاق بلا تحقق: النجاح يُغلق بالدليل، والفشل لا يغلق
{
  const cycle = buildRepairCycle({ key: 'k', title: 'ت', rule: 'cycle:watch', diagnosis: 'د', evidence: [], plan: { action: 'verify_server', path: '/api/health' }, incidentKind: 'cycle_stale' }, NOW);
  check('restart_internal safe', cycle.action === 'restart_internal' && cycle.safe === true, cycle.action);
  recordAttempt(cycle, NOW);
  recordVerification(cycle, { ok: false, method: 'live_check', detail: 'ما زال متوقفاً' }, NOW + 1000);
  check('failed verification keeps pending', cycle.outcome === 'pending', cycle.outcome);
  check('failure stored as evidence', cycle.verification?.ok === false && /متوقف/.test(cycle.verification?.detail || ''));
  recordVerification(cycle, { ok: true, method: 'live_check', detail: 'دورة جديدة اكتملت' }, NOW + 2000);
  check('verified success closes', cycle.outcome === 'fixed' && cycle.verification?.ok === true, cycle.outcome);
  check('fixed not retried', canAttempt(cycle, NOW + 5000).ok === false);
  const gone = buildRepairCycle({ key: 'g', title: 'ز', rule: 'defect_fix', diagnosis: 'د', evidence: [], plan: { action: 'verify_server', path: '/api/health' } }, NOW);
  closeVerifiedGone(gone, 'لم يعد يظهر', NOW + 3000);
  check('verified gone closure method', gone.outcome === 'fixed' && gone.verification?.method === 'recheck_absent', gone.verification?.method);
}

// 5) التصعيد للمالك مرة واحدة فقط (ولا تكرار حتى مع restart)
{
  const map: Record<string, any> = {};
  const need = ownerNeedFor({ rule: 'backup-reauth', title: 'نسخة', diagnosis: 'invalid_grant', evidence: [], plan: { action: 'owner', instructions: 'أعد الربط' } })!;
  const first = escalateOwnerOnce(map, { key: 'defect:x', title: 'نسخة', need }, NOW);
  check('first escalation sends', first.send === true && first.duplicate === false);
  const second = escalateOwnerOnce(map, { key: 'defect:x', title: 'نسخة', need }, NOW + 3600000);
  check('second escalation suppressed', second.send === false && second.duplicate === true);
  const changedNeed = escalateOwnerOnce(map, { key: 'defect:x', title: 'نسخة', need: { ...need, code: 'db_schema_change' } }, NOW + 3700000);
  check('★ الحادثة نفسها لا تُصعَّد مرتين ولو تغيّر كود الحاجة', changedNeed.send === false && changedNeed.duplicate === true);
  const other = escalateOwnerOnce(map, { key: 'defect:y', title: 'نسخة أخرى', need }, NOW + 3600000);
  check('different incident sends once', other.send === true);
  clearOwnerEscalation(map, 'defect:x');
  const afterClear = escalateOwnerOnce(map, { key: 'defect:x', title: 'نسخة', need }, NOW + 7200000);
  check('after cause cleared can send again', afterClear.send === true);
  const unreadMap: Record<string, any> = {};
  const unread = escalateOwnerOnce(unreadMap, { key: 'defect:z', title: 'نسخة', need }, NOW, { hasUnread: () => true });
  check('unread existing alert suppresses duplicate', unread.send === false && unread.duplicate === true);
  const ttlMap: Record<string, any> = {};
  escalateOwnerOnce(ttlMap, { key: 'defect:t', title: 'نسخة', need }, NOW);
  const afterTtl = escalateOwnerOnce(ttlMap, { key: 'defect:t', title: 'نسخة', need }, NOW + REPAIR_CYCLE_POLICY.ownerEscalationTtlMs + 1);
  check('after TTL reminds once', afterTtl.send === true);
}

// 6) ما يحتاج المالك: مخطط القاعدة وإعدادات Render/المنصة
{
  const schema = ownerNeedFor({ rule: 'http:POST:/api/db:500', title: 'فشل', diagnosis: 'ALTER TABLE failed: column missing', evidence: [], plan: { action: 'owner', instructions: 'وافق' } });
  check('schema change => owner', schema?.code === 'db_schema_change', schema?.code);
  const settings = ownerNeedFor({ rule: 'http:GET:/api/x:500', title: 'Render environment variable missing', diagnosis: 'CLIENT_ID not set', evidence: [], plan: { action: 'owner', instructions: 'راجع Render' } });
  check('render settings => owner', settings?.code === 'platform_settings', settings?.code);
  const token = ownerNeedFor({ rule: 'refresh:youtube', title: 'رمز يوتيوب', diagnosis: 'invalid_grant', evidence: [], plan: { action: 'owner', instructions: 'أعد الربط' } });
  check('platform token => owner with link', token?.code === 'platform_token_expired' && token?.link === 'platform_connections', token?.code);
}

// 7) تصنيف التصعيدات: 4 مفتوحة، المكرر فقط يُغلق
{
  const rows = [
    { id: 'e1', externalId: 'c1', platform: 'facebook', reason: 'complaint', state: 'PENDING', createdAt: '2026-12-18T00:00:00Z' },
    { id: 'e2', externalId: 'c1', platform: 'facebook', reason: 'complaint', state: 'PENDING', createdAt: '2026-12-18T01:00:00Z' },
    { id: 'e3', externalId: 'c2', platform: 'instagram', reason: 'price_unverified', state: 'OPEN', createdAt: '2026-12-18T02:00:00Z' },
    { id: 'e4', externalId: null, platform: 'telegram', reason: 'sensitive', state: 'PENDING', createdAt: '2026-12-18T03:00:00Z' },
  ];
  const t = triageEscalations(rows, NOW);
  check('4 open classified', t.open === 4, String(t.open));
  check('only duplicate externalId closed', t.duplicateIds.length === 1 && t.duplicateIds[0] === 'e2', t.duplicateIds.join(','));
  check('genuine stay owner', t.rows.filter((r) => r.owner === 'owner').length === 3, String(t.rows.filter((r) => r.owner === 'owner').length));
  check('byReason counts', t.byReason.complaint === 2 && t.byReason.price_unverified === 1 && t.byReason.sensitive === 1, JSON.stringify(t.byReason));
}

// 8) تصنيف الإشعارات: زال سببه يُغلق، المكرر يُغلق، الحرج القائم يبقى
{
  const rows = [
    { id: 'n1', type: 'youtube_reauth_needed', title: 'أعد ربط يوتيوب', severity: 'critical', read: false, createdAt: '2026-12-17T00:00:00Z' },
    { id: 'n2', type: 'engineer_escalation', title: 'المهندس يحتاجك', severity: 'warning', read: false, createdAt: '2026-12-18T00:00:00Z' },
    { id: 'n3', type: 'engineer_escalation', title: 'المهندس يحتاجك', severity: 'warning', read: false, createdAt: '2026-12-18T01:00:00Z' },
    { id: 'n4', type: 'engineer_escalation', title: 'عطل قائم', severity: 'critical', read: false, createdAt: '2026-12-18T02:00:00Z' },
  ];
  const t = triageNotifications(rows, (n) => n.id === 'n1', NOW);
  check('unread counted', t.unread === 4, String(t.unread));
  check('cleared cause closed', t.verifiedClearIds.length === 1 && t.verifiedClearIds[0] === 'n1');
  check('older duplicate notification closed (newest kept)', t.duplicateIds.length === 1 && t.duplicateIds[0] === 'n2', t.duplicateIds.join(','));
  check('live critical stays owner', t.rows.find((r) => r.id === 'n4')?.owner === 'owner');
}

// 9) الحالة المحفوظة: الدورات والتصعيدات تصمد، والتالف يُسقَط
{
  const cycle = buildRepairCycle({ key: 'defect:k', title: 'عطل', rule: 'backup-reauth', diagnosis: 'invalid_grant', evidence: [], plan: { action: 'owner', instructions: 'أعد الربط' } }, NOW);
  const need = ownerNeedFor({ rule: 'backup-reauth', title: 'عطل', diagnosis: 'invalid_grant', evidence: [], plan: { action: 'owner', instructions: 'أعد الربط' } })!;
  markOwner(cycle, need, NOW);
  const st = normalizeEngineerState({ repairCycles: { 'defect:k': cycle, bad: { title: 5 } }, ownerEscalations: { 'defect:k': { ...need, at: new Date(NOW).toISOString(), key: 'defect:k', title: 'عطل' } } });
  check('cycle persisted', st.repairCycles['defect:k']?.rootCause?.summary?.includes('invalid_grant'), JSON.stringify(st.repairCycles['defect:k']?.rootCause));
  check('bad cycle dropped', !st.repairCycles.bad);
  check('owner escalation persisted', st.ownerEscalations['defect:k']?.code === 'drive_reauth_required');
  const summary = summarizeRepairCycles(st.repairCycles, NOW);
  check('summary counts owner', summary.owner === 1 && summary.total === 1, JSON.stringify(summary));
  const old = { repairCycles: { old: { ...cycle, updatedAt: new Date(NOW - 40 * 86400000).toISOString() } }, ownerEscalations: {} } as any;
  pruneRepairState(old, NOW);
  check('old cycle pruned', !old.repairCycles.old);
}

// 10) النسخ: عطل تفويض معروف يوقف إعادة المحاولة المجدولة حتى يتغيّر الرمز
{
  check('reauth code owner-actionable', isOwnerActionableBackupFailure('drive_reauth_required'));
  check('generic code not owner-actionable', !isOwnerActionableBackupFailure('network_error'));
  const action = backupOwnerAction('drive_reauth_required')!;
  check('backup owner action link', action.link === 'cloud_backup' && action.nextAction === 'reauthorize_drive', JSON.stringify(action));
  const state = { lastRunAt: new Date(NOW - 3600000).toISOString(), lastRunResult: 'failed', lastError: 'drive_reauth_required', lastFailureTokenFingerprint: 'fp-1' };
  const same = decideAutoBackupRun({ state, nowMs: NOW, intervalMs: 6 * 3600000, trigger: 'scheduled', pressureDefer: false, tokenFingerprint: 'fp-1' });
  check('scheduled retry paused for owner action', same.run === false && same.reason === 'owner_reauth_required', same.reason);
  const changed = decideAutoBackupRun({ state, nowMs: NOW, intervalMs: 6 * 3600000, trigger: 'scheduled', pressureDefer: false, tokenFingerprint: 'fp-2' });
  check('resumes after token changed (real reauth)', changed.run === true, changed.reason);
  const manual = decideAutoBackupRun({ state, nowMs: NOW, intervalMs: 6 * 3600000, trigger: 'manual', pressureDefer: false, tokenFingerprint: 'fp-1' });
  check('manual always attempts', manual.run === true, manual.reason);
}

// 11) ربط الخادم/المسار: لا 500 لعطل تفويض معروف، وتصعيد واحد برابط
{
  const server = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  check('server imports repairCycle', /from "\.\/engine\/ops\/repairCycle"/.test(server));
  check('server uses repair cycles endpoint', server.includes('/api/engineer/repair-cycles'));
  check('server exposes platform evidence endpoint', server.includes('/api/engineer/platform-status'));
  check('server reconciles escalations', server.includes('reconcileEscalations('));
  check('server records rootCause/action/verification on defect', /rootCause: detail\.rootCause, action: detail\.action/.test(server) && server.includes('steps, detail)'));
  check('server escalates once with ready link', /escalateOwnerOnce\(engineerState\.ownerEscalations/.test(server));
  const dr = fs.readFileSync(path.join(process.cwd(), 'engine/dr/routes.ts'), 'utf8');
  check('dr backup maps reauth to 409', /backupOwnerAction\(result\.reason\)/.test(dr) && /status: 409/.test(dr));
  check('dr notifies owner persistently once', /persistent: true/.test(dr));
  check('dr pauses scheduled reauth retries', /owner_reauth_required/.test(dr));
  check('dr clears alert after reauth', /clearOwnerAlert\('backup_failed:drive_reauth_required'\)/.test(dr));
  const auto = fs.readFileSync(path.join(process.cwd(), 'engine/dr/autoBackup.ts'), 'utf8');
  check('autoBackup has owner-actionable classifier', /isOwnerActionableBackupFailure/.test(auto) && /OWNER_ACTIONABLE_BACKUP_CODES/.test(auto));
}

// 12) سجل الأعطال يحفظ حقول الدورة الثلاثة
{
  const l = emptyLedger();
  const res = recordFailure(l, { source: 'http', method: 'GET', path: '/api/x', status: 500, text: 'boom' } as any, { nowMs: NOW, version: 'v1' });
  const fp = res?.group?.fp || '';
  check('ledger recorded real failure', Boolean(fp), 'لا بصمة');
  recordRepair(l, fp, { outcome: 'fixed', summary: 'أُصلح', steps: ['✓'], nowMs: NOW, rootCause: 'سبب جذري', action: 'إجراء', verification: 'تحقق حي', verifiedAt: new Date(NOW).toISOString() });
  const r = l.groups[fp].repair!;
  check('defect repair stores root cause', r.rootCause === 'سبب جذري', r.rootCause);
  check('defect repair stores action', r.action === 'إجراء', r.action);
  check('defect repair stores verification', r.verification === 'تحقق حي', r.verification);
  check('defect closed on verified fix', l.groups[fp].status === 'resolved');
}

console.log(`repair cycle: ${passed} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.error(`  FAIL: ${f}`); process.exit(1); }
