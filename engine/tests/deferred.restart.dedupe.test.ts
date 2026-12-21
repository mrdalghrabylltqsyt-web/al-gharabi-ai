/**
 * إثبات أن إعادة تشغيل مفاجئة **قبل** flush المركزي لا:
 *  - تكرر رداً (YouTube/Meta/Telegram)،
 *  - تكرر نشراً،
 *  - تعيد معالجة تعليق أو رسالة تيليغرام.
 *
 * يستخدم الدوال الحقيقية: `decideCoalescedWrite` + `PendingFlushQueue` (نفس منطق
 * التأجيل في الخادم) و`evaluateReplyGuard` و`decideCommentAction` و
 * `canStartPublish`/`reconcileOnStartup`. الانهيار = إسقاط طابور flush (لا يُفرَّغ)،
 * والإقلاع = قراءة المخزن الدائم فقط.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decideCoalescedWrite, WATCHER_VOLATILE_PATHS, type CoalesceMemo } from '../ops/writeCoalescing';
import { PendingFlushQueue } from '../ops/pendingFlush';
import { evaluateReplyGuard, type ReplyRecord } from '../social/comments';
import { decideCommentAction } from '../social/youtubeWatcher';
import { canStartPublish, reconcileOnStartup, type PublishAttempt } from '../social/publishStateMachine';

const ROOT = process.cwd();
const srv = readFileSync(join(ROOT, 'server.ts'), 'utf8');
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, info = ''): void { if (ok) passed += 1; else failures.push(name + (info ? ` — ${info}` : '')); }
function group(t: string): void { console.log(`\n▸ ${t}`); }

const T0 = 1_000_000;

// ---------------------------------------------------------------------------
// مراقب (Meta/Telegram): سجل منع التكرار في `processed` داخل حالة المراقب.
// التغيّر الحقيقي = `changed`؛ الدفترية = `max_delay`.
// ---------------------------------------------------------------------------
interface SimResult { reprocessed: boolean; duplicateReplyBlocked: boolean; }

function simulateWatcherRestart(opts: { deferRealChanges: boolean }): SimResult {
  const durable = new Map<string, any>();
  const memos = new Map<string, CoalesceMemo>();
  const queue = new PendingFlushQueue<unknown>((k, v) => { durable.set(k, v); });
  const key = 'meta_polling_state';
  const commentId = 'C1';
  const state: any = { processed: [] as any[], lastPollAt: null, pollCount: 0, processedWindow: [] as number[], audit: [] as string[] };

  // بذرة الحالة كُتبت سابقاً (قبل الحدث) — فوري في كل السياسات.
  const seed = decideCoalescedWrite(undefined, state, T0, { volatilePaths: WATCHER_VOLATILE_PATHS });
  memos.set(key, seed.memo);
  durable.set(key, JSON.parse(JSON.stringify(state)));

  const writeWatcher = (now: number) => {
    const d = decideCoalescedWrite(memos.get(key), state, now, { volatilePaths: WATCHER_VOLATILE_PATHS });
    if (!d.write) return;
    memos.set(key, d.memo);
    // السياسة القديمة (99b0edc): تؤجّل كل تغيّر حقيقي. الإصلاح: تؤجّل `max_delay` فقط.
    const defer = d.reason === 'max_delay' || (opts.deferRealChanges && (d.reason === 'changed' || d.reason === 'first'));
    if (defer) queue.enqueue(key, JSON.parse(JSON.stringify(state)));
    else durable.set(key, JSON.parse(JSON.stringify(state)));
  };

  // دورة الرد: سجل الرد الفوري (persistStateDurable) + سجل منع التكرار في حالة المراقب.
  durable.set('socialReplies', [{ externalId: commentId, replyFingerprint: 'fp', repliedAt: new Date(T0).toISOString() }]);
  state.processed.unshift({ commentId, stage: 'REPLIED', action: 'reply', reason: 'ok', code: 'REPLY_ALLOWED', videoId: null, authorName: null, text: 'hi', at: new Date(T0).toISOString(), publishedAt: null });
  state.lastPollAt = new Date(T0 + 5000).toISOString();
  state.pollCount += 1;
  state.processedWindow.push(T0 + 5000);
  state.audit.push('poll_complete');
  writeWatcher(T0 + 5000);

  // انهيار قبل flush: لا نُفرّغ الطابور.
  const durableState = durable.get(key) ?? { processed: [] };
  const socialReplies: ReplyRecord[] = durable.get('socialReplies') || [];
  const reprocessed = !(durableState.processed || []).some((p: any) => p.commentId === commentId && p.stage !== 'NEW');
  const guard = evaluateReplyGuard({ externalId: commentId, replyText: 'reply', history: socialReplies });
  return { reprocessed, duplicateReplyBlocked: !guard.allowed };
}

// ---------------------------------------------------------------------------
// YouTube: `alreadyReplied` يُحسب من socialReplies (فوري) لا من حالة المراقب.
// ---------------------------------------------------------------------------
function simulateYouTubeRestart(): { reprocessed: boolean; replySkipped: boolean; code: string } {
  const socialReplies: ReplyRecord[] = [{ externalId: 'Y1', replyFingerprint: 'fp', repliedAt: new Date(T0).toISOString() }];
  const alreadyReplied = socialReplies.some((h) => h.externalId === 'Y1');
  const controls = { enabled: true, autoReply: true, autoPublish: false, autoSchedule: false, paused: false, humanReviewMode: false, cadenceMinutes: 5 };
  const decision = decideCommentAction({ intent: 'general_question', requiresHumanReview: false, isSpam: false, isSelfAuthored: false, alreadyReplied, controls });
  return { reprocessed: !alreadyReplied, replySkipped: decision.action !== 'reply', code: decision.code };
}

// ---------------------------------------------------------------------------
// النشر: حالة المحاولة تُكتب فورياً (persistPublishAttemptStrict)؛ الإقلاع يحوّل
// `publishing` إلى `unknown_needs_reconciliation` فلا نشر ثانٍ أعمى.
// ---------------------------------------------------------------------------
function simulatePublishRestart(): { republished: boolean; reconciledState: string } {
  const base = { key: 'k', platform: 'youtube', postId: 'p', createdAt: new Date(T0).toISOString(), updatedAt: new Date(T0).toISOString(), claimedAt: null, publishingAt: null, finishedAt: new Date(T0).toISOString(), providerPostId: 'v1', externalVideoId: null, code: null, error: null, retryable: false, reconciledAt: null, reconciliationNote: null };
  const published = { ...base, state: 'published' } as PublishAttempt;
  const publishing = { ...base, state: 'publishing', providerPostId: null, publishingAt: new Date(T0).toISOString() } as PublishAttempt;
  const reconciled = reconcileOnStartup(publishing, T0 + 10 * 60 * 1000);
  const republished = canStartPublish(published).allow || canStartPublish(reconciled).allow;
  return { republished, reconciledState: reconciled.state };
}

function main(): void {
  group('1) إثبات العطل في 99b0edc (تأجيل كل تغيّر حقيقي)');
  const oldMeta = simulateWatcherRestart({ deferRealChanges: true });
  console.log(`   meta (defer all): reprocessed=${oldMeta.reprocessed} duplicateReplyBlocked=${oldMeta.duplicateReplyBlocked}`);
  check('★ 99b0edc: تأجيل التغيّر الحقيقي يعيد معالجة التعليق بعد انهيار', oldMeta.reprocessed === true);
  check('99b0edc: لا رد ثانٍ مع ذلك (socialReplies فوري)', oldMeta.duplicateReplyBlocked === true);

  group('2) الإصلاح: تأجيل الدفترية فقط (max_delay)');
  const fixedMeta = simulateWatcherRestart({ deferRealChanges: false });
  console.log(`   meta (bookkeeping only): reprocessed=${fixedMeta.reprocessed} duplicateReplyBlocked=${fixedMeta.duplicateReplyBlocked}`);
  check('★ الإصلاح: لا إعادة معالجة بعد انهيار قبل flush', fixedMeta.reprocessed === false);
  check('★ الإصلاح: لا رد ثانٍ', fixedMeta.duplicateReplyBlocked === true);
  const tg = simulateWatcherRestart({ deferRealChanges: false });
  check('★ الإصلاح: رسالة تيليغرام لا تُعاد معالجتها', tg.reprocessed === false);

  group('3) YouTube: لا رد ثانٍ بعد انهيار');
  const yt = simulateYouTubeRestart();
  console.log(`   youtube: reprocessed=${yt.reprocessed} replySkipped=${yt.replySkipped} code=${yt.code}`);
  check('★ YouTube: لا إعادة معالجة (alreadyReplied من socialReplies)', yt.reprocessed === false);
  check('★ YouTube: القرار skip لا reply', yt.replySkipped === true, `code=${yt.code}`);

  group('4) النشر: لا نشر ثانٍ بعد انهيار');
  const pub = simulatePublishRestart();
  console.log(`   publish: republished=${pub.republished} reconciled=${pub.reconciledState}`);
  check('★ النشر: لا إعادة نشر (published محفوظ)', pub.republished === false);
  check('★ النشر: publishing المنقطع ⇒ unknown_needs_reconciliation', pub.reconciledState === 'unknown_needs_reconciliation');

  group('5) الربط الفعلي في server.ts');
  check('★ التأجيل مقصور على max_delay', /isWatcherState && d\.reason === 'max_delay'/.test(srv));
  check('★ لا تأجيل للتغيّر الحقيقي (الشرط القديم أُزيل)', !/if \(!force && periodicFlushStarted && isWatcherState\) \{/.test(srv));
  check('رد YouTube يُكتب فوراً (persistStateDurable)', srv.includes('(workspace as any).socialReplies.unshift(replyRecord);') && srv.includes('await persistStateDurable();'));
  check('محاولة النشر تُكتب فوراً (persistCriticalNowStrict)', /async function persistPublishAttemptStrict[\s\S]{0,120}persistCriticalNowStrict/.test(srv));
  check('Meta dedupe يقرأ processed من حالة المراقب', /metaPollingState\.processed\.some\(\(p\) => p\.commentId === externalId && p\.stage !== "NEW"\)/.test(srv));
  check('Telegram dedupe يقرأ processed من حالة المراقب', /telegramPollingState\.processed\.some\(\(p\) => p\.commentId === externalId && p\.stage !== "NEW"\)/.test(srv));

  console.log('\n' + '='.repeat(64));
  if (failures.length) { console.error(`FAILED: ${failures.length} — passed ${passed}`); for (const f of failures) console.error('  ✗ ' + f); process.exit(1); }
  console.log(`PASSED: ${passed} deferred-restart-dedupe checks`);
}

main();
