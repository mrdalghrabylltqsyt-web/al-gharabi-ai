/**
 * خريطة الوجهات الواحدة لكل عنصر أحمر/تنبيه في اللوحة (واجهة فقط).
 *
 * لا منطق تنبيهات هنا: كل مدخل يشير إلى شاشة موجودة فعلاً (حالة في switch العرض
 * بـApp.tsx) وهدف تمرير/تمييز داخل الشاشة. تُستهلك من غرفة العقل الحية ومركز
 * القيادة ولوحة التحكم، فلا يبقى عنصر أحمر بلا زر أو زر بلا وجهة.
 */
import { focusFeature } from './featureSearch';

export type AnchorKind = 'panel' | 'tab';

export interface Destination {
  /** معرّف التبويب = حالة عرض حقيقية في App.tsx. */
  tab: string;
  /** عنوان/aria-label يُمرَّر إليه ويُبرَز بعد فتح الشاشة. */
  anchor?: string | null;
  anchorKind?: AnchorKind;
  /** نص الزر العربي الواضح. */
  label: string;
  /** سبب التعطيل حين لا توجد شاشة صالحة (لا زر ميت). */
  disabledReason?: string;
}

/** أسماء المنصات كما يرسلها الخادم (displayName) — هدف التمرير في مركز الربط. */
export const PLATFORM_DISPLAY_NAME: Record<string, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  threads: 'Threads',
  tiktok: 'TikTok',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp Business',
  x: 'X',
  snapchat: 'Snapchat',
  google_business: 'Google Business Profile',
};

/** الأسماء العربية للعرض في أزرار المنصات. */
export const PLATFORM_LABEL_AR: Record<string, string> = {
  facebook: 'فيسبوك',
  instagram: 'إنستغرام',
  youtube: 'يوتيوب',
  threads: 'ثريدز',
  tiktok: 'تيك توك',
  telegram: 'تيليغرام',
  whatsapp: 'واتساب للأعمال',
  x: 'X',
  snapchat: 'سناب شات',
  google_business: 'Google Business',
};

export const platformAnchor = (id: string): string => `منصة ${PLATFORM_DISPLAY_NAME[id] || id}`;

/** وجهة أي منصة: مركز ربط المنصات عند بطاقة المنصة نفسها. */
export function platformDestination(id: string): Destination {
  const ar = PLATFORM_LABEL_AR[id] || PLATFORM_DISPLAY_NAME[id] || id;
  return {
    tab: 'platform_connections',
    anchor: platformAnchor(id),
    anchorKind: 'panel',
    label: `اربط ${ar}`,
  };
}

/** عناوين بطاقات مفاتيح المراقبين في مركز السيطرة (هدف التمرير). */
const WATCHER_TITLE: Record<string, string> = {
  youtube: 'مراقب يوتيوب',
  meta: 'مراقب فيسبوك/إنستغرام',
  telegram: 'مراقب تيليغرام',
};

/**
 * وجهة تنبيه النظام. تُغطّي كل معرّفات buildSystemAlerts (الثابتة والبادئات
 * الديناميكية)؛ أي معرّف جديد بلا وجهة يعود معطّلاً بسبب مكتوب، واختبار
 * «لا أزرار ميتة» يفشل عليه.
 */
export function alertDestination(id: string, link?: string | null): Destination {
  if (id === 'backup-stale') {
    return { tab: 'cloud_backup', anchor: 'النسخ السحابي والاستعادة', anchorKind: 'panel', label: 'أعد ربط Google Drive' };
  }
  if (id === 'pending-replies') return { tab: 'commercial_inbox', anchor: 'صندوق الزبائن', anchorKind: 'panel', label: 'افتح صندوق الزبائن' };
  if (id === 'notifications-critical') return { tab: 'live_room', anchor: 'مركز السيطرة والأمان', anchorKind: 'panel', label: 'اعرض الحرجة' };
  if (id === 'escalations-open') return { tab: 'social_manager', anchor: 'التصعيدات البشرية', anchorKind: 'panel', label: 'اعرض الحالات' };
  if (id.startsWith('ingest-')) return platformDestination(id.slice('ingest-'.length));
  if (id.startsWith('watcher-paused-')) {
    const key = id.slice('watcher-paused-'.length);
    return { tab: 'live_room', anchor: WATCHER_TITLE[key] || 'مركز السيطرة والأمان', anchorKind: 'panel', label: 'افتح مفتاح المراقب' };
  }
  if (id === 'db-tls' || id === 'storage-failing') {
    return { tab: 'system', anchor: 'سلامة النظام', anchorKind: 'panel', label: 'افتح مراقبة النظام' };
  }
  if (id === 'owner-email') return { tab: 'system', anchor: 'تنبيه المالك الخارجي', anchorKind: 'panel', label: 'افتح حالة التنبيه' };
  if (id === 'owner-telegram') return { tab: 'system', anchor: 'تنبيه المالك الخارجي', anchorKind: 'panel', label: 'افتح ربط تيليغرام' };
  if (id === 'jobs-failed') return { tab: 'calendar', anchor: 'طابور مهام النشر', anchorKind: 'panel', label: 'افتح مهام النشر' };
  if (id === 'platforms') return { tab: 'platform_connections', label: 'افتح مركز الربط' };
  if (id === 'messages' || id === 'inquiries-24h') return { tab: 'customers', label: 'افتح الزبائن' };
  if (id === 'commercial-killed') return { tab: 'commercial_kill_switch', anchor: 'مفتاح الإيقاف الطارئ', anchorKind: 'panel', label: 'افتح مفتاح العقل التجاري' };
  if (id === 'send-mode-auto') return { tab: 'commercial_inbox', anchor: 'صندوق الزبائن', anchorKind: 'panel', label: 'افتح صندوق الزبائن' };
  // احتياطي أمين: رابط التبويب القادم من الخادم إن كان تبويباً حقيقياً.
  if (link && /^[a-z_]+$/.test(link) && link !== 'live_room') return { tab: link, label: 'افتح' };
  return { tab: 'live_room', label: 'لا وجهة', disabledReason: 'لا توجد شاشة إصلاح مخصصة لهذا التنبيه.' };
}

