import React, { useState } from 'react';
import { fmtDateTime } from '../../utils/displayTime';
import { useApp } from '../../context/AppContext';
import { apiService } from '../../services/api';
import {
  ShieldCheck,
  CheckCircle,
  Edit3,
  Calendar,
  Send,
  Trash2,
  History,
  Check,
  FileCheck,
} from 'lucide-react';
import { Post, PostStatus } from '../../types';
import { defaultScheduleInput, wallClockInputValue, wallClockToEpoch } from '../../utils/scheduleTime';
import { ScheduleTimestamp } from '../common/ScheduleTimestamp';
import { summarizePublishFailures, formatPlatformResultState, quotaPendingMessage } from '../../utils/publishResult';

export const ApprovalWorkflowView: React.FC = () => {
  const {
    posts,
    products,
    platforms,
    updatePostStatus,
    updatePostContent,
    deletePost,
    currentUser,
    showToast,
    refreshWorkspace,
  } = useApp();
  const [isPublishing, setIsPublishing] = useState<Record<string, boolean>>({});

  const [activeStageFilter, setActiveStageFilter] = useState<PostStatus | 'all'>('all');
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [editTitle, setEditTitle] = useState<string>('');
  const [editContent, setEditContent] = useState<string>('');
  // PR-B (البند 7): ربط المنشور بمنتج مسجّل يدوياً (للمنشورات القديمة) — بلا تخمين.
  const [editProductId, setEditProductId] = useState<string>('');
  const [schedulingPost, setSchedulingPost] = useState<Post | null>(null);
  // القيمة جدار محلي Asia/Baghdad كما اختاره المستخدم — لا تُحوَّل إلى UTC أبداً.
  const [scheduleDateTime, setScheduleDateTime] = useState<string>(() => defaultScheduleInput());
  const [historyModalPost, setHistoryModalPost] = useState<Post | null>(null);

  const stages: Array<{ id: PostStatus; label: string; count: number; color: string }> = [
    { id: 'draft', label: '1. مسودة (Draft)', count: posts.filter((p) => p.status === 'draft').length, color: 'text-slate-400' },
    { id: 'review', label: '2. قيد المراجعة (Review)', count: posts.filter((p) => p.status === 'review').length, color: 'text-amber-400' },
    { id: 'edited', label: '3. تم التعديل (Edited)', count: posts.filter((p) => p.status === 'edited').length, color: 'text-blue-400' },
    { id: 'approved', label: '4. تمت الموافقة (Approved)', count: posts.filter((p) => p.status === 'approved').length, color: 'text-emerald-400' },
    { id: 'scheduled', label: '5. مجدول للنشر (Scheduled)', count: posts.filter((p) => p.status === 'scheduled').length, color: 'text-cyan-400' },
    { id: 'published', label: '6. تم النشر (Published)', count: posts.filter((p) => p.status === 'published').length, color: 'text-teal-400' },
  ];

  const filteredPosts = posts.filter(
    (p) => activeStageFilter === 'all' || p.status === activeStageFilter
  );

  const openEditModal = (post: Post) => {
    setEditingPost(post);
    setEditTitle(post.title);
    setEditContent(post.content);
    setEditProductId(post.productId || '');
  };

  const handleSaveEdit = () => {
    if (!editingPost) return;
    // منشور **منشور فعلاً**: الربط بمنتج إجراء مستقل — لا نغيّر حالته ولا محتواه
    // ولا نُعيده لمسار الموافقة (منعاً لنشر مزدوج). نرسل معرّف المنتج فقط.
    if (editingPost.status === 'published') {
      updatePostContent(editingPost.id, { productId: editProductId || undefined });
      setEditingPost(null);
      return;
    }
    updatePostContent(editingPost.id, {
      title: editTitle,
      content: editContent,
      // ربط المنتج: نرسل المعرّف المختار (أو undefined لفكّ الربط) — الخادم يتحقق
      // من وجود المنتج فعلاً قبل الحفظ (لا ربط بالتخمين).
      productId: editProductId || undefined,
      status: 'edited',
    });
    updatePostStatus(editingPost.id, 'edited', `تعديل النص بواسطة ${currentUser?.name || 'مستخدم النظام'}`);
    setEditingPost(null);
  };

  const handleConfirmSchedule = () => {
    if (!schedulingPost) return;
    // القيمة جدار محلي خالص: نرفض موعداً في الماضي بتحويل صحيح للّحظة، لا بمقارنة نصية.
    const epoch = wallClockToEpoch(scheduleDateTime);
    if (!Number.isFinite(epoch)) {
      showToast('موعد الجدولة غير صالح.');
      return;
    }
    if (epoch <= Date.now()) {
      showToast('لا يمكن جدولة موعد في الماضي.');
      return;
    }
    // نرسل الجدار المحلي كما هو فلا تتغيّر الساعة التي اختارها المستخدم في العراق.
    const scheduledFor = scheduleDateTime.replace(' ', 'T');
    updatePostStatus(
      schedulingPost.id,
      'scheduled',
      `جدولة النشر في ${scheduledFor} بواسطة ${currentUser?.name || 'مستخدم النظام'}`,
      scheduledFor
    );
    setSchedulingPost(null);
  };

  // النشر الفعلي: نقرة إنسان → مسار المالك الرسمي متعدد المنصات. لا يُعلن نشر
  // بلا معرّف من مزود كل منصة؛ كل منصة بحالة مستقلة تُعرض في التقرير.
  const handlePublishNow = async (post: Post) => {
    if (isPublishing[post.id]) return;
    setIsPublishing((prev) => ({ ...prev, [post.id]: true }));
    try {
      const res = await apiService.publishWorkspaceContentMultiPlatform(post.id);
      const per = Object.entries(res.results || {});
      const published = per.filter(([, r]: any) => r.state === 'published').map(([pf]) => pf);
      const quotaPending = per.find(([, r]: any) => r.state === 'pending_retry');
      const failed = per.filter(([, r]: any) => r.state !== 'published' && r.state !== 'pending_retry');
      if (res.anyDelivered || quotaPending) {
        let msg = res.anyDelivered ? `تم النشر على ${published.length} منصة (${published.join('، ')}).` : 'تم إرسال النشر الموحّد.';
        if (quotaPending) msg += ' ' + quotaPendingMessage(quotaPending[1], published);
        if (failed.length) msg += ` فشل على: ${failed.map(([pf]) => pf).join('، ')}.`;
        showToast(msg);
      } else {
        showToast('لم يُثبَت أي نشر: ' + summarizePublishFailures(failed as Array<[string, any]>));
      }
      await refreshWorkspace();
    } catch (err: any) {
      showToast(err?.message || 'تعذر تنفيذ النشر متعدد المنصات');
      await refreshWorkspace();
    } finally {
      setIsPublishing((prev) => ({ ...prev, [post.id]: false }));
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner Notice */}
      <div className="p-6 rounded-2xl bg-gradient-to-l from-slate-900 via-slate-900 to-amber-950/40 border border-amber-500/30 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            حوكمة النشر الرسمية لمعرض الغرابي للتقسيط
          </div>
          <h2 className="text-xl font-black text-white">نظام الموافقة والاعتماد المتدرج</h2>
          <p className="text-xs text-slate-300">
            حماية كاملة لحسابات المعرض: لا يتم النشر تلقائياً أبداً إلا بعد مرور المحتوى بالمراحل الست:
            مسودة ← مراجعة ← تعديل ← موافقة ← جدولة ← نشر.
          </p>
        </div>

        <div className="text-xs text-slate-300 bg-slate-950/80 px-4 py-2.5 rounded-xl border border-slate-800">
          دورك الحالي: <span className="text-emerald-400 font-bold">{currentUser?.roleTitleArabic || 'موثق'}</span>
        </div>
      </div>

      {/* Stage Selector Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2 custom-scrollbar">
        <button
          onClick={() => setActiveStageFilter('all')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 cursor-pointer ${
            activeStageFilter === 'all'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
          }`}
        >
          كافة المنشورات ({posts.length})
        </button>

        {stages.map((stg) => (
          <button
            key={stg.id}
            onClick={() => setActiveStageFilter(stg.id)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 cursor-pointer ${
              activeStageFilter === stg.id
                ? 'bg-slate-800 text-emerald-300 border border-emerald-500/40 shadow-sm'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            <span>{stg.label}</span>
            <span
              className={`text-[10px] px-1.5 py-0.2 rounded-md font-extrabold ${
                stg.count > 0 ? 'bg-slate-800 text-emerald-400' : 'bg-slate-950 text-slate-500'
              }`}
            >
              {stg.count}
            </span>
          </button>
        ))}
      </div>

      {/* Posts List in Current Pipeline Stage */}
      <div className="space-y-4">
        {filteredPosts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 bg-slate-900/50 rounded-2xl border border-slate-800">
            <FileCheck className="w-10 h-10 mx-auto text-slate-600 mb-2" />
            <p className="font-bold text-sm">لا توجد منشورات في هذه المرحلة حالياً.</p>
            <p className="text-xs text-slate-500 mt-1">
              يمكنك توليد محتوى جديد من "مركز المحتوى" وإرساله للمراجعة.
            </p>
          </div>
        ) : (
          filteredPosts.map((post) => {
            const isManager = currentUser.role === 'manager' || currentUser.role === 'owner';
            const isContent = currentUser.role === 'content_creator' || isManager;
            // اعتماد/جدولة/نشر المحتوى محصورة بالمالك على الخادم (requireOwner)، فنُخفي
            // أزرارها عن غير المالك كطبقة دفاع إضافية (الحماية الفعلية على الخادم).
            const isOwner = currentUser.role === 'owner';

            return (
              <div
                key={post.id}
                className="p-5 rounded-2xl glass space-y-4 hover:border-slate-700 transition"
              >
                {/* Post Top Meta */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base text-white">{post.title}</h3>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 font-mono">
                        #{post.id}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      تم الإنشاء: {fmtDateTime(post.createdAt)} • الكاتب: {post.authorName} ({post.authorRole})
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1">
                      {post.targetPlatforms.map((plat) => (
                        <span
                          key={plat}
                          className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-950/80 text-emerald-300 border border-emerald-500/30 uppercase"
                        >
                          {plat}
                        </span>
                      ))}
                    </div>

                    <button
                      onClick={() => setHistoryModalPost(post)}
                      className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white transition cursor-pointer"
                      title="سجل التعديلات والاعتمادات"
                    >
                      <History className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Content Body Preview */}
                <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800/80 text-xs text-slate-200 whitespace-pre-line leading-relaxed font-sans">
                  {post.content}
                </div>

                {/* Scheduled / Published Notice */}
                {post.scheduledFor && (
                  <div className="p-2.5 rounded-xl bg-cyan-950/40 border border-cyan-500/30 text-xs text-cyan-300 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>
                      مجدول للإطلاق في موعد: <ScheduleTimestamp value={post.scheduledFor} />
                    </span>
                  </div>
                )}

                {post.publishedAt && (
                  <div className="p-2.5 rounded-xl bg-teal-950/40 border border-teal-500/30 text-xs text-teal-300 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 text-teal-400 shrink-0" />
                    <span>تنفيذ خارجي موثّق على المنصات في: {fmtDateTime(post.publishedAt)}</span>
                  </div>
                )}

                {/* نتيجة كل منصة على حدة (لا رسالة نجاح إجمالية واحدة عند فشل بعضها) */}
                {post.platformPublishResults && Object.keys(post.platformPublishResults).length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold text-slate-400">نتيجة النشر لكل منصة:</div>
                    <div className="flex flex-col gap-1.5">
                      {Object.entries(post.platformPublishResults).map(([pf, r]: [string, any]) => {
                        const st = formatPlatformResultState(pf, r);
                        const tone = st.tone === 'ok' ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                          : st.tone === 'pending' ? 'bg-amber-950/40 border-amber-500/30 text-amber-300'
                          : 'bg-rose-950/40 border-rose-500/30 text-rose-300';
                        // الحالة المحفوظة نتيجة محاولة سابقة، لا وصف الاتصال الحالي.
                        // نعرض وقتها والاتصال الآن منفصلين حتى لا يُقرأ NOT_CONNECTED
                        // القديم عطلاً قائماً على منصة متصلة.
                        const nowConnected = platforms.find((p) => p.platform === pf || p.id === pf)?.status === 'connected';
                        const staleNotConnected = r?.code === 'NOT_CONNECTED' && nowConnected;
                        return (
                          <div key={pf} className={`px-3 py-1.5 rounded-xl border text-[11px] flex flex-col gap-0.5 ${tone}`}>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold uppercase">{pf}</span>
                              <span className="opacity-90">{st.label}</span>
                            </div>
                            <div className="flex items-center gap-2 flex-wrap opacity-80 text-[10px]">
                              {r?.at && <span>آخر محاولة: {fmtDateTime(r.at)}</span>}
                              <span>الحالة الآن: {nowConnected ? 'متصل' : 'غير متصل'}</span>
                              {staleNotConnected && <span className="font-bold">— محاولة سابقة قبل الربط، ليست حالة راهنة</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Action Pipeline Buttons */}
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-800 flex-wrap">
                  {/* Left: Progression Buttons according to status */}
                  <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Stage: Draft -> Submit for Review */}
                    {post.status === 'draft' && isContent && (
                      <button
                        onClick={() =>
                          updatePostStatus(
                            post.id,
                            'review',
                            `إرسال للمراجعة بواسطة ${currentUser.name}`
                          )
                        }
                        className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md shadow-amber-500/20"
                      >
                        <Send className="w-3.5 h-3.5" />
                        إرسال للمراجعة
                      </button>
                    )}

                    {/* Stage: Review/Edited -> Approve (owner-only on the server; hidden for non-owner as defense-in-depth) */}
                    {(post.status === 'review' || post.status === 'edited') && (
                      <>
                        {/* approve owner-only */}{isOwner && (
                        <button
                          onClick={() =>
                            updatePostStatus(
                              post.id,
                              'approved',
                              `موافقة الإدارة بواسطة ${currentUser?.name || 'مستخدم النظام'}`
                            )
                          }
                          className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md shadow-emerald-500/20"
                        >
                          <Check className="w-3.5 h-3.5" />
                          موافقة واعتماد
                        </button>
                        )}
                        {/* رفض/إرجاع للتعديل owner-only على الخادم (POST /reject محمي بـ requireOwner):
                            نُخفيه عن غير المالك كطبقة دفاع إضافية مطابقة لزر الاعتماد. */}
                        {isOwner && (
                        <button
                          onClick={() =>
                            updatePostStatus(
                              post.id,
                              'draft',
                              `إرجاع للمسودة من قبل ${currentUser?.name || 'مستخدم النظام'} للتعديل`
                            )
                          }
                          className="px-3 py-1.5 rounded-xl bg-slate-800 text-amber-300 hover:bg-slate-700 text-xs font-bold cursor-pointer"
                        >
                          إرجاع للتعديل
                        </button>
                        )}
                      </>
                    )}

                    {/* Stage: Approved -> Schedule or Publish (both owner-only on the server) */}
                    {post.status === 'approved' && isOwner && (
                      <>
                        <button
                          onClick={() => {
                            // نعرض الموعد المحفوظ بنفس الساعة التي اختارها المستخدم، أو الافتراضي.
                            setScheduleDateTime(wallClockInputValue(post.scheduledFor) || defaultScheduleInput());
                            setSchedulingPost(post);
                          }}
                          className="px-3.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          جدولة النشر
                        </button>
                        <button
                          onClick={() => handlePublishNow(post)}
                          disabled={isPublishing[post.id]}
                          className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md shadow-emerald-500/20"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {isPublishing[post.id] ? 'جارٍ النشر…' : 'نشر الآن فوراً'}
                        </button>
                      </>
                    )}

                    {/* Stage: Scheduled -> Publish early (owner-only on the server) */}
                    {post.status === 'scheduled' && isOwner && (
                      <button
                        onClick={() => handlePublishNow(post)}
                        disabled={isPublishing[post.id]}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {isPublishing[post.id] ? 'جارٍ النشر…' : 'تقديم النشر الآن'}
                      </button>
                    )}
                  </div>
                  </div>

                  {/* Right: Edit & Delete controls */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openEditModal(post)}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      تعديل المحتوى
                    </button>

                    <button
                      onClick={() => deletePost(post.id)}
                      className="p-1.5 rounded-xl text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer"
                      title="حذف المنشور"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal: Edit Post Content */}
      {editingPost && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl glass rounded-3xl p-6 shadow-2xl space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-emerald-400" />
                {editingPost.status === 'published' ? 'ربط المنشور المنشور بمنتج' : 'تعديل المحتوى قبل الاعتماد'}
              </h3>
              <button
                onClick={() => setEditingPost(null)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            {editingPost.status === 'published' && (
              <p className="text-[11px] text-amber-300 bg-amber-950/40 border border-amber-500/30 rounded-xl px-3 py-2">
                المنشور منشور فعلاً — الربط بمنتج إجراء مستقل لا يغيّر حالته ولا نصه (منعاً للنشر المزدوج).
              </p>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-300 font-bold mb-1">عنوان المنشور</label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  disabled={editingPost.status === 'published'}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1">نص المنشور الكامل</label>
                <textarea
                  rows={8}
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  disabled={editingPost.status === 'published'}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-white focus:outline-none focus:border-emerald-500 font-sans disabled:opacity-50"
                />
              </div>

              {/* PR-B (البند 7): ربط المنشور بمنتج مسجّل — لتصحيح المنشورات القديمة. */}
              <div>
                <label className="block text-slate-300 font-bold mb-1">المنتج المرتبط (اختياري)</label>
                <select
                  value={editProductId}
                  onChange={(e) => setEditProductId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="">— بلا منتج مرتبط —</option>
                  {(products || []).map((prod) => (
                    <option key={prod.id} value={prod.id}>{prod.name}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500">
                  يُحفظ الربط فقط إن كان المنتج موجوداً في قاعدة المعرض — لا ربط تلقائي بالتخمين.
                </p>
              </div>
            </div>

            <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-800">
              <button
                onClick={() => setEditingPost(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                onClick={handleSaveEdit}
                className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold shadow-md shadow-emerald-500/20 cursor-pointer"
              >
                {editingPost.status === 'published' ? 'حفظ الربط' : 'حفظ التعديل كـ [تم التعديل]'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Schedule Post Date & Time */}
      {schedulingPost && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md glass rounded-3xl p-6 shadow-2xl space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <Calendar className="w-5 h-5 text-cyan-400" />
                جدولة توقيت النشر الآلي
              </h3>
              <button
                onClick={() => setSchedulingPost(null)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <p className="text-slate-300">
                حدد التاريخ والساعة المناسبة لإطلاق المنشور تلقائياً:
              </p>
              <input
                type="datetime-local"
                value={scheduleDateTime}
                onChange={(e) => setScheduleDateTime(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-emerald-500"
              />
              <p className="text-[11px] text-emerald-400">
                💡 أوقات الذروة المقترحة للمنصات: 7:00 م - 10:00 م يومياً.
              </p>
            </div>

            <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-800">
              <button
                onClick={() => setSchedulingPost(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                onClick={handleConfirmSchedule}
                className="px-5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold shadow-md shadow-cyan-500/20 cursor-pointer"
              >
                تأكيد الجدولة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Audit Trail / Post History */}
      {historyModalPost && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg glass rounded-3xl p-6 shadow-2xl space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <History className="w-5 h-5 text-emerald-400" />
                سجل حركات واعتمادات المنشور
              </h3>
              <button
                onClick={() => setHistoryModalPost(null)}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 max-h-80 overflow-y-auto">
              {historyModalPost.history.map((act, index) => (
                <div
                  key={act.id}
                  className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-1 relative"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">{act.byUser}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{fmtDateTime(act.timestamp)}</span>
                  </div>
                  <p className="text-[11px] text-emerald-400 font-medium">
                    الإجراء: {act.action} ({act.userRole})
                  </p>
                  {act.note && <p className="text-slate-300">{act.note}</p>}
                </div>
              ))}
            </div>

            <div className="pt-2 text-left">
              <button
                onClick={() => setHistoryModalPost(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold text-xs cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
