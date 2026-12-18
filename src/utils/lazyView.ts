import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { isStaleChunkError, reloadForNewVersion } from './staleChunk';

/**
 * تحميل شاشة مؤجَّل مع إصلاح ذاتي لفشل الـchunk (2026-12-18).
 *
 * حاجز الانهيار يعالج الخطأ بعد وصوله إلى React، لكن React.lazy يستلم الوحدة
 * الفارغة أولاً في بعض المتصفحات فتظهر «e._result is undefined». هنا يُلتقط فشل
 * الاستيراد نفسه: إن كان ملف نسخة سابقة نبدأ إعادة تحميل واحدة محمية بحارس
 * الدقيقة ونُبقي Suspense معلّقاً حتى تغادر الصفحة؛ وإن كان خطأً حقيقياً يُرمى
 * كما هو ليبلغه حاجز الانهيار.
 */
export async function loadView<T>(factory: () => Promise<T>): Promise<T> {
  try {
    return await factory();
  } catch (e) {
    if (isStaleChunkError(e) && reloadForNewVersion()) {
      return new Promise<T>(() => { /* الصفحة تُعاد تحميلها الآن */ });
    }
    throw e;
  }
}

export function lazyView<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(() => loadView(factory));
}
