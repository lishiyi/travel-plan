import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AppPreferences, Trip } from '../types/trip';
import type { SearchTarget } from '../lib/search';
import { createDemoTrip } from '../data/demoTrip';
import { deriveThemeTokens } from '../lib/color';
import {
  deleteTrip,
  enqueueTripWrite,
  getAllTrips,
  getTripById,
  normalizeTripObject,
  saveTrip,
  waitForPendingTripWrites,
} from '../lib/db';
import { loadGitHubSyncConfig } from '../lib/githubSync';
import {
  checkForDeltaUpdate,
  clearTripDeleted,
  computeUnsyncedCount,
  copyToClipboard,
  generateId,
  getCurrentBuildId,
  isSafeToAutoReload,
  isWorkspaceSyncRunning,
  loadActiveTripId,
  loadPreferences,
  loadWorkspaceMeta,
  markTripDirty,
  nextMonotonicTimestamp,
  prewarmDeltaInServiceWorker,
  recordTripDeleted,
  saveActiveTripId,
  savePreferences,
  subscribeWorkspaceSyncState,
  touchPreferencesUpdatedAt,
  type VersionManifest,
} from '../lib/ios';
import { detectChangedSections } from '../lib/tripMerge';

export type TabKey = 'itinerary' | 'checklists' | 'vault' | 'tools' | 'trips';
export type ChecklistTabMode = 'preTrip' | 'packing';
export type VaultFilterMode = 'all' | 'flights' | 'hotels' | 'bookings' | 'documents';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  action?: ToastAction;
  durationMs?: number;
}

export interface ToastState {
  id: number;
  message: string;
  tone: 'default' | 'success' | 'error';
  action?: ToastAction;
}

export type UpdateCheckOutcome = 'updated' | 'pending' | 'up-to-date' | 'offline';

interface AppContextValue {
  trips: Trip[];
  activeTrip: Trip | null;
  loading: boolean;
  activeTab: TabKey;
  setActiveTab: (tab: TabKey) => void;
  checklistMode: ChecklistTabMode;
  setChecklistMode: (mode: ChecklistTabMode) => void;
  vaultFilter: VaultFilterMode;
  setVaultFilter: (filter: VaultFilterMode) => void;
  focusedHotelId: string | null;
  jumpToHotelInVault: (hotelId: string) => void;
  clearFocusedHotel: () => void;
  jumpToPreTripChecklist: () => void;
  pendingNavTarget: SearchTarget | null;
  navigateToSearchTarget: (target: SearchTarget) => void;
  clearPendingNavTarget: () => void;
  isSearchOpen: boolean;
  openSearch: () => void;
  closeSearch: () => void;
  preferences: AppPreferences;
  resolvedDark: boolean;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  selectTrip: (tripId: string) => void;
  updateTripById: (tripId: string, updater: (prev: Trip) => Trip) => void;
  updateActiveTrip: (updater: (prev: Trip) => Trip) => void;
  importTripData: (trip: Trip, mode: 'overwrite' | 'create-new') => Promise<Trip>;
  deleteTripById: (tripId: string) => Promise<void>;
  toggleArchiveTrip: (tripId: string) => Promise<void>;
  resetDemoTrip: () => Promise<void>;
  reloadFromStorage: () => Promise<void>;
  toast: ToastState | null;
  showToast: (
    message: string,
    tone?: 'default' | 'success' | 'error',
    options?: ToastOptions
  ) => void;
  dismissToast: () => void;
  copyText: (text: string, label?: string) => Promise<boolean>;
  pendingUpdate: VersionManifest | null;
  applyPendingUpdate: () => Promise<void>;
  checkingUpdate: boolean;
  checkForUpdatesNow: () => Promise<UpdateCheckOutcome>;
  unsyncedCount: number;
  refreshUnsyncedCount: () => void;
  isSyncing: boolean;
}

