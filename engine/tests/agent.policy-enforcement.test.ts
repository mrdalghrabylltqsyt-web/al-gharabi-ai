/**
 * فرض سياسة التنفيذ داخل المنسّق نفسه (Issue #194).
 *
 * يثبت أن السياسة ليست زينة واجهة: no_tools ⇒ صفر استدعاء أداة، وread_only ⇒ لا
 * خطوة غير قراءة تُنفَّذ ولو كانت في الخطة، وأن المهمة لا تُعلن مكتملة إلا بنجاح
 * المخرَج المطلوب نفسه. الأدوات هنا بديل اختبار على حدود الخادم فقط (عدّادات
 * استدعاء حقيقية)، والمنسّق والمخطّط والسياسة هي كود الإنتاج الفعلي.
 */
import assert from 'node:assert/strict';
import { AgentOrchestrator } from '../agent/orchestrator';
import { buildAgentPlan } from '../agent/planner';
import { requestedPolicy, policyAllowsStep } from '../agent/executionPolicy';
import type { AgentToolContext } from '../agent/tools';

function recordingCtx() {
  const calls: string[] = [];
  const ctx = {
    operator: 'owner',
    userId: 'owner',
    healthSnapshot: () => { calls.push('system_health'); return { version: '13.0.0' }; },
    platformStatuses: () => { calls.push('platform_status'); return [{ platform: 'telegram', state: 'CONNECTED' }]; },
    platformReadiness: () => ({ platforms: [] }),
    readinessMatrix: () => ({ platforms: [] }),
    connectionStatus: () => [],
    credentialIntrospection: (p: string) => ({ platform: p, configured: false, missing: ['X'], invalid: [] }),
    workspaceSummary: () => { calls.push('workspace_summary'); return { products: 1 }; },
    listJobs: () => { calls.push('jobs_list'); return [{ id: 'j1', status: 'queued' }]; },
    createJob: (input: any) => { calls.push('job_create'); return { id: 'job-new', status: 'queued', type: input.type }; },
    approveJob: (id: string) => ({ ok: true, id }),
    cancelJob: (id: string) => ({ ok: true, id }),
    retryJob: (id: string) => ({ ok: true, id }),
    executeJob: async (id: string) => { calls.push('job_execute'); return { success: true, job: { id } }; },
    listComments: () => [],
    listCampaigns: () => [],
    buildWeekPlan: () => ({ plan: [] }),
    marketingDecision: () => { calls.push('marketing_decision'); return { objective: 'x', plan: [], dataGaps: [] }; },
    memorySnapshot: () => { calls.push('memory_snapshot'); return { publishedCount: 0 }; },
    brainSnapshot: () => { calls.push('brain_snapshot'); return { platforms: [] }; },
    brainContentPlan: () => { calls.push('content_plan'); return { title: 'خطة' }; },
    systemVerification: () => { calls.push('system_verification'); return { version: '13.0.0' }; },
    aiGenerate: async () => { calls.push('ai_draft'); return { text: 'نص', usedProvider: false, source: 'fallback' }; },
    youtubeStatus: () => ({}), youtubeVideos: async () => ({ ok: true, videos: [] }),
    youtubeAnalytics: async () => ({ ok: true }), youtubeComments: async () => ({ ok: true, comments: [] }),
    youtubeLearning: async () => ({ ok: true }), youtubeReply: async () => ({ delivered: true }),
    youtubeReplyVerify: async () => ({ real: true, note: '' }), youtubePublish: async () => ({}),
    youtubeVideoUpdate: async () => ({}),
  };
  return { ctx: ctx as unknown as AgentToolContext, calls };
}

const makeOrch = (ctx: AgentToolContext) => new AgentOrchestrator({ toolContext: ctx, newId: (() => { let i = 0; return () => `t${++i}`; })() });

// --- 1) no_tools داخل المنسّق: صفر أوامر أدوات فعلية ---
{
  const { ctx, calls } = recordingCtx();
  const orch = makeOrch(ctx);
  const task = orch.createTask({ task: 'حلل الأداء التسويقي', operator: 'owner', userId: 'owner', executionPolicy: 'no_tools' });
  assert.equal(task.executionPolicy, 'no_tools');
  const done = await orch.run(task.id);
  assert.equal(done.status, 'blocked');
  assert.equal(done.failureCode, 'POLICY_DENIED');
  assert.equal(done.journal.filter((e) => e.ok).length, 0, 'لا سجل تنفيذ ناجح في no_tools');
  assert.equal(done.verified, false);
  assert.equal(done.journal.every((e) => e.code === 'POLICY_DENIED'), true);
  assert.deepEqual(calls, [], 'لم تُستدع أي أداة خادم إطلاقاً');
  assert.deepEqual(done.journal.map((e) => e.toolId), buildAgentPlan('حلل الأداء التسويقي').steps.map((s) => s.toolId), 'الخطوات المخططة معلنة كما هي بلا تنفيذ');
}

