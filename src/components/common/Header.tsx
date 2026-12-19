import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { apiService } from '../../services/api';
import { describeGeminiBadge } from '../../services/geminiBadge';
import { fmtDateTime } from '../../utils/displayTime';
import {
  Sparkles,
  Bell,
  Search,
  ChevronDown,
  UserCheck,
  PlusCircle,
  Menu,
  ShieldCheck,
  Building2,
  RefreshCw,
  LogOut,
  Shield,
  Mail,
  AlertTriangle,
  Info,
  MonitorPlay,
} from 'lucide-react';

interface HeaderProps {
  onOpenMobileMenu: () => void;
  /** يفتح «الشاشة الحية»: كل اللوحة الحية في شاشة واحدة فوق الواجهة (للمالك فقط). */
  onOpenLiveWall?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onOpenMobileMenu, onOpenLiveWall }) => {
  const {
    currentUser,
    logout,
    notificationBadge,
    setActiveTab,
    syncAllPlatforms,
    showToast,
    searchQuery,
    setSearchQuery,
  } = useApp();

  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  // حالة شارة Gemini (نص/دلالة/عنوان) — تُحسب من جسم /api/health الصادق، فلا
  // تخلط «الحماية فعّالة» بـ«المزود معطّل» (الجذر المُثبت لعرض الشارة القديمة).
  const [geminiBadge, setGeminiBadge] = useState(() => describeGeminiBadge(null));
  // مؤشر صحة عامة: نقطة صغيرة تعكس /api/health الحقيقية (ok / يحتاج انتباهاً).
  const [systemHealth, setSystemHealth] = useState<'checking' | 'ok' | 'attention'>('checking');

  React.useEffect(() => {
    let cancelled = false;
    const poll = () => {
      apiService.checkHealth()
        .then((h) => {
          if (cancelled) return;
          // حالة الشارة من جسم الصحة الصادق (تعذّر الجلب ⇒ «غير معروف» بلا ادّعاء).
          setGeminiBadge(describeGeminiBadge(h));
          // C3: 'offline' تعني تعذّر الجلب ⇒ «غير معروف» لا «Gemini غير مفعّل».
          if (!h || h.status === 'offline') {
            setSystemHealth('attention');
            return;
          }
          // status: 'ok' من الخادم = كل الأنظمة تعمل؛ غير ذلك (degraded) = يحتاج انتباهاً.
          setSystemHealth(h.status === 'ok' ? 'ok' : 'attention');
        })
        .catch(() => {
          if (cancelled) return;
          // C3: فشل الجلب ≠ «Gemini غير مفعّل». نُعلن «غير معروف» بدل ادّعاء حالة.
          setGeminiBadge(describeGeminiBadge(null));
          setSystemHealth('attention');
        });
    };
    poll();
    // C3: إعادة الجلب دورياً حتى لا تبقى الحالة قديمة بعد تغيّر الخادم.
    const timer = setInterval(poll, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  // ربط 2026-10-26: تنبيهات الخادم الحقيقية (pushNotification) لم تكن تصل لأي شاشة —
  // «إعادة ربط منصة مطلوبة» و«اقتراب حصة YouTube» و«تعثّر المراقب» كانت تُخزَّن بصمت.
  const [serverNotes, setServerNotes] = useState<any[]>([]);
  const [serverUnread, setServerUnread] = useState(0);
  const loadNotes = React.useCallback(() => {
    if (!currentUser) return;
    apiService.getNotifications()
      .then((r) => { setServerNotes(r.notifications); setServerUnread(r.unread); })
      .catch(() => { /* الشارة تبقى على آخر قيمة معروفة */ });
  }, [currentUser]);
  React.useEffect(() => {
    loadNotes();
    const t = setInterval(() => { if (document.visibilityState === 'visible') loadNotes(); }, 60_000);
    return () => clearInterval(t);
  }, [loadNotes]);
  const openNote = (n: any) => {
    if (!n.read) {
      setServerNotes((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setServerUnread((u) => Math.max(0, u - 1));
      apiService.markNotificationRead(n.id).catch(() => loadNotes());
    }
    if (typeof n.link === 'string' && /^[a-z_]+$/.test(n.link)) { setActiveTab(n.link); setNotificationsOpen(false); }
  };
  const readAll = () => {
    setServerNotes((xs) => xs.map((x) => ({ ...x, read: true })));
    setServerUnread(0);
    apiService.markAllNotificationsRead().catch(() => loadNotes());
  };
  const unreadNotes = serverNotes.filter((n) => !n.read).slice(0, 8);

  const totalNotifications =
    notificationBadge.pendingReviews + notificationBadge.unreadMessages + serverUnread;

  const handleSync = () => {
    setIsSyncing(true);
    syncAllPlatforms();
    setTimeout(() => setIsSyncing(false), 800);
  };

  return (
    <header className="sticky top-0 z-40 glass-strong border-x-0 border-t-0 px-3 sm:px-4 lg:px-8 py-3 transition-colors">
      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-4">
        {/* Right side (in RTL, this is the start): Mobile Toggle + Title + AI Indicator */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={onOpenMobileMenu}
            className="lg:hidden p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
            aria-label="فتح القائمة"
          >
            <Menu className="w-6 h-6" />
          </button>

          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center shadow-lg shadow-emerald-500/20 text-white font-bold text-lg">
              غ
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-extrabold text-base sm:text-lg tracking-tight text-white flex items-center gap-1.5 whitespace-nowrap">
                  الغرابي <span className="text-emerald-400">AI</span>
                </h1>
                {/* مؤشر صحة عامة (من /api/health الحقيقية): نقطة صغيرة يراها المالك فوراً. */}
                <span
                  className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800/80 border border-slate-700 text-slate-300 font-medium"
                  title={
                    systemHealth === 'checking'
                      ? 'جارٍ فحص حالة النظام…'
                      : systemHealth === 'ok'
                        ? 'كل الأنظمة تعمل'
                        : 'النظام يحتاج انتباهاً'
                  }
                  aria-label={
                    systemHealth === 'checking'
                      ? 'جارٍ فحص حالة النظام'
                      : systemHealth === 'ok'
                        ? 'حالة النظام: كل الأنظمة تعمل'
                        : 'حالة النظام: يحتاج انتباهاً'
                  }
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      systemHealth === 'checking'
                        ? 'bg-slate-400 animate-pulse'
                        : systemHealth === 'ok'
                          ? 'bg-emerald-400'
                          : 'bg-amber-400'
                    }`}
                  />
                  {systemHealth === 'checking' ? 'فحص' : systemHealth === 'ok' ? 'سليم' : 'تنبيه'}
                </span>
                <span
                  className={`hidden sm:inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-medium border ${
                    geminiBadge.tone === 'enabled'
                      ? 'bg-emerald-950/80 border-emerald-500/30 text-emerald-300'
                      : geminiBadge.tone === 'deterministic'
                        ? 'bg-sky-950/80 border-sky-500/30 text-sky-300'
                        : 'bg-slate-800/80 border-slate-700 text-slate-300'
                  }`}
                  title={geminiBadge.title}
                  aria-label={geminiBadge.title}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${geminiBadge.tone === 'enabled' ? 'bg-emerald-400 animate-pulse' : geminiBadge.tone === 'deterministic' ? 'bg-sky-400' : 'bg-slate-400'}`}></span>
                  {geminiBadge.label}
                </span>
                {/* زر «الشاشة الحية»: يفتح اللوحة الحية كاملة في شاشة واحدة بلا تمرير (للمالك). */}
                {currentUser?.role === 'owner' && onOpenLiveWall && (
                  <button
                    type="button"
                    onClick={() => {
                      // ملء الشاشة يُطلب داخل النقرة نفسها (شرط المتصفح)، وعلى الشاشات الكبيرة فقط.
                      try {
                        if (window.innerWidth >= 900 && !document.fullscreenElement) {
                          void document.documentElement.requestFullscreen?.().catch(() => undefined);
                        }
                      } catch { /* ملء الشاشة اختياري */ }
                      onOpenLiveWall();
                    }}
                    title="الشاشة الحية — كل التنبيهات والإشعارات والأعمال في شاشة واحدة (Esc للإغلاق)"
                    aria-label="فتح الشاشة الحية: اللوحة الحية كاملة في شاشة واحدة"
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-bold border bg-fuchsia-950/70 border-fuchsia-400/50 text-fuchsia-200 hover:bg-fuchsia-900/70 hover:text-white shadow-[0_0_12px_rgba(232,121,249,0.35)] transition cursor-pointer"
                  >
                    <MonitorPlay className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">الشاشة الحية</span>
                    <span className="w-1.5 h-1.5 rounded-full bg-fuchsia-400 animate-pulse" aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                مركز الذكاء الموحد لمعرض الغرابي للتقسيط
              </p>
            </div>
          </div>
        </div>

        {/* Center: Search & Quick Stat */}
        <form
          className="hidden md:flex items-center flex-1 max-w-md mx-4"
          onSubmit={(e) => {
            e.preventDefault();
            const term = searchQuery.trim();
            if (term.length < 2) {
              showToast('اكتب كلمتين على الأقل للبحث');
              return;
            }
            setActiveTab('search');
          }}
        >
          <div className="relative w-full">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث عن منتج، قسط، منشور، أو عميل..."
              aria-label="بحث موحّد في النظام"
              className="w-full bg-slate-950/60 border border-slate-800 rounded-xl py-2 pr-9 pl-4 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/60 transition"
            />
          </div>
        </form>

        {/* Left side (in RTL, this is the end): Quick Actions, Notifications, Role Switcher */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          {/* Quick Create Button */}
          <button
            onClick={() => setActiveTab('content')}
            className="flex items-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white px-2.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold shadow-md shadow-emerald-900/30 transition active:scale-95 cursor-pointer shrink-0"
          >
            <Sparkles className="w-4 h-4 text-emerald-200" />
            <span className="hidden sm:inline">إنشاء محتوى ذكي</span>
            <span className="sm:hidden">إنشاء</span>
          </button>

          {/* Sync Button */}
          <button
            onClick={handleSync}
            title="مزامنة الحسابات والمنصات"
            className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 text-slate-300 hover:text-emerald-400 transition"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-emerald-400' : ''}`} />
          </button>

          {/* Notifications Popover */}
          <div className="relative">
            <button
              onClick={() => setNotificationsOpen(!notificationsOpen)}
              className="relative p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 text-slate-300 transition"
            >
              <Bell className="w-4 h-4" />
              {totalNotifications > 0 && (
                <span className="absolute -top-1 -right-1 w-5 h-5 bg-rose-500 text-white rounded-full text-[10px] font-bold flex items-center justify-center animate-bounce">
                  {totalNotifications}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-72 sm:w-80 glass rounded-2xl shadow-2xl shadow-black/80 p-3 z-50 animate-in fade-in slide-in-from-top-2">
                <div className="flex items-center justify-between pb-2 border-b border-slate-800 text-xs text-slate-400 font-medium">
                  <span>تنبيهات النظام اللحظية</span>
                  <span className="text-emerald-400 font-semibold">{totalNotifications} جديد</span>
                </div>
                <div className="space-y-2 py-2 max-h-64 overflow-y-auto">
                  {notificationBadge.pendingReviews > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('approval');
                        setNotificationsOpen(false);
                      }}
                      aria-label={`${notificationBadge.pendingReviews} منشورات تحتاج مراجعة وموافقة — افتح الاعتماد`}
                      className="w-full text-right min-h-[44px] p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/30 text-amber-200 text-xs cursor-pointer hover:bg-amber-900/40 transition flex items-start gap-2"
                    >
                      <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-amber-300">
                          {notificationBadge.pendingReviews} منشورات تحتاج مراجعة وموافقة
                        </p>
                        <p className="text-[11px] text-amber-200/80">انقر للاعتماد أو التعديل قبل النشر</p>
                      </div>
                    </button>
                  )}

                  {notificationBadge.unreadMessages > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('customers');
                        setNotificationsOpen(false);
                      }}
                      aria-label={`${notificationBadge.unreadMessages} استفسارات عملاء جديدة — افتح الزبائن`}
                      className="w-full text-right min-h-[44px] p-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-emerald-200 text-xs cursor-pointer hover:bg-emerald-900/40 transition flex items-start gap-2"
                    >
                      <Building2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-emerald-300">
                          {notificationBadge.unreadMessages} استفسارات عملاء جديدة
                        </p>
                        <p className="text-[11px] text-emerald-200/80">
                          استفسارات واردة عبر قنوات التواصل المربوطة
                        </p>
                      </div>
                    </button>
                  )}

                  {unreadNotes.map((n) => {
                    const crit = n.severity === 'critical', warn = n.severity === 'warning';
                    const cls = crit ? 'bg-rose-950/40 border-rose-500/30 text-rose-200' : warn ? 'bg-amber-950/30 border-amber-500/25 text-amber-100' : 'bg-slate-800/60 border-slate-700 text-slate-200';
                    return (
                      <button type="button" key={n.id} onClick={() => openNote(n)} className={`w-full text-right p-2.5 rounded-xl border text-xs flex items-start gap-2 transition hover:brightness-125 ${cls}`}>
                        {crit || warn ? <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${crit ? 'text-rose-400' : 'text-amber-400'}`} /> : <Info className="w-4 h-4 shrink-0 mt-0.5 text-sky-400" />}
                        <span className="min-w-0">
                          <span className="block font-semibold">{n.title}</span>
                          {n.body && <span className="block text-[11px] opacity-80 leading-5 break-words">{String(n.body).slice(0, 220)}</span>}
                          <span className="block text-[10px] opacity-60 mt-0.5">{fmtDateTime(n.createdAt)}</span>
                        </span>
                      </button>
                    );
                  })}
                  {serverUnread > unreadNotes.length && (
                    <p className="text-[11px] text-slate-400 px-1">و{serverUnread - unreadNotes.length} تنبيهات أقدم غير مقروءة.</p>
                  )}
                  {totalNotifications === 0 && (
                    <p className="p-2.5 text-xs text-slate-400 text-center">لا تنبيهات جديدة.</p>
                  )}
                  {serverUnread > 0 && (
                    <button type="button" onClick={readAll} className="w-full text-center text-[11px] text-emerald-300 hover:underline py-1">تعليم الكل كمقروء</button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Authenticated User Profile & Logout */}
          <div className="relative">
            <button
              onClick={() => setRoleDropdownOpen(!roleDropdownOpen)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/60 transition cursor-pointer"
            >
              {currentUser?.avatar ? (
                <img
                  src={currentUser.avatar}
                  alt={currentUser.name}
                  className="w-7 h-7 rounded-lg object-cover border border-emerald-500/40"
                />
              ) : (
                <div className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-400 font-bold text-xs flex items-center justify-center border border-emerald-500/40">
                  {currentUser?.name?.charAt(0) || 'م'}
                </div>
              )}
              <div className="text-right hidden xl:block">
                <p className="text-xs font-bold text-white leading-tight">{currentUser?.name}</p>
                <p className="text-[10px] text-emerald-400 leading-tight flex items-center gap-1 justify-end">
                  {currentUser?.role === 'owner' && <Shield className="w-2.5 h-2.5 text-amber-400" />}
                  {currentUser?.roleTitleArabic}
                </p>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {roleDropdownOpen && (
              <div className="absolute left-0 mt-2 w-64 glass rounded-2xl shadow-2xl p-3 z-50 animate-in fade-in space-y-3">
                <div className="flex items-center gap-2.5 pb-2 border-b border-slate-800">
                  {currentUser?.avatar ? (
                    <img
                      src={currentUser.avatar}
                      alt={currentUser.name}
                      className="w-9 h-9 rounded-xl object-cover border border-slate-700"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 font-bold text-sm flex items-center justify-center border border-emerald-500/40">
                      {currentUser?.name?.charAt(0) || 'م'}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="font-bold text-xs text-white truncate">{currentUser?.name}</p>
                      {currentUser?.role === 'owner' ? (
                        <span className="text-[9px] bg-amber-500/20 text-amber-300 px-1.5 py-0.2 rounded border border-amber-500/30 font-bold">
                          Owner
                        </span>
                      ) : (
                        <span className="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded border border-emerald-500/30 font-bold">
                          موثق
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 truncate dir-ltr text-right mt-0.5">{currentUser?.email}</p>
                  </div>
                </div>

                <div className="text-[11px] text-slate-300 bg-slate-950/60 p-2.5 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between items-center text-slate-400">
                    <span>الرتبة المعتمدة:</span>
                    <strong className="text-emerald-400">{currentUser?.roleTitleArabic}</strong>
                  </div>
                  <div className="flex justify-between items-center text-slate-400">
                    <span>حالة الحساب:</span>
                    <span className="text-emerald-400 font-semibold flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-emerald-400" />
                      نشط ومصادق
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    setRoleDropdownOpen(false);
                    await logout();
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 text-rose-400" />
                  <span>تسجيل الخروج الآمن</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
