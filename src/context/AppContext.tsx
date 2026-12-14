import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AppPreferences, Trip } from '../types/trip';
import { createDemoTrip } from '../data/demoTrip';
import { deleteTrip, getAllTrips, saveTrip } from '../lib/db';
import {
  checkForDeltaUpdate,
  copyToClipboard,
  generateId,
  loadActiveTripId,
  loadPreferences,
  prewarmDeltaInServiceWorker,
  saveActiveTripId,
  savePreferences,
  type VersionManifest,
} from '../lib/ios';

export type TabKey = 'itinerary' | 'checklists' | 'vault' | 'tools' | 'trips';
export type ChecklistTabMode = 'preTrip' | 'packing';
export type VaultFilterMode = 'all' | 'flights' | 'hotels' | 'bookings' | 'documents';

export interface ToastState {
  id: number;
  message: string;
  tone: 'default' | 'success' | 'error';
}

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
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  selectTrip: (tripId: string) => void;
  updateActiveTrip: (updater: (prev: Trip) => Trip) => void;
  importTripData: (trip: Trip, mode: 'overwrite' | 'create-new') => Promise<Trip>;
  deleteTripById: (tripId: string) => Promise<void>;
  toggleArchiveTrip: (tripId: string) => Promise<void>;
  resetDemoTrip: () => Promise<void>;
  toast: ToastState | null;
  showToast: (message: string, tone?: 'default' | 'success' | 'error') => void;
  copyText: (text: string, label?: string) => Promise<void>;
  pendingUpdate: VersionManifest | null;
  applyPendingUpdate: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function hexToSoftRgba(hex: string, alpha = 0.12): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(200, 75, 49, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabKey>('itinerary');
  const [checklistMode, setChecklistMode] = useState<ChecklistTabMode>('preTrip');
  const [vaultFilter, setVaultFilter] = useState<VaultFilterMode>('all');
  const [focusedHotelId, setFocusedHotelId] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<AppPreferences>(() => loadPreferences());
  const [toast, setToast] = useState<ToastState | null>(null);
  const [pendingUpdate, setPendingUpdate] = useState<VersionManifest | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, tone: 'default' | 'success' | 'error' = 'default') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2400);
  }, []);

  const copyText = useCallback(
    async (text: string, label?: string) => {
      const ok = await copyToClipboard(text);
      if (ok) {
        showToast(label ? `已复制${label}` : '已复制', 'success');
      } else {
        showToast('复制失败，请手动长按选择', 'error');
      }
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
        setTrips(all);
        const savedId = loadActiveTripId();
        const chosen = all.find((t) => t.id === savedId) ?? all[0];
        if (chosen) {
          setActiveTripId(chosen.id);
          saveActiveTripId(chosen.id);
        }
      } catch (err) {
        console.error('Failed to hydrate trips from IndexedDB:', err);
        const fallback = createDemoTrip();
        if (!cancelled) {
          setTrips([fallback]);
          setActiveTripId(fallback.id);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Theme application (system / light / dark)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const isDark =
        preferences.theme === 'dark' || (preferences.theme === 'system' && media.matches);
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

  // Background incremental delta check against version.json
  useEffect(() => {
    let cancelled = false;
    const runCheck = async () => {
      const remote = await checkForDeltaUpdate();
      if (!remote || cancelled) return;
      await prewarmDeltaInServiceWorker(remote, 1200);
      if (!cancelled) {
        setPendingUpdate(remote);
      }
    };
    const timer = window.setTimeout(runCheck, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const applyPendingUpdate = useCallback(async () => {
    if (pendingUpdate) {
      await prewarmDeltaInServiceWorker(pendingUpdate, 1200);
    }
    window.location.reload();
  }, [pendingUpdate]);

  const activeTrip = useMemo(
    () => trips.find((t) => t.id === activeTripId) ?? trips[0] ?? null,
    [trips, activeTripId]
  );

  // Sync dynamic accent color CSS variables
  useEffect(() => {
    const accent = activeTrip?.accentColor || '#C84B31';
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--accent-soft', hexToSoftRgba(accent, 0.13));
  }, [activeTrip?.accentColor]);

  const updatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    setPreferences((prev) => {
      const next = { ...prev, ...patch };
      savePreferences(next);
      return next;
    });
  }, []);

  const selectTrip = useCallback((tripId: string) => {
    setActiveTripId(tripId);
    saveActiveTripId(tripId);
  }, []);

  const updateActiveTrip = useCallback(
    (updater: (prev: Trip) => Trip) => {
      setTrips((prevTrips) => {
        const idx = prevTrips.findIndex((t) => t.id === (activeTripId ?? prevTrips[0]?.id));
        if (idx === -1) return prevTrips;
        const current = prevTrips[idx];
        const updated: Trip = {
          ...updater(current),
          updatedAt: new Date().toISOString(),
        };
        void saveTrip(updated);
        const copy = [...prevTrips];
        copy[idx] = updated;
        return copy;
      });
    },
    [activeTripId]
  );

  const importTripData = useCallback(
    async (incoming: Trip, mode: 'overwrite' | 'create-new'): Promise<Trip> => {
      const target: Trip =
        mode === 'create-new'
          ? {
              ...incoming,
              id: generateId('trip'),
              isDemo: false,
              updatedAt: new Date().toISOString(),
            }
          : {
              ...incoming,
              updatedAt: new Date().toISOString(),
            };
      await saveTrip(target);
      const refreshed = await getAllTrips();
      setTrips(refreshed);
      setActiveTripId(target.id);
      saveActiveTripId(target.id);
      return target;
    },
    []
  );

  const deleteTripById = useCallback(
    async (tripId: string) => {
      await deleteTrip(tripId);
      let remaining = await getAllTrips();
      if (remaining.length === 0) {
        const demo = createDemoTrip();
        await saveTrip(demo);
        remaining = [demo];
      }
      setTrips(remaining);
      if (activeTripId === tripId) {
        setActiveTripId(remaining[0].id);
        saveActiveTripId(remaining[0].id);
      }
    },
    [activeTripId]
  );

  const toggleArchiveTrip = useCallback(async (tripId: string) => {
    const existing = trips.find((t) => t.id === tripId);
    if (!existing) return;
    const nextStatus = existing.status === 'archived' ? 'upcoming' : 'archived';
    const updated: Trip = { ...existing, status: nextStatus, updatedAt: new Date().toISOString() };
    await saveTrip(updated);
    const refreshed = await getAllTrips();
    setTrips(refreshed);
  }, [trips]);

  const resetDemoTrip = useCallback(async () => {
    const demo = createDemoTrip();
    await saveTrip(demo);
    const refreshed = await getAllTrips();
    setTrips(refreshed);
    setActiveTripId(demo.id);
    saveActiveTripId(demo.id);
  }, []);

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

  const value: AppContextValue = {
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
    preferences,
    updatePreferences,
    selectTrip,
    updateActiveTrip,
    importTripData,
    deleteTripById,
    toggleArchiveTrip,
    resetDemoTrip,
    toast,
    showToast,
    copyText,
    pendingUpdate,
    applyPendingUpdate,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
