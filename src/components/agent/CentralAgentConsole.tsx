import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { apiService } from '../../services/api';
import { Bot, Play, RefreshCw, Wrench, History, Loader2, ShieldCheck } from 'lucide-react';
import { classifyAgentResponse, agentStepStatuses, AGENT_STEP_STATE_LABELS_AR, type AgentResponse, type AgentStepState } from './agentResponse';
import { fmtDateTime } from '../../utils/displayTime';

type AgentResultItem = { toolId: string; ok: boolean; summary: string; output?: any };
type AgentTask = { id: string; task: string; status: string; verified?: boolean; error?: string | null; createdAt?: string; executionPolicyLabelAr?: string; plan?: { summary?: string; primaryToolId?: string; steps?: Array<{ toolId: string; label: string }> } | null; journal?: Array<{ step?: number; label: string; summary: string; ok: boolean; code?: string; error?: string; toolId?: string }>; result?: { summary?: string; data?: AgentResultItem[] } | null };
const STEP_STATE_CLASS: Record<AgentStepState, string> = { verified: 'bg-emerald-900/50 text-emerald-200', executed: 'bg-sky-900/50 text-sky-200', planned: 'bg-slate-800 text-slate-300', skipped: 'bg-amber-900/40 text-amber-200', denied: 'bg-rose-900/50 text-rose-200', failed: 'bg-rose-900/40 text-rose-200' };
const suggestions = ['حلل نتائج آخر مهمة ولا تشغل أي أداة', 'اعرض المهام المعلقة فقط', 'افحص حالة النظام', 'ما حالة المنصات وما ينقص للربط؟'];

