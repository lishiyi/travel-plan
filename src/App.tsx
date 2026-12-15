import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, CheckSquare, Ticket, Wallet, FolderKanban, RefreshCw } from 'lucide-react';
import { AppProvider, useApp, type TabKey } from './context/AppContext';
import { Toast } from './components/ui/Toast';
import { GlobalSearchSheet } from './components/search/GlobalSearchSheet';
import { ItineraryTab } from './components/tabs/ItineraryTab';
import { computeTripPhase } from './lib/ios';

const ChecklistsTab = lazy(() =>
  import('./components/tabs/ChecklistsTab').then((m) => ({ default: m.ChecklistsTab }))
);
const VaultTab = lazy(() =>
  import('./components/tabs/VaultTab').then((m) => ({ default: m.VaultTab }))
);
const ToolsTab = lazy(() =>
  import('./components/tabs/ToolsTab').then((m) => ({ default: m.ToolsTab }))
);
const TripsTab = lazy(() =>
  import('./components/tabs/TripsTab').then((m) => ({ default: m.TripsTab }))
);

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
  const prevTabRef = useRef<TabKey>(activeTab);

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
              className="shrink-0 min-h-[34px] px-3 rounded-xl font-semibold bg-[var(--accent-btn)] text-white flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              立即刷新
            </button>
          </div>
        </div>
      )}

      {/* Main scrollable content with safe bottom clearance */}
      <main className="flex-1 w-full main-bottom-pad">
        {activeTab === 'itinerary' && <ItineraryTab />}
        <Suspense fallback={<TabFallback />}>
          {activeTab === 'checklists' && <ChecklistsTab />}
          {activeTab === 'vault' && <VaultTab />}
          {activeTab === 'tools' && <ToolsTab />}
          {activeTab === 'trips' && <TripsTab />}
        </Suspense>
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
                ? 'bg-[var(--accent-btn)] text-white'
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
                        className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full ${badgeClass} text-[10px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-[var(--surface-canvas)]`}
                      >
                        {badgeText}
                      </span>
                    )}
                  </span>
                </span>
                <span className="text-[11px] leading-tight tracking-tight">{label}</span>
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

export const App: React.FC = () => (
  <AppProvider>
    <AppShell />
  </AppProvider>
);

export default App;
