import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarDays,
  CheckSquare,
  FolderKanban,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Ticket,
  Wallet,
} from 'lucide-react';
import { AppProvider, useApp, type TabKey } from './context/AppContext';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { Toast } from './components/ui/Toast';
import { GlobalSearchSheet } from './components/search/GlobalSearchSheet';
import { ItineraryTab } from './components/tabs/ItineraryTab';
import { getAllTrips } from './lib/db';
import { computeTripPhase } from './lib/ios';
import type { Trip } from './types/trip';

function createLazyTabs() {
  return {
    ChecklistsTab: lazy(() =>
      import('./components/tabs/ChecklistsTab').then((m) => ({ default: m.ChecklistsTab }))
    ),
    VaultTab: lazy(() =>
      import('./components/tabs/VaultTab').then((m) => ({ default: m.VaultTab }))
    ),
    ToolsTab: lazy(() =>
      import('./components/tabs/ToolsTab').then((m) => ({ default: m.ToolsTab }))
    ),
    TripsTab: lazy(() =>
      import('./components/tabs/TripsTab').then((m) => ({ default: m.TripsTab }))
    ),
  };
}

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'itinerary', label: '行程', icon: CalendarDays },
  { key: 'checklists', label: '清单', icon: CheckSquare },
  { key: 'vault', label: '票夹', icon: Ticket },
  { key: 'tools', label: '记账工具', icon: Wallet },
  { key: 'trips', label: '行程库', icon: FolderKanban },
];

const TabFallback: React.FC = () => (
  <div className="px-4 py-12 flex flex-col items-center justify-center gap-3 text-sm text-[#5B6472] dark:text-[#9CA3AF]">
    <div className="w-6 h-6 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
    <span>加载模块中…</span>
  </div>
);