// --- 2) no_tools من النص العربي/العراقي (لا تشغّل أي أداة) ---
{
  const { ctx, calls } = recordingCtx();
  const orch = makeOrch(ctx);
  const task = orch.createTask({ task: 'شنو صار بآخر مهمة؟ حللها ولا تشغّل أي أداة', operator: 'owner', userId: 'owner' });
  assert.equal(task.executionPolicy, 'no_tools');
  const done = await orch.run(task.id);
  assert.equal(done.status, 'blocked');
  assert.deepEqual(calls, []);
}

// --- 3) read_only: خطوة WRITE في الخطة تُرفض ولا تُنفّذ ولا تُنشئ مهة ---
{
  const { ctx, calls } = recordingCtx();
  const orch = makeOrch(ctx);
  const task = orch.createTask({ task: 'أعرض المهام وأنشئ مهمة للموافقة', mode: 'jobs', operator: 'owner', userId: 'owner', executionPolicy: 'read_only' });
  const done = await orch.run(task.id);
  assert.equal(done.executionPolicy, 'read_only');
  assert.equal(calls.includes('job_create'), false, 'لم تُستدع أداة إنشاء المهمة (WRITE)');
  assert.equal(calls.includes('jobs_list'), true, 'قراءة القائمة نُفّذت فعلاً');
  const jobStep = done.journal.find((e) => e.toolId === 'job_create');
  assert.equal(jobStep?.code, 'POLICY_DENIED');
  assert.equal(done.status, 'blocked', 'لا اكتمال صامت مع خطوة مرفوضة');
  assert.equal(done.verified, false);
}

// --- 4) normal لا تُقيَّد زائداً: نفس الخطة تنفّذ WRITE (ضبط عدم التوسّع) ---
{
  const { ctx, calls } = recordingCtx();
  const orch = makeOrch(ctx);
  const task = orch.createTask({ task: 'أعرض المهام وأنشئ مهمة للموافقة', mode: 'jobs', operator: 'owner', userId: 'owner', executionPolicy: 'normal' });
  const done = await orch.run(task.id);
  assert.equal(calls.includes('job_create'), true);
  assert.equal(done.status, 'waiting');
}

// --- 5) سياسة غير معروفة لا تُخفَّض إلى normal ---
{
  const { ctx } = recordingCtx();
  const orch = makeOrch(ctx);
  assert.throws(() => orch.createTask({ task: 'حالة المنصات', operator: 'owner', userId: 'owner', executionPolicy: 'unsafe' as any }));
  assert.equal(requestedPolicy('لا تنشر ولا ترسل أي شيء الآن', undefined), 'read_only', 'طلب لا-نشر/لا-إرسال = قراءة فقط');
  assert.equal(requestedPolicy('انشر منشوراً على فيسبوك', 'read_only'), 'read_only', 'الطلب الصريح للقراءة لا يُرفع إلى normal');
  assert.equal(policyAllowsStep('no_tools', 'READ'), false);
  assert.equal(policyAllowsStep('read_only', 'EXECUTE'), false);
  assert.equal(policyAllowsStep('read_only', 'READ'), true);
}

// --- 6) لا اكتمال بلا المخرَج المطلوب: نجاح قراءة جانبية لا يغطي فشل الخطوة الأساسية ---
{
  const { ctx } = recordingCtx();
  (ctx as any).platformStatuses = () => { throw new Error('قراءة الحالة فشلت'); };
  const orch = makeOrch(ctx);
  const task = orch.createTask({ task: 'ما حالة المنصات؟', operator: 'owner', userId: 'owner' });
  assert.equal(task.plan?.primaryToolId, 'platform_status');
  const done = await orch.run(task.id);
  const readOk = done.journal.find((e) => e.toolId === 'workspace_summary')?.ok;
  assert.equal(readOk, true, 'القراءة الجانبية نجحت فعلاً');
  assert.notEqual(done.status, 'completed', 'لا تُعلن المهمة مكتملة والمخرَج المطلوب لم يُسلَّم');
  assert.equal(done.status, 'failed');
  assert.equal(done.verified, false);
  assert.match(String(done.error), /لم يُسلَّم المخرَج المطلوب/);
}

console.log('PASS agent execution policy enforced in orchestrator with zero side effects');