/** وجهة صف دورة 24/7 غير سليمة. */
export function cycleDestination(key: string): Destination {
  switch (key) {
    case 'youtube': return platformDestination('youtube');
    case 'meta': return platformDestination('facebook');
    case 'telegram': return platformDestination('telegram');
    case 'brain': return { tab: 'central_brain', label: 'افتح العقل المركزي' };
    case 'commercial': return { tab: 'commercial_kill_switch', anchor: 'مفتاح الإيقاف الطارئ', anchorKind: 'panel', label: 'افتح مفتاح العقل التجاري' };
    case 'metrics': return { tab: 'system', anchor: 'سلامة النظام', anchorKind: 'panel', label: 'افتح مراقبة النظام' };
    case 'backup': return { tab: 'cloud_backup', anchor: 'النسخ السحابي والاستعادة', anchorKind: 'panel', label: 'افتح التعافي والنسخ' };
    default: return { tab: 'live_room', label: 'لا وجهة', disabledReason: 'لا توجد شاشة إصلاح لهذه الدورة.' };
  }
}

/** وجهة بند «حارس المشروع» (ثغرة/توقع) بحسب قسم الدورية. */
export function patrolModuleDestination(module: string): Destination {
  switch (module) {
    case 'owner': return { tab: 'system', anchor: 'تنبيه المالك الخارجي', anchorKind: 'panel', label: 'افتح تنبيه المالك' };
    case 'auth':
    case 'monitor':
    case 'storage':
    case 'core': return { tab: 'system', anchor: 'سلامة النظام', anchorKind: 'panel', label: 'افتح مراقبة النظام' };
    case 'agents': return { tab: 'central_brain', label: 'افتح العقل المركزي' };
    case 'platforms':
    case 'external': return { tab: 'platform_connections', label: 'افتح مركز الربط' };
    case 'gate': return { tab: 'commercial_inbox', anchor: 'صندوق الزبائن', anchorKind: 'panel', label: 'افتح بوابة الموافقة' };
    case 'automation': return { tab: 'calendar', anchor: 'طابور مهام النشر', anchorKind: 'panel', label: 'افتح مهام النشر' };
    case 'backup': return { tab: 'cloud_backup', anchor: 'النسخ السحابي والاستعادة', anchorKind: 'panel', label: 'افتح التعافي والنسخ' };
    case 'memory': return { tab: 'analytics', label: 'افتح التحليلات' };
    case 'products': return { tab: 'database', label: 'افتح قاعدة بيانات المعرض' };
    case 'customers': return { tab: 'customers', label: 'افتح الزبائن' };
    default: return { tab: 'live_room', label: 'لا وجهة', disabledReason: 'لا توجد شاشة إصلاح لهذا القسم.' };
  }
}

/** وجهة بند «جاهزية البيع» (نفس شاشات readinessTargetTab + تمرير للعنصر). */
export function readinessDestination(id: string): Destination | null {
  if (id === 'customers-waiting') return { tab: 'commercial_inbox', anchor: 'صندوق الزبائن', anchorKind: 'panel', label: 'افتح صندوق الزبائن' };
  if (id.startsWith('platform-')) return platformDestination(id.slice('platform-'.length));
  if (id === 'no-sales-channel') return { tab: 'platform_connections', label: 'افتح مركز الربط' };
  if (id.startsWith('comments-')) return platformDestination(id.slice('comments-'.length));
  if (id === 'owner-alerts') return { tab: 'system', anchor: 'تنبيه المالك الخارجي', anchorKind: 'panel', label: 'افتح حالة التنبيه' };
  if (id === 'owner-telegram') return { tab: 'system', anchor: 'تنبيه المالك الخارجي', anchorKind: 'panel', label: 'افتح ربط تيليغرام' };
  if (id === 'commercial-brain') return { tab: 'commercial_kill_switch', anchor: 'مفتاح الإيقاف الطارئ', anchorKind: 'panel', label: 'افتح مفتاح العقل التجاري' };
  if (id === 'ready-jobs') return { tab: 'calendar', anchor: 'طابور مهام النشر', anchorKind: 'panel', label: 'افتح مهام النشر' };
  if (id.startsWith('stale-marketing')) return { tab: 'content', label: 'افتح مركز المحتوى' };
  if (id === 'backup') return { tab: 'cloud_backup', anchor: 'النسخ السحابي والاستعادة', anchorKind: 'panel', label: 'أعد ربط Google Drive' };
  if (id.startsWith('publish-')) return { tab: 'content', label: 'افتح مركز المحتوى' };
  if (id === 'send-mode') return { tab: 'commercial_inbox', anchor: 'صندوق الزبائن', anchorKind: 'panel', label: 'افتح صندوق الزبائن' };
  if (id === 'gemini') return { tab: 'system', anchor: 'سلامة النظام', anchorKind: 'panel', label: 'افتح مراقبة النظام' };
  if (id === 'youtube-only-mode') return platformDestination('youtube');
  return null;
}

/** ينفّذ وجهة: يفتح التبويب ثم يمرّر للعنصر ويبرزه. */
export function goToDestination(dest: Destination | null | undefined, setActiveTab: (tab: string) => void): boolean {
  if (!dest || dest.disabledReason) return false;
  setActiveTab(dest.tab);
  if (dest.anchor) focusFeature(dest.anchor, dest.anchorKind || 'panel');
  return true;
}