const AppShell: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    activeTrip,
    focusedHotelId,
    pendingNavTarget,
    preferences,
    loading,
    pendingUpdate,
    applyPendingUpdate,
    unsyncedCount,
  } = useApp();
  const isVibrant = preferences.colorStyle === 'vibrant';
  const [shieldSettled, setShieldSettled] = useState(false);
  const [tabRetryCount, setTabRetryCount] = useState(0);
  const prevTabRef = useRef<TabKey>(activeTab);

  // Recreate lazy wrappers only when user explicitly retries after a chunk failure
  const lazyTabs = useMemo(() => createLazyTabs(), [tabRetryCount]);
  const { ChecklistsTab, VaultTab, ToolsTab, TripsTab } = lazyTabs;

  // Trigger a 1-frame top: 5px -> 0px settle so iOS 26/27 WebKit registers the solid top edge on launch
  useEffect(() => {
    const id = requestAnimationFrame(() => setShieldSettled(true));
    return () => cancelAnimationFrame(id);
  }, []);

  // Reset scroll position to top when switching tabs, preserving deep-link scroll targeting
  useEffect(() => {
    if (prevTabRef.current === activeTab) return;
    prevTabRef.current = activeTab;
    if ((activeTab === 'vault' && focusedHotelId) || pendingNavTarget) return;
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeTab, focusedHotelId, pendingNavTarget]);

  const criticalPreTripRemaining = useMemo(() => {
    if (!activeTrip) return 0;
    if (computeTripPhase(activeTrip).kind !== 'before') return 0;
    let count = 0;
    for (const section of activeTrip.checklists.preTrip) {
      for (const item of section.items) {
        if (item.priority === 'critical' && !item.checked) {
          count += 1;
        }
      }
    }
    return count;
  }, [activeTrip]);

  if (loading || !activeTrip) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-[var(--surface-canvas)] text-[#5B6472] dark:text-[#9CA3AF]">
        <div className="w-7 h-7 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
        <p className="text-sm font-medium">正在读取离线行程库…</p>
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full max-w-lg mx-auto relative flex flex-col bg-[var(--surface-canvas)]">
      {/* Solid opaque top edge shield for iOS Standalone PWA (suppresses system progressive blur) */}
      <div
        aria-hidden="true"
        className="standalone-top-shield"
        style={{ top: shieldSettled ? 0 : 5 }}
      />

      {/* Incremental PWA delta update banner */}
      {pendingUpdate && (
        <div className="sticky top-0 z-40 px-4 pb-2 bg-[var(--surface-canvas)] safe-top">
          <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-[#14181F] text-white dark:bg-[#F3F4F6] dark:text-[#14181F] text-xs shadow-md">
            <span className="truncate">新版本资源已增量预热，点击秒级更新</span>
            <button
              type="button"
              onClick={applyPendingUpdate}
              className="shrink-0 min-h-[44px] px-3.5 rounded-xl font-semibold bg-[var(--accent-btn)] text-white flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              立即刷新
            </button>
          </div>
        </div>
      )}

      {/* Main scrollable content with safe bottom clearance */}
      <main className="flex-1 w-full main-bottom-pad">
        <ErrorBoundary
          resetKey={activeTab}
          autoReloadOnChunkError
          title="离线资源缺失或页面加载失败"
          description="当前标签页资源加载中断或渲染异常。可先尝试重试加载，或刷新应用重新拉取资源。"
          onReset={() => setTabRetryCount((c) => c + 1)}
        >
          {activeTab === 'itinerary' && <ItineraryTab />}
          <Suspense fallback={<TabFallback />}>
            {activeTab === 'checklists' && <ChecklistsTab />}
            {activeTab === 'vault' && <VaultTab />}
            {activeTab === 'tools' && <ToolsTab />}
            {activeTab === 'trips' && <TripsTab />}
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Bottom frosted-glass iOS Tab Bar */}
      <nav
        aria-label="主导航"
        className="fixed bottom-0 inset-x-0 z-40 frosted-bar border-t border-black/[0.08] dark:border-white/[0.09] safe-bottom"
      >
        <div className="max-w-lg mx-auto grid grid-cols-5 px-1 pt-1">
          {TABS.map(({ key, label, icon: Icon }) => {
            const selected = activeTab === key;
            const badgeCount =
              key === 'checklists'
                ? criticalPreTripRemaining
                : key === 'trips'
                  ? unsyncedCount
                  : 0;
            const badgeText = badgeCount > 9 ? '9+' : String(badgeCount);
            const badgeClass =
              key === 'trips'
                ? 'bg-amber-600 text-white'
                : 'bg-rose-600 text-white';
            const badgeLabel =
              key === 'trips'
                ? `${badgeCount} 项本地变更尚未同步`
                : `${badgeCount} 项重要行前待办未完成`;
            return (
              <button
                key={key}
                id={`tab-btn-${key}`}
                type="button"
                onClick={() => setActiveTab(key)}
                aria-current={selected ? 'page' : undefined}
                className={`min-h-[50px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                  selected
                    ? 'text-[var(--accent-text)] font-semibold'
                    : 'text-[#5B6472] dark:text-[#9CA3AF] font-medium'
                }`}
              >
                <span
                  className={`relative inline-flex items-center justify-center rounded-full transition-all duration-200 ${
                    selected && isVibrant ? 'px-3.5 py-1 bg-[var(--accent-soft)]' : 'px-1.5 py-0.5'
                  }`}
                >
                  <span className="relative inline-flex items-center justify-center">
                    <Icon className={`w-[22px] h-[22px] transition-transform ${selected ? 'scale-105' : ''}`} />
                    {badgeCount > 0 && (
                      <span
                        id={`tab-badge-${key}`}
                        aria-label={badgeLabel}
                        className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full ${badgeClass} text-[11px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-[var(--surface-canvas)]`}
                      >
                        {badgeText}
                      </span>
                    )}
                  </span>
                </span>
                <span className="text-xs leading-tight tracking-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <GlobalSearchSheet />
      <Toast />
    </div>
  );
};

const AppCrashRecovery: React.FC<{ onReset: () => void }> = ({ onReset }) => {
  const { trips, activeTrip, selectTrip, resetDemoTrip } = useApp();
  const [storedTrips, setStoredTrips] = useState<Trip[]>([]);
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getAllTrips()
      .then((all) => {
        if (!cancelled) setStoredTrips(all);
      })
      .catch(() => {
        // Ignore IDB fallback errors
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const availableTrips = trips.length > 0 ? trips : storedTrips;
  const otherTrips = availableTrips.filter((t) => t.id !== activeTrip?.id);

  const handleSwitchTrip = (tripId: string) => {
    selectTrip(tripId);
    onReset();
  };

  const handleSwitchToDemo = async () => {
    setBusyAction(true);
    try {
      await resetDemoTrip();
      onReset();
    } catch {
      window.location.reload();
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="min-h-dvh w-full max-w-lg mx-auto px-4 py-10 flex items-center justify-center bg-[var(--surface-canvas)] safe-top safe-bottom">
      <div
        role="alert"
        className="w-full surface-card rounded-2xl p-5 border border-black/[0.08] dark:border-white/[0.1] space-y-5"
      >
        <div className="text-center space-y-2">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-base font-bold text-[#14181F] dark:text-[#F3F4F6]">
            页面渲染异常，已启动安全恢复
          </h1>
          <p className="text-[13px] leading-relaxed text-[#5B6472] dark:text-[#9CA3AF]">
            {activeTrip?.title
              ? `当前行程「${activeTrip.title}」的数据可能不完整或损坏。你可以重试加载，或切换到其他行程以恢复使用。`
              : '当前页面渲染遇到未捕获异常。你可以重试加载，或切换其他可用行程。'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onReset}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4 shrink-0" />
            重试加载
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[44px] px-3.5 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-[#14181F] dark:text-[#F3F4F6] text-sm font-semibold flex items-center justify-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4 shrink-0" />
            刷新应用
          </button>
        </div>

        <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
            <ArrowRightLeft className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <span>切换到其他行程</span>
          </div>

          {otherTrips.length > 0 ? (
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {otherTrips.map((trip) => (
                <button
                  key={trip.id}
                  type="button"
                  onClick={() => handleSwitchTrip(trip.id)}
                  className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.07] dark:hover:bg-white/[0.1] text-left flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6] truncate">
                      {trip.title || trip.id}
                    </p>
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                      {trip.destination || '本地行程'}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-[var(--accent-text)]">
                    切换
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              本机暂无其他可用行程，可切回内置京都演示行程继续使用。
            </p>
          )}

          <button
            type="button"
            disabled={busyAction}
            onClick={() => void handleSwitchToDemo()}
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            {busyAction ? '正在切回演示行程…' : '切回内置演示行程'}
          </button>
        </div>
      </div>
    </div>
  );
};

const RootBoundaryShell: React.FC = () => {
  const { activeTrip } = useApp();
  return (
    <ErrorBoundary
      resetKey={activeTrip?.id ?? 'none'}
      autoReloadOnChunkError
      fallback={({ reset }) => <AppCrashRecovery onReset={reset} />}
    >
      <AppShell />
    </ErrorBoundary>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <RootBoundaryShell />
  </AppProvider>
);

export default App;