function hasCompleteSyncConfig(): boolean {
  const cfg = loadGitHubSyncConfig();
  return Boolean(cfg.owner.trim() && cfg.repo.trim() && cfg.token.trim());
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    try {
      const saved = sessionStorage.getItem('tp_restore_tab') as TabKey | null;
      if (saved && ['itinerary', 'checklists', 'vault', 'tools', 'trips'].includes(saved)) {
        sessionStorage.removeItem('tp_restore_tab');
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'itinerary';
  });
  const [checklistMode, setChecklistMode] = useState<ChecklistTabMode>('preTrip');
  const [vaultFilter, setVaultFilter] = useState<VaultFilterMode>('all');
  const [focusedHotelId, setFocusedHotelId] = useState<string | null>(null);
  const [pendingNavTarget, setPendingNavTarget] = useState<SearchTarget | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [preferences, setPreferences] = useState<AppPreferences>(() => loadPreferences());
  const [resolvedDark, setResolvedDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const pref = loadPreferences().theme;
    return pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  });
  const [toast, setToast] = useState<ToastState | null>(null);
  const [pendingUpdate, setPendingUpdate] = useState<VersionManifest | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(() => isWorkspaceSyncRunning());
  const toastTimerRef = useRef<number | null>(null);
  const activeTabRef = useRef<TabKey>(activeTab);
  const tripsRef = useRef<Trip[]>(trips);
  const activeTripIdRef = useRef<string | null>(activeTripId);
  const preferencesRef = useRef<AppPreferences>(preferences);
  const latestMutationSeqRef = useRef<Map<string, number>>(new Map());
  const lastAutoCheckRef = useRef<number>(0);
  const updateInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    setIsSyncing(isWorkspaceSyncRunning());
    return subscribeWorkspaceSyncState(setIsSyncing);
  }, []);

  const commitTrips = useCallback((nextTrips: Trip[]) => {
    tripsRef.current = nextTrips;
    setTrips(nextTrips);
  }, []);

  const commitActiveTripId = useCallback((id: string | null) => {
    activeTripIdRef.current = id;
    setActiveTripId(id);
  }, []);

  useEffect(() => {
    tripsRef.current = trips;
    setUnsyncedCount(computeUnsyncedCount(trips, loadWorkspaceMeta(), hasCompleteSyncConfig()));
  }, [trips]);

  useEffect(() => {
    activeTripIdRef.current = activeTripId;
  }, [activeTripId]);

  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  const refreshUnsyncedCount = useCallback(() => {
    setUnsyncedCount(
      computeUnsyncedCount(tripsRef.current, loadWorkspaceMeta(), hasCompleteSyncConfig())
    );
  }, []);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (
      message: string,
      tone: 'default' | 'success' | 'error' = 'default',
      options?: ToastOptions
    ) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      const durationMs = options?.durationMs ?? (options?.action ? 4500 : 2400);
      setToast({ id: Date.now(), message, tone, action: options?.action });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  // Show confirmation toast right after an automatic or manual PWA update reload
  useEffect(() => {
    try {
      const updatedTo = sessionStorage.getItem('tp_just_updated_to');
      if (updatedTo && updatedTo === getCurrentBuildId()) {
        sessionStorage.removeItem('tp_just_updated_to');
        showToast('已同步更新至最新版本', 'success');
      }
    } catch {
      // Ignore storage errors
    }
  }, [showToast]);

  const copyText = useCallback(
    async (text: string, label?: string): Promise<boolean> => {
      const ok = await copyToClipboard(text);
      if (ok) {
        showToast(label ? `已复制${label}` : '已复制', 'success');
      } else {
        showToast('复制失败，请手动长按选择', 'error');
      }
      return ok;
    },
    [showToast]
  );

  // Initial IndexedDB hydration (seeds fictional Kyoto demo trip if empty)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let all = await getAllTrips();
        if (all.length === 0) {
          const demo = createDemoTrip();
          await saveTrip(demo);
          all = [demo];
        }
        if (cancelled) return;
        commitTrips(all);
        const savedId = loadActiveTripId();
        const chosen = all.find((t) => t.id === savedId) ?? all[0];
        if (chosen) {
          commitActiveTripId(chosen.id);
          saveActiveTripId(chosen.id);
        }
      } catch (err) {
        console.error('Failed to hydrate trips from IndexedDB:', err);
        const fallback = createDemoTrip();
        if (!cancelled) {
          commitTrips([fallback]);
          commitActiveTripId(fallback.id);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [commitActiveTripId, commitTrips]);

  // Theme application (system / light / dark)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const isDark =
        preferences.theme === 'dark' || (preferences.theme === 'system' && media.matches);
      setResolvedDark(isDark);
      document.documentElement.classList.toggle('dark', isDark);
      const metaTheme = document.querySelector('meta[name="theme-color"]:not([media])') as HTMLMetaElement | null;
      if (metaTheme) {
        metaTheme.content = isDark ? '#0D1015' : '#F7F6F2';
      }
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [preferences.theme]);

  const performReloadForUpdate = useCallback((buildId: string) => {
    try {
      sessionStorage.setItem('tp_restore_tab', activeTabRef.current);
      sessionStorage.setItem('tp_auto_reloaded_build', buildId);
      sessionStorage.setItem('tp_just_updated_to', buildId);
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  }, []);

  const runDeltaSyncCheck = useCallback(
    async (options?: { manual?: boolean; allowAutoReload?: boolean }): Promise<UpdateCheckOutcome> => {
      const manual = options?.manual ?? false;
      const allowAutoReload = options?.allowAutoReload ?? true;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return 'offline';
      }

      const now = Date.now();
      if (!manual && now - lastAutoCheckRef.current < 15_000) {
        return 'up-to-date';
      }
      if (updateInFlightRef.current) {
        return 'up-to-date';
      }

      lastAutoCheckRef.current = now;
      updateInFlightRef.current = true;
      if (manual) setCheckingUpdate(true);

      try {
        const remote = await checkForDeltaUpdate();
        if (!remote) return 'up-to-date';

        const prewarm = await prewarmDeltaInServiceWorker(remote, 12_000);
        const readyToReload = prewarm.ok && prewarm.failedChunks === 0 && prewarm.shellCommitted;

        if (!readyToReload) {
          setPendingUpdate(remote);
          if (manual) {
            showToast('网络较慢，部分新版本资源尚未完整缓存，已保留当前离线版本', 'default', {
              durationMs: 3600,
            });
          }
          return 'pending';
        }

        let alreadyAutoReloaded = false;
        try {
          alreadyAutoReloaded = sessionStorage.getItem('tp_auto_reloaded_build') === remote.buildId;
        } catch {
          alreadyAutoReloaded = false;
        }

        if (allowAutoReload && !alreadyAutoReloaded && (manual || isSafeToAutoReload())) {
          performReloadForUpdate(remote.buildId);
          return 'updated';
        }

        setPendingUpdate(remote);
        return 'pending';
      } finally {
        updateInFlightRef.current = false;
        if (manual) setCheckingUpdate(false);
      }
    },
    [performReloadForUpdate, showToast]
  );

  // Automatic incremental update checks tailored for iPhone Home Screen (standalone PWA):
  // runs on launch, foreground resume (visibilitychange / pageshow), network reconnect, and periodic interval.
  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void runDeltaSyncCheck({ manual: false, allowAutoReload: true });
    }, 1200);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runDeltaSyncCheck({ manual: false, allowAutoReload: true });
      }
    };

    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted || document.visibilityState === 'visible') {
        void runDeltaSyncCheck({ manual: false, allowAutoReload: true });
      }
    };

    const onOnline = () => {
      void runDeltaSyncCheck({ manual: false, allowAutoReload: true });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);

    const periodicTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void runDeltaSyncCheck({ manual: false, allowAutoReload: true });
      }
    }, 5 * 60 * 1000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(periodicTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onOnline);
    };
  }, [runDeltaSyncCheck]);

  const checkForUpdatesNow = useCallback(
    () => runDeltaSyncCheck({ manual: true, allowAutoReload: true }),
    [runDeltaSyncCheck]
  );

  const applyPendingUpdate = useCallback(async () => {
    if (pendingUpdate) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showToast('当前离线，请联网后再刷新更新以免丢失离线缓存', 'default');
        return;
      }
      const prewarm = await prewarmDeltaInServiceWorker(pendingUpdate, 12_000);
      if (!prewarm.ok || prewarm.failedChunks > 0 || !prewarm.shellCommitted) {
        showToast('新版本资源尚未完整缓存，已保留当前离线版本，请稍后再试', 'error', {
          durationMs: 3600,
        });
        return;
      }
      performReloadForUpdate(pendingUpdate.buildId);
      return;
    }
    window.location.reload();
  }, [pendingUpdate, performReloadForUpdate, showToast]);

  const activeTrip = useMemo(
    () => trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null,
    [trips, activeTripId]
  );

  // Sync dynamic WCAG-compliant theme palette & color style tokens
  useEffect(() => {
    const tokens = deriveThemeTokens(activeTrip?.accentColor, preferences.paletteId, resolvedDark);
    const root = document.documentElement;
    const rootStyle = root.style;
    rootStyle.setProperty('--accent', tokens.accent);
    rootStyle.setProperty('--accent-btn', tokens.accentBtn);
    rootStyle.setProperty('--accent-text', tokens.accentText);
    rootStyle.setProperty('--accent-soft', tokens.accentSoft);
    rootStyle.setProperty('--hero-from', tokens.heroFrom);
    rootStyle.setProperty('--hero-to', tokens.heroTo);
    rootStyle.setProperty('--accent-secondary', tokens.accentSecondary);
    rootStyle.setProperty('--accent-tint', tokens.accentTint);
    root.dataset.colorStyle = preferences.colorStyle;
  }, [activeTrip?.accentColor, preferences.paletteId, preferences.colorStyle, resolvedDark]);

  const updatePreferences = useCallback(
    (patch: Partial<AppPreferences>) => {
      const next = { ...preferencesRef.current, ...patch };
      preferencesRef.current = next;
      setPreferences(next);
      savePreferences(next);
      touchPreferencesUpdatedAt();
      refreshUnsyncedCount();
    },
    [refreshUnsyncedCount]
  );

  const selectTrip = useCallback(
    (tripId: string) => {
      dismissToast();
      commitActiveTripId(tripId);
      saveActiveTripId(tripId);
      setPendingNavTarget(null);
      setIsSearchOpen(false);
      touchPreferencesUpdatedAt();
      refreshUnsyncedCount();
    },
    [commitActiveTripId, dismissToast, refreshUnsyncedCount]
  );

  const updateTripById = useCallback(
    (tripId: string, updater: (prev: Trip) => Trip) => {
      const currentTrips = tripsRef.current;
      const idx = currentTrips.findIndex((t) => t.id === tripId);
      if (idx === -1) return;

      const current = currentTrips[idx];
      const nextDraft = updater(current);
      if (nextDraft === current) return;

      const updated: Trip = {
        ...nextDraft,
        updatedAt: nextMonotonicTimestamp(current.updatedAt),
      };
      const changedSections = !updated.isDemo ? detectChangedSections(current, updated) : [];

      // Pure optimistic state update (zero side effects inside setState updater)
      const nextTrips = [...currentTrips];
      nextTrips[idx] = updated;
      commitTrips(nextTrips);

      // Enqueue serial IndexedDB write per tripId (shared with workspaceSync) with rollback on failure
      const nextSeq = (latestMutationSeqRef.current.get(tripId) ?? 0) + 1;
      latestMutationSeqRef.current.set(tripId, nextSeq);

      void enqueueTripWrite(tripId, async () => {
        try {
          // Rebase against latest IDB state inside the write queue so edits made during
          // workspaceSync never overwrite a concurrently pulled or merged remote trip.
          const latestInDb = await getTripById(tripId);
          if (!latestInDb) {
            // Trip was already deleted from IndexedDB (e.g., sync tombstone); never resurrect it.
            const remaining = tripsRef.current.filter((t) => t.id !== tripId);
            if (remaining.length > 0) {
              commitTrips(remaining);
              if (activeTripIdRef.current === tripId) {
                commitActiveTripId(remaining[0].id);
                saveActiveTripId(remaining[0].id);
              }
            }
            refreshUnsyncedCount();
            return;
          }

          let tripToSave = updated;
          let effectiveChangedSections = changedSections;

          if (latestInDb.updatedAt !== current.updatedAt) {
            const reappliedDraft = updater(latestInDb);
            if (reappliedDraft === latestInDb) {
              if (latestMutationSeqRef.current.get(tripId) === nextSeq) {
                const latestTrips = tripsRef.current;
                if (latestTrips.some((t) => t.id === tripId)) {
                  commitTrips(latestTrips.map((t) => (t.id === tripId ? latestInDb : t)));
                }
              }
              return;
            }
            tripToSave = {
              ...reappliedDraft,
              updatedAt: nextMonotonicTimestamp(latestInDb.updatedAt, updated.updatedAt),
            };
            effectiveChangedSections = !tripToSave.isDemo
              ? detectChangedSections(latestInDb, tripToSave)
              : [];
          }

          await saveTrip(tripToSave, { preserveUpdatedAt: true });
          if (tripToSave !== updated && latestMutationSeqRef.current.get(tripId) === nextSeq) {
            const latestTrips = tripsRef.current;
            if (latestTrips.some((t) => t.id === tripId)) {
              commitTrips(latestTrips.map((t) => (t.id === tripId ? tripToSave : t)));
            }
          }
          if (!tripToSave.isDemo && effectiveChangedSections.length > 0) {
            markTripDirty(tripToSave.id, effectiveChangedSections);
            refreshUnsyncedCount();
          }
        } catch (err) {
          console.error(`Failed to persist trip ${tripId}:`, err);
          let rollbackTrip: Trip | undefined;
          try {
            rollbackTrip = await getTripById(tripId);
          } catch {
            rollbackTrip = undefined;
          }
          const fallbackTrip = rollbackTrip ?? current;

          // Only roll back memory if no newer mutation is queued behind this failed write
          if (latestMutationSeqRef.current.get(tripId) === nextSeq) {
            const latestTrips = tripsRef.current;
            if (latestTrips.some((t) => t.id === tripId)) {
              commitTrips(latestTrips.map((t) => (t.id === tripId ? fallbackTrip : t)));
            }
          }

          const isQuota =
            err instanceof DOMException &&
            (err.name === 'QuotaExceededError' || err.code === 22);
          showToast(
            isQuota
              ? '保存失败，本机存储空间已满，已回滚本次修改'
              : '保存失败，本机存储空间可能已满或不可用',
            'error',
            { durationMs: 4200 }
          );
        }
      });
    },
    [commitTrips, refreshUnsyncedCount, showToast]
  );

  const updateActiveTrip = useCallback(
    (updater: (prev: Trip) => Trip) => {
      const targetId = activeTripIdRef.current ?? tripsRef.current[0]?.id;
      if (!targetId) return;
      updateTripById(targetId, updater);
    },
    [updateTripById]
  );

  const importTripData = useCallback(
    async (incoming: Trip, mode: 'overwrite' | 'create-new'): Promise<Trip> => {
      const normalizedIncoming = normalizeTripObject(incoming);
      const targetId = mode === 'create-new' ? generateId('trip') : normalizedIncoming.id;

      const target = await enqueueTripWrite(targetId, async () => {
        const existing = mode === 'overwrite' ? await getTripById(targetId) : undefined;
        const nextTrip: Trip =
          mode === 'create-new'
            ? {
                ...normalizedIncoming,
                id: targetId,
                isDemo: false,
                updatedAt: nextMonotonicTimestamp(normalizedIncoming.updatedAt),
              }
            : {
                ...normalizedIncoming,
                updatedAt: nextMonotonicTimestamp(existing?.updatedAt, normalizedIncoming.updatedAt),
              };
        const nextSeq = (latestMutationSeqRef.current.get(targetId) ?? 0) + 1;
        latestMutationSeqRef.current.set(targetId, nextSeq);
        await saveTrip(nextTrip, { preserveUpdatedAt: true });
        clearTripDeleted(nextTrip.id);
        if (!nextTrip.isDemo && existing) {
          const changed = detectChangedSections(existing, nextTrip);
          if (changed.length > 0) {
            markTripDirty(nextTrip.id, changed);
          }
        }
        return nextTrip;
      });

      await waitForPendingTripWrites();
      const refreshed = await getAllTrips();
      commitTrips(refreshed);
      commitActiveTripId(target.id);
      saveActiveTripId(target.id);
      refreshUnsyncedCount();
      return target;
    },
    [commitActiveTripId, commitTrips, refreshUnsyncedCount]
  );

  const deleteTripById = useCallback(
    async (tripId: string) => {
      const nextSeq = (latestMutationSeqRef.current.get(tripId) ?? 0) + 1;
      latestMutationSeqRef.current.set(tripId, nextSeq);

      await enqueueTripWrite(tripId, async () => {
        const existing = await getTripById(tripId);
        if (existing && !existing.isDemo) {
          recordTripDeleted(tripId, existing.updatedAt);
        }
        await deleteTrip(tripId);
      });

      await waitForPendingTripWrites();
      let remaining = await getAllTrips();
      if (remaining.length === 0) {
        const demo = createDemoTrip();
        await enqueueTripWrite(demo.id, async () => {
          await saveTrip(demo);
        });
        remaining = [demo];
      }
      commitTrips(remaining);
      if (activeTripIdRef.current === tripId) {
        commitActiveTripId(remaining[0].id);
        saveActiveTripId(remaining[0].id);
      }
      refreshUnsyncedCount();
    },
    [commitActiveTripId, commitTrips, refreshUnsyncedCount]
  );

  const toggleArchiveTrip = useCallback(
    async (tripId: string) => {
      const didUpdate = await enqueueTripWrite(tripId, async () => {
        const existing = (await getTripById(tripId)) ?? tripsRef.current.find((t) => t.id === tripId);
        if (!existing) return false;
        const nextStatus = existing.status === 'archived' ? 'upcoming' : 'archived';
        const updated: Trip = {
          ...existing,
          status: nextStatus,
          updatedAt: nextMonotonicTimestamp(existing.updatedAt),
        };
        const nextSeq = (latestMutationSeqRef.current.get(tripId) ?? 0) + 1;
        latestMutationSeqRef.current.set(tripId, nextSeq);
        await saveTrip(updated, { preserveUpdatedAt: true });
        if (!updated.isDemo) {
          markTripDirty(updated.id, ['meta']);
        }
        return true;
      });
      if (!didUpdate) return;
      await waitForPendingTripWrites();
      const refreshed = await getAllTrips();
      commitTrips(refreshed);
      refreshUnsyncedCount();
    },
    [commitTrips, refreshUnsyncedCount]
  );

  const resetDemoTrip = useCallback(async () => {
    const demo = createDemoTrip();
    await enqueueTripWrite(demo.id, async () => {
      await saveTrip(demo);
    });
    await waitForPendingTripWrites();
    const refreshed = await getAllTrips();
    commitTrips(refreshed);
    commitActiveTripId(demo.id);
    saveActiveTripId(demo.id);
  }, [commitActiveTripId, commitTrips]);

  const reloadFromStorage = useCallback(async () => {
    await waitForPendingTripWrites();
    let all = await getAllTrips();
    if (all.length === 0) {
      const demo = createDemoTrip();
      await enqueueTripWrite(demo.id, async () => {
        await saveTrip(demo);
      });
      all = [demo];
    }
    commitTrips(all);
    const savedId = loadActiveTripId();
    const chosen = all.find((t) => t.id === savedId) ?? all[0];
    if (chosen) {
      commitActiveTripId(chosen.id);
      saveActiveTripId(chosen.id);
    }
    const loadedPrefs = loadPreferences();
    preferencesRef.current = loadedPrefs;
    setPreferences(loadedPrefs);
    setUnsyncedCount(computeUnsyncedCount(all, loadWorkspaceMeta(), hasCompleteSyncConfig()));
  }, [commitActiveTripId, commitTrips]);

  const jumpToHotelInVault = useCallback((hotelId: string) => {
    setFocusedHotelId(hotelId);
    setVaultFilter('hotels');
    setActiveTab('vault');
  }, []);

  const clearFocusedHotel = useCallback(() => setFocusedHotelId(null), []);

  const jumpToPreTripChecklist = useCallback(() => {
    setChecklistMode('preTrip');
    setActiveTab('checklists');
  }, []);

  const navigateToSearchTarget = useCallback((target: SearchTarget) => {
    if (target.tab === 'vault') {
      setVaultFilter(target.subFilter);
    } else if (target.tab === 'checklists') {
      setChecklistMode(target.subTab);
    }
    setPendingNavTarget(target);
    setActiveTab(target.tab);
  }, []);

  const clearPendingNavTarget = useCallback(() => setPendingNavTarget(null), []);
  const openSearch = useCallback(() => setIsSearchOpen(true), []);
  const closeSearch = useCallback(() => setIsSearchOpen(false), []);

  const value = useMemo<AppContextValue>(
    () => ({
      trips,
      activeTrip,
      loading,
      activeTab,
      setActiveTab,
      checklistMode,
      setChecklistMode,
      vaultFilter,
      setVaultFilter,
      focusedHotelId,
      jumpToHotelInVault,
      clearFocusedHotel,
      jumpToPreTripChecklist,
      pendingNavTarget,
      navigateToSearchTarget,
      clearPendingNavTarget,
      isSearchOpen,
      openSearch,
      closeSearch,
      preferences,
      resolvedDark,
      updatePreferences,
      selectTrip,
      updateTripById,
      updateActiveTrip,
      importTripData,
      deleteTripById,
      toggleArchiveTrip,
      resetDemoTrip,
      reloadFromStorage,
      toast,
      showToast,
      dismissToast,
      copyText,
      pendingUpdate,
      applyPendingUpdate,
      checkingUpdate,
      checkForUpdatesNow,
      unsyncedCount,
      refreshUnsyncedCount,
      isSyncing,
    }),
    [
      trips,
      activeTrip,
      loading,
      activeTab,
      checklistMode,
      vaultFilter,
      focusedHotelId,
      jumpToHotelInVault,
      clearFocusedHotel,
      jumpToPreTripChecklist,
      pendingNavTarget,
      navigateToSearchTarget,
      clearPendingNavTarget,
      isSearchOpen,
      openSearch,
      closeSearch,
      preferences,
      resolvedDark,
      updatePreferences,
      selectTrip,
      updateTripById,
      updateActiveTrip,
      importTripData,
      deleteTripById,
      toggleArchiveTrip,
      resetDemoTrip,
      reloadFromStorage,
      toast,
      showToast,
      dismissToast,
      copyText,
      pendingUpdate,
      applyPendingUpdate,
      checkingUpdate,
      checkForUpdatesNow,
      unsyncedCount,
      refreshUnsyncedCount,
      isSyncing,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
