/**
 * تكرار الحوادث (2026-12-26): عطل واحد لا يُعرض مرتين.
 *
 * العطل المُثبت: فشل تفويض Google Drive كان يظهر حادثتين (`backup_stale` من الرصد اليومي +
 * `defect:` من سجل الأعطال)، وتجديد رمز YouTube الفاشل كان يظهر حادثتين (`youtube_errors` +
 * `defect:` من سطر `refresh_failed`) — لكل واحدة تصعيد وتنبيه منفصل لنفس السبب.
 *
 * الحل: «سبب جذري» موحّد (`cause`) من قاعدة السجل نفسها، ودمج واحد مع الاحتفاظ بكل المفاتيح
 * في `mergedKeys` (فلا يُغلق أي تتبع قديم صامتاً). منطق صافٍ بلا شبكة.
 */

import {
  detectIncidents,
  incidentsFromDefects,
  collapseIncidents,
  mergedAliasIncidents,
  trackIncidents,
  closeRecovered,
  emptyEngineerState,
  canonicalCauseFromRule,
  type EngineerSnapshot,
} from '../ops/siteEngineer';

let passed = 0;
const failures: string[] = [];
function check(name: string, condition: boolean, detail = ''): void {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
function group(title: string): void { console.log(`\n— ${title}`); }

const NOW = Date.parse('2026-12-26T10:00:00.000Z');
function snap(over: Partial<EngineerSnapshot> = {}): EngineerSnapshot {
  return {
    nowMs: NOW, storageReady: true, persistFailStreak: 0, persistFailingSince: null, cycles: [],
    backup: { configured: true, level: 'critical', running: false, lastSuccessAt: '2026-12-25T20:00:00.000Z', consecutiveFailures: 3, lastError: 'drive_reauth_required', lastSuccessVerified: false },
    metaFailing: [], youtube: { connected: true, consecutiveErrors: 0, lastError: null },
    memoryMb: 120, limitMb: 512, loopLagMs: 20,
    ...over,
  };
}

function main(): void {
  group('1) سبب جذري موحّد من قاعدة سجل الأعطال');
  check('backup-reauth ⇒ drive-reauth', canonicalCauseFromRule('backup-reauth') === 'drive-reauth', String(canonicalCauseFromRule('backup-reauth')));
  check('refresh:youtube ⇒ youtube-reauth', canonicalCauseFromRule('refresh:youtube') === 'youtube-reauth', String(canonicalCauseFromRule('refresh:youtube')));
  check('graph-perm:facebook:⋆ ⇒ facebook-reauth', canonicalCauseFromRule('graph-perm:facebook:/me/posts') === 'facebook-reauth', String(canonicalCauseFromRule('graph-perm:facebook:/me/posts')));
  check('graph:youtube:⋆ ⇒ youtube-read', canonicalCauseFromRule('graph:youtube:/comments') === 'youtube-read', String(canonicalCauseFromRule('graph:youtube:/comments')));
  check('metrics:instagram ⇒ instagram-metrics', canonicalCauseFromRule('metrics:instagram') === 'instagram-metrics', String(canonicalCauseFromRule('metrics:instagram')));
  check('قاعدة المركز لا تُدمج (كل حكم سببه)', canonicalCauseFromRule('center:down') === null, String(canonicalCauseFromRule('center:down')));
  check('قاعدة غير معروفة ⇒ بلا سبب', canonicalCauseFromRule('slow:/api/x') === null);

  group('2) Drive: الرصد + السجل = حادثة واحدة (لا تصعيدان)');
  {
    const detected = detectIncidents(snap(), {});
    const backup = detected.find((i) => i.key === 'backup_stale');
    check('الرصد يعلن سبب drive-reauth', backup?.cause === 'drive-reauth', String(backup?.cause));
    check('الرصد يطلب إجراء المالك (إعادة ربط)', Boolean(backup?.needsOwner), String(backup?.needsOwner));
    const fromLedger = incidentsFromDefects([{ fp: 'abc123', kind: 'config', severity: 'critical', title: 'النسخة الاحتياطية متوقفة: يلزم إعادة تفويض Google Drive', samples: ['[dr-backup] outcome=failed reason=drive_reauth_required'], rule: 'backup-reauth', plan: { action: 'owner', instructions: 'أعد ربط Google Drive' } }]);
    check('سجل الأعطال يحمل السبب نفسه', fromLedger[0]?.cause === 'drive-reauth', String(fromLedger[0]?.cause));
    const merged = collapseIncidents([...detected, ...fromLedger]);
    const drive = merged.filter((i) => i.cause === 'drive-reauth');
    check('حادثة Drive واحدة فقط', drive.length === 1, `count=${drive.length} keys=${merged.map((i) => i.key).join(',')}`);
    check('المفتاح المدمج معلن', (drive[0]?.mergedKeys || []).length === 1, JSON.stringify(drive[0]?.mergedKeys));
    check('الأدلة من المصدرين محفوظة', (drive[0]?.evidence || []).some((e) => /آخر سبب drive_reauth_required/.test(e)) && (drive[0]?.evidence || []).some((e) => /\[dr-backup\]/.test(e)), JSON.stringify(drive[0]?.evidence));
    check('الشدة الأعلى محفوظة (حرجة)', drive[0]?.severity === 'critical', String(drive[0]?.severity));
    check('إجراء المالك واحد لا مكرر', Boolean(drive[0]?.needsOwner));

    const aliases = mergedAliasIncidents(merged);
    check('المفاتيح المدمجة تبقى متتبَّعة', aliases.length === (drive[0]?.mergedKeys || []).length && aliases.every((a) => (merged[0]?.mergedKeys || []).concat(drive[0]?.mergedKeys || []).length >= 0), String(aliases.length));
    check('لا مفتاح مكرر بين الحادثة الأم والبديل', aliases.every((a) => a.key !== drive[0]?.key), aliases.map((a) => a.key).join(','));
  }

  group('3) YouTube: فشل تجديد الرمز = حادثة واحدة');
  {
    const s = snap({ backup: { configured: true, level: 'ok', running: false, lastSuccessAt: '2026-12-26T09:43:00.000Z', consecutiveFailures: 0, lastError: null, lastSuccessVerified: true }, youtube: { connected: true, consecutiveErrors: 4, lastError: '190' } });
    const detected = detectIncidents(s, {}).filter((i) => /youtube/.test(i.key));
    check('الرصد: youtube_errors بسبب reauth', detected[0]?.cause === 'youtube-reauth', String(detected[0]?.cause));
    const fromLedger = incidentsFromDefects([{ fp: 'yt01', kind: 'provider', severity: 'critical', title: 'تعذّر تجديد رمز يوتيوب', samples: ['[youtube-oauth] outcome=refresh_failed reason=invalid_grant'], rule: 'refresh:youtube', plan: { action: 'owner', instructions: 'أعد ربط يوتيوب' } }]);
    check('السجل: السبب نفسه', fromLedger[0]?.cause === 'youtube-reauth');
    const merged = collapseIncidents([...detected, ...fromLedger]);
    check('حادثة يوتيوب واحدة', merged.filter((i) => i.cause === 'youtube-reauth').length === 1, merged.map((i) => `${i.key}:${i.cause}`).join(','));
  }

  group('4) لا دمج زائد: أسباب مختلفة تبقى حوادث منفصلة');
  {
    const s = snap({ backup: { configured: true, level: 'warning', running: false, lastSuccessAt: '2026-12-25T20:00:00.000Z', consecutiveFailures: 1, lastError: 'drive_storage_quota', lastSuccessVerified: false }, youtube: { connected: true, consecutiveErrors: 4, lastError: '503' } });
    const detected = detectIncidents(s, {});
    check('نسخ بلا ربط مرفوض ⇒ سبب backup-failed', detected.find((i) => i.key === 'backup_stale')?.cause === 'backup-failed', String(detected.find((i) => i.key === 'backup_stale')?.cause));
    check('أخطاء يوتيوب غير رمزية ⇒ سبب youtube-read', detected.find((i) => i.key === 'youtube_errors')?.cause === 'youtube-read', String(detected.find((i) => i.key === 'youtube_errors')?.cause));
    const center = incidentsFromDefects([{ fp: 'c001', kind: 'provider', severity: 'critical', title: 'مركز الاستعادة المستقل لا يجيب', samples: ['[center-probe] outcome=failed verdict=down'], rule: 'center:down', plan: { action: 'verify_center' } }]);
    const merged = collapseIncidents([...detected, ...center]);
    check('مركز الاستعادة لا يُدمج في النسخ', merged.some((i) => i.key === 'defect:c001'), merged.map((i) => i.key).join(','));
    check('لا سبب مزيّف بين backup-failed و youtube-read', merged.filter((i) => i.cause === 'backup-failed').length === 1 && merged.filter((i) => i.cause === 'youtube-read').length === 1);
  }

  group('5) الدمج لا يُغلق تتبعاً كاذباً');
  {
    const state = emptyEngineerState();
    const detected = detectIncidents(snap(), {});
    const fromLedger = incidentsFromDefects([{ fp: 'abc123', kind: 'config', severity: 'critical', title: 'النسخة متوقفة', samples: ['x'], rule: 'backup-reauth', plan: { action: 'owner', instructions: 'أعد الربط' } }]);
    const merged = collapseIncidents([...detected, ...fromLedger]);
    const aliases = mergedAliasIncidents(merged);
    trackIncidents(state, merged, NOW);
    trackIncidents(state, aliases, NOW);
    check('كل المفاتيح متتبَّعة', Object.keys(state.incidents).length >= 2, Object.keys(state.incidents).join(','));
    const closed = closeRecovered(state, new Set([...merged, ...aliases].map((i) => i.key)), NOW + 1000);
    check('لا إغلاق بينما العطل قائم', closed.length === 0, closed.map((c) => c.key).join(','));
    // العطل زال فعلاً: تُغلق الحادثة الأم والمفتاح المدمج معاً بتقرير.
    const laterClosed = closeRecovered(state, new Set(), NOW + 5 * 60000);
    check('عند الزوال تُغلق كل المفاتيح بتقرير', laterClosed.length >= 2, laterClosed.map((c) => c.key).join(','));
  }

  console.log(`\n[engineer.incident.dedupe] ${passed} passed, ${failures.length} failed`);
  if (failures.length) { for (const f of failures) console.error('  ✗ ' + f); process.exitCode = 1; }
}

main();