/** Render evidence from stored tool outputs only; never infer delivery from a suggested reply. */
function CommentAnalysisPanel({ data }: { data: AgentResultItem[] }) {
  const commentsItem = data.find(d => d.toolId === 'youtube_comments' && d.ok && d.output);
  const aiItem = data.find(d => d.toolId === 'ai_draft' && d.ok && d.output);
  const replyItem = data.find(d => d.toolId === 'youtube_reply');
  const verifyItem = data.find(d => d.toolId === 'youtube_reply_verify');
  if (!commentsItem && !(aiItem && aiItem.output?.kind === 'comment_analysis') && !replyItem) return null;
  const latest = commentsItem?.output?.latestComment || null;
  const comments: any[] = Array.isArray(commentsItem?.output?.comments) ? commentsItem.output.comments : [];
  const analyzed: any[] = Array.isArray(aiItem?.output?.analyzed) ? aiItem.output.analyzed : [];
  const latestAnalysis = aiItem?.output?.latestAnalysis || analyzed[0] || null;
  const videos: any[] = data.find(d => d.toolId === 'youtube_videos' && d.ok && d.output)?.output?.videos || [];
  const videoId = latest?.videoId ?? latestAnalysis?.videoId ?? null;
  const videoTitle = videoId ? videos.find(v => v?.videoId === videoId)?.title : null;
  const typeAr = latestAnalysis?.typeAr ?? latestAnalysis?.type ?? null;
  const sentimentAr = latestAnalysis?.sentimentAr ?? latestAnalysis?.sentiment ?? null;
  const reply = latestAnalysis?.iraqiSuggestedReply ?? null;
  const externalReplyId = replyItem?.ok ? replyItem.output?.externalReplyId : null;
  const deliveredReal = Boolean(replyItem?.ok && replyItem.output?.delivered === true && externalReplyId);
  const verifiedReal = Boolean(verifyItem?.ok && verifyItem.output?.verified === true);
  const replyBlocked = Boolean(replyItem && !replyItem.ok);
  return <section className="mt-3 rounded-xl border border-emerald-900/40 bg-slate-950/60 p-3 space-y-2 text-xs text-slate-300">
    <h4 className="font-bold text-emerald-300">تحليل أحدث تعليق (بيانات حقيقية من المصدر)</h4>
    <p>نص التعليق: {latest?.text ?? latestAnalysis?.text ?? 'غير متاح'}</p>
    {videoTitle && <p>الفيديو: {videoTitle}</p>}
    {latest?.authorName && <p>الكاتب: {latest.authorName}</p>}
    {latest?.publishedAt && <p>التاريخ: {fmtDateTime(latest.publishedAt)}</p>}
    {typeAr && <p>النوع: {typeAr}</p>}
    {sentimentAr && <p>المشاعر: {sentimentAr}</p>}
    {deliveredReal ? <p className="text-emerald-300">الرد مُسلَّم فعلياً {verifiedReal ? 'ومُتحقَّق' : '(لم يُتحقق بعد)'}</p> : <p className="text-amber-300">{replyBlocked ? 'حُجب الإرسال' : 'لم يُرسل'}</p>}
    {reply && <p>الرد {deliveredReal ? 'المُرسل' : 'المقترح'} باللهجة العراقية: {reply}</p>}
    {externalReplyId && <p>معرّف الرد من YouTube: {externalReplyId}</p>}
    {comments.length > 1 && <p>تعليقات تم تحليلها: {analyzed.length || comments.length}</p>}
  </section>;
}
function TaskCard({ task, replay, busy }: { key?: React.Key; task: AgentTask; replay: (id: string) => void; busy: boolean }) {
  return <article className="rounded-2xl glass p-4 space-y-2 text-xs text-slate-200">
    <div className="flex justify-between gap-3"><h3 className="text-sm font-bold text-white">{task.task}</h3><span className="text-purple-300">{task.status}{task.executionPolicyLabelAr ? ` · ${task.executionPolicyLabelAr}` : ''}</span></div>
    {task.verified && <span className="inline-flex items-center gap-1 text-emerald-300"><ShieldCheck className="w-3 h-3" /> موثقة</span>}
    {task.plan && <div className="rounded-lg bg-slate-950/60 p-2"><p>{task.plan.summary}</p><div className="flex flex-wrap gap-1">{agentStepStatuses(task).map((step) => <span key={step.index} data-step-state={step.state} className={`rounded-md px-2 py-1 ${STEP_STATE_CLASS[step.state]}`}>{step.label} ({step.toolId}) · {AGENT_STEP_STATE_LABELS_AR[step.state]}</span>)}</div></div>}
    {task.journal?.map((entry, i) => <div key={i} className="rounded-lg border border-slate-700 p-2"><b>{entry.label}: {entry.ok ? 'نجحت' : 'فشلت'}</b><p>{entry.summary}</p>{entry.error && <p className="text-rose-300">{entry.error}</p>}</div>)}
    {task.result && <div className="rounded-lg bg-slate-950/60 p-2"><p className="text-emerald-300">النتيجة: {task.result.summary}</p>{task.result.data?.map((item, i) => <div key={i}><p>{item.toolId}: {item.summary}</p>{item.output != null && <pre className="whitespace-pre-wrap break-words text-slate-400">{JSON.stringify(item.output, null, 2)}</pre>}</div>)}<CommentAnalysisPanel data={Array.isArray(task.result.data) ? task.result.data : []} /></div>}
    {task.error && <p className="text-rose-300">{task.error}</p>}
    <button type="button" disabled={busy} onClick={() => replay(task.id)} className="rounded-lg bg-slate-800 px-3 py-2 disabled:opacity-50">إعادة التشغيل (تخضع للتفويض)</button>
  </article>;
}
function ReadOnlyPanel({ response }: { response: AgentResponse }) {
  if (response.kind === 'task') return null;
  const title = response.kind === 'report' ? 'تقرير المهمة السابقة' : response.kind === 'tasks' ? 'قائمة المهام المحفوظة' : 'حالة النظام';
  const evidence = response.kind === 'report' ? response.report : response.kind === 'tasks' ? response.tasks : response.status;
  return <section aria-live="polite" className="rounded-2xl border border-sky-700/40 bg-slate-950/70 p-4 space-y-2">
    <h3 className="font-bold text-sky-200">{title}</h3>
    <p className="text-xs text-emerald-300">قراءة بيانات محفوظة فقط. لم تُنشأ مهمة جديدة ولم تُشغّل أدوات.</p>
    <pre className="whitespace-pre-wrap break-words text-xs text-slate-300 max-h-96 overflow-auto" dir="auto">{JSON.stringify(evidence, null, 2)}</pre>
  </section>;
}
export const CentralAgentConsole: React.FC = () => {
  const { showToast } = useApp();
  const [taskText, setTaskText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [current, setCurrent] = useState<AgentTask | null>(null);
  const [readOnly, setReadOnly] = useState<AgentResponse | null>(null);
  const [health, setHealth] = useState<any>(null);
  const [tools, setTools] = useState<Array<{ id: string; name: string; permission: string; description: string }>>([]);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [delegation, setDelegation] = useState<any>(null);
  const loadAll = useCallback(async () => {
    try {
      const [h, t, ts] = await Promise.all([apiService.agentHealth(), apiService.agentTools(), apiService.agentTasks()]);
      setHealth(h); setTools(t.tools || []); setTasks(ts.tasks || []);
      apiService.getYouTubeDelegation().then(d => setDelegation(d.delegation || null)).catch(() => setDelegation(null));
    } catch (e: any) { showToast(e?.message || 'تعذر تحميل بيانات العقل المركزي'); }
  }, [showToast]);
  useEffect(() => { void loadAll(); }, [loadAll]);
  const submit = async (text?: string) => {
    const query = (text ?? taskText).trim(); if (!query || submitting) return;
    setSubmitting(true);
    try {
      const res = await apiService.agentCreateTask(query, { idempotencyKey: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
      // Reject malformed task envelopes before updating UI state; read-only replies have no task.
      if (res.task && (typeof res.task.id !== 'string' || typeof res.task.task !== 'string' || typeof res.task.status !== 'string')) throw new Error('الخادم أعاد مهمة غير مكتملة');
      const response = classifyAgentResponse(res);
      setTaskText('');
      if (response.kind === 'task') {
        const created: AgentTask = response.task; setReadOnly(null); setCurrent(created);
        setTasks(prev => [created, ...prev.filter(t => t.id !== created.id)]);
        showToast(`حالة المهمة: ${created.status}`);
      } else {
        setCurrent(null); setReadOnly(response);
        showToast('تم عرض البيانات المتاحة دون تنفيذ أدوات جديدة');
      }
    } catch (e: any) { showToast(e?.message || 'تعذر تنفيذ الطلب'); }
    finally { setSubmitting(false); }
  };
  const replay = async (id: string) => {
    setReplayingId(id);
    try {
      const response = classifyAgentResponse(await apiService.agentReplay(id));
      if (response.kind !== 'task') throw new Error('إعادة التشغيل لم تُرجع مهمة');
      const created: AgentTask = response.task;
      setReadOnly(null); setCurrent(created); setTasks(prev => [created, ...prev.filter(t => t.id !== created.id)]);
      showToast(`حالة إعادة التشغيل: ${created.status}`);
    } catch (e: any) { showToast(e?.message || 'تعذر إعادة التشغيل'); }
    finally { setReplayingId(null); }
  };
  return <div className="space-y-4">
    <header className="rounded-2xl border border-purple-500/20 bg-slate-900 p-5 space-y-2">
      <h2 className="flex items-center gap-2 text-lg font-black text-white"><Bot className="w-5 h-5 text-purple-400" /> العقل المركزي — Central AI Agent</h2>
      <p className="text-xs text-slate-300">التنفيذ والصلاحيات تُحدّد على الخادم. التقارير الإدارية لا تعني تنفيذ أدوات جديدة.</p>
      {health && <p className="text-xs text-slate-300">الإصدار {health.version} | الأدوات {health.tools} | مزود AI {health.primaryProviderConfigured ? 'مضبوط' : 'غير مضبوط'} | تفويض YouTube {delegation?.active ? 'فعال' : 'غير فعال'}</p>}
    </header>
    <section className="rounded-2xl glass p-5 space-y-3">
      <label htmlFor="agent-task" className="text-xs font-bold text-white">أمر للعقل المركزي</label>
      <textarea id="agent-task" value={taskText} onChange={e => setTaskText(e.target.value)} rows={3} className="w-full rounded-xl bg-slate-950 border border-slate-800 text-white p-3" placeholder="اكتب الأمر باللهجة العراقية" />
      <div className="flex flex-wrap gap-2">{suggestions.map(s => <button key={s} disabled={submitting} onClick={() => void submit(s)} className="rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-200 disabled:opacity-50">{s}</button>)}</div>
      <div className="flex justify-between"><button onClick={() => void loadAll()} className="flex gap-1 text-xs text-slate-300"><RefreshCw className="w-4 h-4" /> تحديث</button><button disabled={submitting || !taskText.trim()} onClick={() => void submit()} className="flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-white disabled:opacity-50">{submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} إرسال</button></div>
    </section>
    {readOnly && <ReadOnlyPanel response={readOnly} />}
    {current && <section className="space-y-2"><h3 className="text-sm font-bold text-white">أحدث مهمة</h3><TaskCard task={current} replay={replay} busy={replayingId === current.id} /></section>}
    <section className="space-y-2"><h3 className="flex items-center gap-2 text-sm font-bold text-white"><History className="w-4 h-4" /> سجل المهام السابقة</h3>{tasks.length === 0 && <p className="text-xs text-slate-400">لا توجد مهام محفوظة.</p>}{tasks.map(t => <TaskCard key={t.id} task={t} replay={replay} busy={replayingId === t.id} />)}</section>
    <section className="rounded-2xl glass p-4"><h3 className="flex items-center gap-2 text-sm font-bold text-white"><Wrench className="w-4 h-4" /> الأدوات ({tools.length})</h3><div className="grid gap-2 md:grid-cols-2 mt-3">{tools.map(t => <div key={t.id} className="rounded-lg bg-slate-950/60 p-3 text-xs text-slate-300"><b>{t.name} ({t.permission})</b><p>{t.description}</p></div>)}</div></section>
  </div>;
};
