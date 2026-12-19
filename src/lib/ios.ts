import type {
  AppPreferences,
  ColorStyleMode,
  MapAppPreference,
  ThemeMode,
  ThemePaletteId,
  Trip,
  TripDirtySection,
  WorkspaceSyncLocalMeta,
} from '../types/trip';

const PREF_THEME_KEY = 'tp_theme_mode';
const PREF_MAP_KEY = 'tp_map_app';
const PREF_COLOR_STYLE_KEY = 'tp_color_style';
const PREF_PALETTE_KEY = 'tp_palette_id';
const ACTIVE_TRIP_KEY = 'tp_active_trip_id';
const WORKSPACE_META_KEY = 'tp_workspace_meta_v1';
const WORKSPACE_SYNC_LOCK_KEY = 'tp_workspace_sync_lock_v1';
const SYNC_LOCK_TTL_MS = 90_000;
const SYNC_LOCK_HEARTBEAT_MS = 25_000;

export const ALL_TRIP_DIRTY_SECTIONS: TripDirtySection[] = [
  'itinerary',
  'checklists',
  'vault',
  'expenses',
  'journal',
  'budget',
  'meta',
];

/**
 * Generates an ISO 8601 UTC timestamp strictly greater than all provided previous timestamps
 * (and >= Date.now()), preventing skewed device clocks from producing older updatedAt / deletedAt values.
 */
export function nextMonotonicTimestamp(...prevIsos: Array<string | undefined>): string {
  let maxPrevMs = -Infinity;
  for (const iso of prevIsos) {
    if (!iso) continue;
    const parsed = Date.parse(iso);
    if (!Number.isNaN(parsed) && parsed > maxPrevMs) {
      maxPrevMs = parsed;
    }
  }
  const nowMs = Date.now();
  const nextMs = Number.isFinite(maxPrevMs) ? Math.max(nowMs, maxPrevMs + 1) : nowMs;
  return new Date(nextMs).toISOString();
}

const VALID_PALETTE_IDS: ReadonlySet<string> = new Set<ThemePaletteId>([
  'trip',
  'caribbean',
  'kyoto',
  'sunset',
  'rainforest',
  'aurora',
]);

export function loadPreferences(): AppPreferences {
  const themeRaw = localStorage.getItem(PREF_THEME_KEY);
  const mapRaw = localStorage.getItem(PREF_MAP_KEY);
  const colorStyleRaw = localStorage.getItem(PREF_COLOR_STYLE_KEY);
  const paletteRaw = localStorage.getItem(PREF_PALETTE_KEY);
  const theme: ThemeMode = themeRaw === 'light' || themeRaw === 'dark' || themeRaw === 'system' ? themeRaw : 'system';
  const mapApp: MapAppPreference = mapRaw === 'google' || mapRaw === 'apple' ? mapRaw : 'apple';
  const colorStyle: ColorStyleMode = colorStyleRaw === 'minimal' || colorStyleRaw === 'vibrant' ? colorStyleRaw : 'vibrant';
  const paletteId: ThemePaletteId = paletteRaw && VALID_PALETTE_IDS.has(paletteRaw) ? (paletteRaw as ThemePaletteId) : 'trip';
  return { theme, mapApp, colorStyle, paletteId };
}

export function savePreferences(prefs: AppPreferences): void {
  localStorage.setItem(PREF_THEME_KEY, prefs.theme);
  localStorage.setItem(PREF_MAP_KEY, prefs.mapApp);
  localStorage.setItem(PREF_COLOR_STYLE_KEY, prefs.colorStyle);
  localStorage.setItem(PREF_PALETTE_KEY, prefs.paletteId);
}

export function loadActiveTripId(): string | null {
  return localStorage.getItem(ACTIVE_TRIP_KEY);
}

export function saveActiveTripId(id: string): void {
  localStorage.setItem(ACTIVE_TRIP_KEY, id);
}

const VALID_DIRTY_SECTIONS: ReadonlySet<string> = new Set<TripDirtySection>([
  'itinerary',
  'checklists',
  'vault',
  'expenses',
  'journal',
  'budget',
  'meta',
]);

function sanitizeStringRecord(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'string' && k.trim()) {
      out[k] = v;
    }
  }
  return out;
}

function sanitizeDirtySectionsRecord(input: unknown): Record<string, TripDirtySection[]> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, TripDirtySection[]> = {};
  for (const [tripId, list] of Object.entries(input as Record<string, unknown>)) {
    if (!tripId.trim() || !Array.isArray(list)) continue;
    const cleaned = Array.from(
      new Set(
        list.filter(
          (item): item is TripDirtySection =>
            typeof item === 'string' && VALID_DIRTY_SECTIONS.has(item)
        )
      )
    );
    if (cleaned.length > 0) {
      out[tripId] = cleaned;
    }
  }
  return out;
}

function isIsoLaterThan(candidate?: string, baseline?: string): boolean {
  if (!candidate) return false;
  if (!baseline) return true;
  const tc = Date.parse(candidate);
  const tb = Date.parse(baseline);
  if (!Number.isNaN(tc) && !Number.isNaN(tb)) {
    return tc > tb;
  }
  return candidate > baseline;
}

// Local workspace sync metadata only — strictly excludes GitHub PAT or credentials.
export function loadWorkspaceMeta(): WorkspaceSyncLocalMeta {
  const fallback: WorkspaceSyncLocalMeta = {
    preferencesUpdatedAt: '',
    deletedTrips: {},
    tripPaths: {},
    syncedTripUpdatedAt: {},
    syncedTripShas: {},
    dirtySections: {},
  };
  try {
    const raw = localStorage.getItem(WORKSPACE_META_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fallback;
    }
    return {
      preferencesUpdatedAt:
        typeof parsed.preferencesUpdatedAt === 'string' ? parsed.preferencesUpdatedAt : '',
      deletedTrips: sanitizeStringRecord(parsed.deletedTrips),
      tripPaths: sanitizeStringRecord(parsed.tripPaths),
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : undefined,
      lastSyncSummary:
        typeof parsed.lastSyncSummary === 'string' ? parsed.lastSyncSummary : undefined,
      syncedTripUpdatedAt: sanitizeStringRecord(parsed.syncedTripUpdatedAt),
      syncedTripShas: sanitizeStringRecord(parsed.syncedTripShas),
      lastSyncedPreferencesAt:
        typeof parsed.lastSyncedPreferencesAt === 'string'
          ? parsed.lastSyncedPreferencesAt
          : undefined,
      dirtySections: sanitizeDirtySectionsRecord(parsed.dirtySections),
      lastMigratedPlaintextCount:
        typeof parsed.lastMigratedPlaintextCount === 'number' &&
        Number.isFinite(parsed.lastMigratedPlaintextCount) &&
        parsed.lastMigratedPlaintextCount >= 0
          ? Math.floor(parsed.lastMigratedPlaintextCount)
          : undefined,
      hasEverSyncedPlaintext:
        typeof parsed.hasEverSyncedPlaintext === 'boolean'
          ? parsed.hasEverSyncedPlaintext
          : undefined,
    };
  } catch {
    return fallback;
  }
}

export function saveWorkspaceMeta(meta: WorkspaceSyncLocalMeta): void {
  const safeSyncedUpdatedAt = sanitizeStringRecord(meta.syncedTripUpdatedAt);
  const safeSyncedShas = sanitizeStringRecord(meta.syncedTripShas);
  const safeDirtySections = sanitizeDirtySectionsRecord(meta.dirtySections);
  const safePayload: WorkspaceSyncLocalMeta = {
    preferencesUpdatedAt: typeof meta.preferencesUpdatedAt === 'string' ? meta.preferencesUpdatedAt : '',
    deletedTrips: sanitizeStringRecord(meta.deletedTrips),
    tripPaths: sanitizeStringRecord(meta.tripPaths),
    ...(meta.lastSyncedAt ? { lastSyncedAt: meta.lastSyncedAt } : {}),
    ...(meta.lastSyncSummary ? { lastSyncSummary: meta.lastSyncSummary } : {}),
    ...(Object.keys(safeSyncedUpdatedAt).length > 0
      ? { syncedTripUpdatedAt: safeSyncedUpdatedAt }
      : {}),
    ...(Object.keys(safeSyncedShas).length > 0
      ? { syncedTripShas: safeSyncedShas }
      : {}),
    ...(meta.lastSyncedPreferencesAt
      ? { lastSyncedPreferencesAt: meta.lastSyncedPreferencesAt }
      : {}),
    ...(Object.keys(safeDirtySections).length > 0
      ? { dirtySections: safeDirtySections }
      : {}),
    ...(typeof meta.lastMigratedPlaintextCount === 'number' &&
    Number.isFinite(meta.lastMigratedPlaintextCount) &&
    meta.lastMigratedPlaintextCount > 0
      ? { lastMigratedPlaintextCount: Math.floor(meta.lastMigratedPlaintextCount) }
      : {}),
    ...(meta.hasEverSyncedPlaintext ? { hasEverSyncedPlaintext: true } : {}),
  };
  localStorage.setItem(WORKSPACE_META_KEY, JSON.stringify(safePayload));
}

// Global workspace sync lock shared across AppContext, workspaceSync, workspaceBackup, and browser tabs.
interface SyncLockLease {
  tabId: string;
  token: string;
  acquiredAt: number;
  expiresAt: number;
}

const TAB_INSTANCE_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let workspaceSyncLocked = false;
let activeLockToken: string | null = null;
let activeLockHeartbeat: ReturnType<typeof setInterval> | null = null;
let storageLockListenerAttached = false;
const workspaceSyncListeners = new Set<(syncing: boolean) => void>();

function notifyWorkspaceSyncListeners(syncing: boolean): void {
  for (const listener of workspaceSyncListeners) {
    try {
      listener(syncing);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function readCrossTabSyncLease(): SyncLockLease | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(WORKSPACE_SYNC_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncLockLease>;
    if (
      parsed &&
      typeof parsed.tabId === 'string' &&
      typeof parsed.token === 'string' &&
      typeof parsed.acquiredAt === 'number' &&
      typeof parsed.expiresAt === 'number'
    ) {
      return parsed as SyncLockLease;
    }
  } catch {
    // Ignore storage read / JSON errors
  }
  return null;
}

function writeCrossTabSyncLease(lease: SyncLockLease): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    localStorage.setItem(WORKSPACE_SYNC_LOCK_KEY, JSON.stringify(lease));
    return true;
  } catch {
    return false;
  }
}

function clearCrossTabSyncLeaseIfOwned(token: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const current = readCrossTabSyncLease();
    if (!current || current.token === token) {
      localStorage.removeItem(WORKSPACE_SYNC_LOCK_KEY);
    }
  } catch {
    // Ignore storage removal errors
  }
}

function ensureStorageLockListener(): void {
  if (storageLockListenerAttached || typeof window === 'undefined') return;
  storageLockListenerAttached = true;
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === WORKSPACE_SYNC_LOCK_KEY) {
      notifyWorkspaceSyncListeners(isWorkspaceSyncRunning());
    }
  });
}

export function isWorkspaceSyncRunning(): boolean {
  if (workspaceSyncLocked) return true;
  const lease = readCrossTabSyncLease();
  return Boolean(lease && lease.expiresAt > Date.now());
}

export function subscribeWorkspaceSyncState(listener: (syncing: boolean) => void): () => void {
  ensureStorageLockListener();
  workspaceSyncListeners.add(listener);
  return () => {
    workspaceSyncListeners.delete(listener);
  };
}

export function tryAcquireWorkspaceSyncLock(): (() => void) | null {
  if (workspaceSyncLocked) return null;

  const now = Date.now();
  const existingLease = readCrossTabSyncLease();
  if (existingLease && existingLease.expiresAt > now) {
    return null;
  }

  const token = `${TAB_INSTANCE_ID}-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const lease: SyncLockLease = {
    tabId: TAB_INSTANCE_ID,
    token,
    acquiredAt: now,
    expiresAt: now + SYNC_LOCK_TTL_MS,
  };

  if (typeof localStorage !== 'undefined') {
    if (writeCrossTabSyncLease(lease)) {
      // Read-back verification narrows simultaneous multi-tab acquisition races
      const verified = readCrossTabSyncLease();
      if (verified && verified.token !== token) {
        return null;
      }
    }
  }

  workspaceSyncLocked = true;
  activeLockToken = token;

  if (typeof setInterval !== 'undefined') {
    activeLockHeartbeat = setInterval(() => {
      if (!workspaceSyncLocked || activeLockToken !== token) return;
      const current = readCrossTabSyncLease();
      if (current && current.token !== token) return;
      const refreshedNow = Date.now();
      writeCrossTabSyncLease({
        tabId: TAB_INSTANCE_ID,
        token,
        acquiredAt: lease.acquiredAt,
        expiresAt: refreshedNow + SYNC_LOCK_TTL_MS,
      });
    }, SYNC_LOCK_HEARTBEAT_MS);
  }

  notifyWorkspaceSyncListeners(true);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (activeLockHeartbeat !== null) {
      clearInterval(activeLockHeartbeat);
      activeLockHeartbeat = null;
    }
    if (activeLockToken === token) {
      activeLockToken = null;
    }
    workspaceSyncLocked = false;
    clearCrossTabSyncLeaseIfOwned(token);
    notifyWorkspaceSyncListeners(isWorkspaceSyncRunning());
  };
}

/**
 * Computes the next dirtySections map after a sync round finishes.
 * Strictly removes only dirty markers that were already present at sync start for trips
 * that synced successfully AND whose local updatedAt did not advance during sync.
 * Any dirty sections added mid-sync (or for skipped/re-merged trips) are preserved intact.
 */
export function computeNextDirtySectionsAfterSync(params: {
  latestDirtySections: Record<string, TripDirtySection[]>;
  startDirtySections: Record<string, TripDirtySection[]>;
  syncedTripIds: ReadonlySet<string>;
  syncedFinalUpdatedAt: Record<string, string>;
  latestUpdatedAt: Record<string, string>;
}): Record<string, TripDirtySection[]> {
  const next: Record<string, TripDirtySection[]> = {};

  for (const [tripId, latestList] of Object.entries(params.latestDirtySections)) {
    if (!latestList || latestList.length === 0) continue;

    // Trip was not synced this round (e.g. skipped unwritable or created locally mid-sync) -> preserve all
    if (!params.syncedTripIds.has(tripId)) {
      next[tripId] = Array.from(new Set(latestList));
      continue;
    }

    const currentLocalTs = params.latestUpdatedAt[tripId];
    // Trip was cleanly deleted locally and no longer exists -> drop dirty entry
    if (!currentLocalTs) {
      continue;
    }

    const expectedSyncedTs = params.syncedFinalUpdatedAt[tripId];
    // Trip was edited again locally during sync -> preserve all dirty sections
    if (!expectedSyncedTs || currentLocalTs !== expectedSyncedTs) {
      next[tripId] = Array.from(new Set(latestList));
      continue;
    }

    // Remove only sections that were already marked dirty when sync started
    const startSet = new Set<TripDirtySection>(params.startDirtySections[tripId] ?? []);
    const remaining = latestList.filter((sec) => !startSet.has(sec));
    if (remaining.length > 0) {
      next[tripId] = Array.from(new Set(remaining));
    }
  }

  return next;
}

export function markTripDirty(tripId: string, sections: TripDirtySection[]): void {
  if (!tripId || sections.length === 0) return;
  const meta = loadWorkspaceMeta();
  const prevList = meta.dirtySections?.[tripId] ?? [];
  const merged = Array.from(new Set([...prevList, ...sections]));
  saveWorkspaceMeta({
    ...meta,
    dirtySections: {
      ...(meta.dirtySections ?? {}),
      [tripId]: merged,
    },
  });
}

export function clearTripDirty(tripId: string, syncedUpdatedAt?: string): void {
  if (!tripId) return;
  const meta = loadWorkspaceMeta();
  const nextDirty = { ...(meta.dirtySections ?? {}) };
  delete nextDirty[tripId];
  const nextSynced = { ...(meta.syncedTripUpdatedAt ?? {}) };
  if (syncedUpdatedAt) {
    nextSynced[tripId] = syncedUpdatedAt;
  }
  saveWorkspaceMeta({
    ...meta,
    dirtySections: nextDirty,
    syncedTripUpdatedAt: nextSynced,
  });
}

export function computeUnsyncedCount(
  trips: Trip[],
  meta: WorkspaceSyncLocalMeta,
  hasSyncConfig: boolean
): number {
  if (!hasSyncConfig) return 0;

  let count = 0;
  const syncedMap = meta.syncedTripUpdatedAt ?? {};
  const dirtyMap = meta.dirtySections ?? {};

  for (const trip of trips) {
    if (trip.isDemo) continue;
    const baseline = syncedMap[trip.id];
    const hasDirty = (dirtyMap[trip.id]?.length ?? 0) > 0;
    if (hasDirty || trip.updatedAt !== baseline) {
      count += 1;
    }
  }

  if (isIsoLaterThan(meta.preferencesUpdatedAt, meta.lastSyncedPreferencesAt || '')) {
    count += 1;
  }

  const lastSyncCutoff = meta.lastSyncedAt || '';
  const hasUnsyncedDeletion = Object.values(meta.deletedTrips).some((deletedAt) =>
    isIsoLaterThan(deletedAt, lastSyncCutoff)
  );
  if (hasUnsyncedDeletion) {
    count += 1;
  }

  return count;
}

export function clearTripSyncBaseline(tripId: string): void {
  if (!tripId) return;
  const meta = loadWorkspaceMeta();
  const nextSynced = { ...(meta.syncedTripUpdatedAt ?? {}) };
  const nextShas = { ...(meta.syncedTripShas ?? {}) };
  if (!(tripId in nextSynced) && !(tripId in nextShas)) return;
  delete nextSynced[tripId];
  delete nextShas[tripId];
  saveWorkspaceMeta({
    ...meta,
    syncedTripUpdatedAt: nextSynced,
    syncedTripShas: nextShas,
  });
}

export function touchPreferencesUpdatedAt(): string {
  const meta = loadWorkspaceMeta();
  const now = nextMonotonicTimestamp(meta.preferencesUpdatedAt, meta.lastSyncedPreferencesAt);
  saveWorkspaceMeta({
    ...meta,
    preferencesUpdatedAt: now,
  });
  return now;
}

export function recordTripDeleted(tripId: string, tripUpdatedAt?: string): void {
  if (!tripId) return;
  const meta = loadWorkspaceMeta();
  const prevDeletedAt = meta.deletedTrips[tripId];
  const deletedAt = nextMonotonicTimestamp(tripUpdatedAt, prevDeletedAt);
  const nextDirty = { ...(meta.dirtySections ?? {}) };
  delete nextDirty[tripId];
  const nextSynced = { ...(meta.syncedTripUpdatedAt ?? {}) };
  delete nextSynced[tripId];
  const nextShas = { ...(meta.syncedTripShas ?? {}) };
  delete nextShas[tripId];
  saveWorkspaceMeta({
    ...meta,
    deletedTrips: {
      ...meta.deletedTrips,
      [tripId]: deletedAt,
    },
    dirtySections: nextDirty,
    syncedTripUpdatedAt: nextSynced,
    syncedTripShas: nextShas,
  });
}

export function clearTripDeleted(tripId: string): void {
  if (!tripId) return;
  const meta = loadWorkspaceMeta();
  if (!(tripId in meta.deletedTrips)) return;
  const nextDeleted = { ...meta.deletedTrips };
  delete nextDeleted[tripId];
  saveWorkspaceMeta({
    ...meta,
    deletedTrips: nextDeleted,
  });
}

export function setTripRemotePath(tripId: string, path: string): void {
  if (!tripId || !path.trim()) return;
  const meta = loadWorkspaceMeta();
  saveWorkspaceMeta({
    ...meta,
    tripPaths: {
      ...meta.tripPaths,
      [tripId]: path.trim(),
    },
  });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function buildMapUrl(query: string, mapApp: MapAppPreference): string {
  const encoded = encodeURIComponent(query.trim());
  if (mapApp === 'apple') {
    return `maps://?q=${encoded}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encoded}`;
}

export function buildDirectionsUrl(
  origin: string,
  destination: string,
  mapApp: MapAppPreference
): string {
  const cleanOrigin = origin.trim();
  const cleanDest = destination.trim();
  if (mapApp === 'apple') {
    return `maps://?saddr=${encodeURIComponent(cleanOrigin)}&daddr=${encodeURIComponent(cleanDest)}`;
  }
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(cleanOrigin)}&destination=${encodeURIComponent(cleanDest)}`;
}

export function buildMultiStopRouteUrl(
  stops: string[],
  mapApp: MapAppPreference
): { url: string; stopCount: number; truncatedCount: number; forcedGoogle: boolean } | null {
  const clean: string[] = [];
  for (const raw of stops) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const prev = clean[clean.length - 1];
    if (prev && prev.toLowerCase() === trimmed.toLowerCase()) continue;
    clean.push(trimmed);
  }

  if (clean.length < 2) {
    return null;
  }

  if (clean.length === 2) {
    return {
      url: buildDirectionsUrl(clean[0], clean[1], mapApp),
      stopCount: 2,
      truncatedCount: 0,
      forcedGoogle: false,
    };
  }

  const MAX_MULTI_STOPS = 11; // 1 origin + up to 9 waypoints + 1 destination
  const used = clean.slice(0, MAX_MULTI_STOPS);
  const truncatedCount = Math.max(0, clean.length - MAX_MULTI_STOPS);
  const origin = used[0];
  const destination = used[used.length - 1];
  const waypoints = used.slice(1, -1);

  const params = new URLSearchParams({
    api: '1',
    origin,
    destination,
  });
  if (waypoints.length > 0) {
    params.set('waypoints', waypoints.join('|'));
  }

  return {
    url: `https://www.google.com/maps/dir/?${params.toString()}`,
    stopCount: used.length,
    truncatedCount,
    forcedGoogle: mapApp === 'apple',
  };
}

export function buildFlightStatusUrls(
  flightNumber: string
): { googleUrl: string; flightAwareUrl: string; normalizedCode: string } | null {
  const trimmed = flightNumber.trim();
  if (!/^[A-Za-z0-9]{2,3}\s*\d{1,4}$/.test(trimmed)) {
    return null;
  }
  const normalizedCode = trimmed.replace(/\s+/g, '').toUpperCase();
  return {
    googleUrl: `https://www.google.com/search?q=${encodeURIComponent(`${normalizedCode} flight status`)}`,
    flightAwareUrl: `https://www.flightaware.com/live/flight/${encodeURIComponent(normalizedCode)}`,
    normalizedCode,
  };
}

export function buildTelUrl(phone: string): string {
  return `tel:${phone.replace(/[^\d+*#]/g, '')}`;
}

export function buildWhatsAppUrl(whatsapp: string): string {
  const digits = whatsapp.replace(/\D/g, '');
  return `https://wa.me/${digits}`;
}

export async function exportJsonFile(filename: string, jsonText: string, shareTitle?: string): Promise<'shared' | 'downloaded'> {
  const file = new File([jsonText], filename, { type: 'application/json' });
  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
  };

  if (typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
    try {
      await nav.share({
        title: shareTitle ?? filename,
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to anchor download if share fails
    }
  }

  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

export function formatMoney(amount: number, currency: string): string {
  const zeroDecimal = currency === 'JPY' || currency === 'KRW' || currency === 'VND' || currency === 'TWD';
  const rounded = zeroDecimal ? Math.round(amount) : Math.round(amount * 100) / 100;
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
      maximumFractionDigits: zeroDecimal ? 0 : 2,
      minimumFractionDigits: zeroDecimal ? 0 : rounded % 1 === 0 ? 0 : 2,
    }).format(rounded);
  } catch {
    return `${currency} ${rounded.toLocaleString('zh-CN')}`;
  }
}

export function convertCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  ratesFromBase: Record<string, number>,
  baseCurrency: string
): number {
  if (!Number.isFinite(amount)) return 0;
  if (fromCurrency === toCurrency) return amount;
  const fromRate = fromCurrency === baseCurrency ? 1 : (ratesFromBase[fromCurrency] ?? 1);
  const toRate = toCurrency === baseCurrency ? 1 : (ratesFromBase[toCurrency] ?? 1);
  if (fromRate <= 0) return 0;
  return (amount / fromRate) * toRate;
}

export function getTodayDateInTimezone(timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${year}-${month}-${day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function diffDays(fromYmd: string, toYmd: string): number {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export type TripPhase =
  | { kind: 'archived' }
  | { kind: 'before'; daysUntil: number }
  | { kind: 'during'; dayNumber: number }
  | { kind: 'after'; daysSince: number };

export function computeTripPhase(trip: Trip): TripPhase {
  if (trip.status === 'archived') {
    return { kind: 'archived' };
  }
  const today = getTodayDateInTimezone(trip.timezone);
  const daysToStart = diffDays(today, trip.startDate);
  if (daysToStart > 0) {
    return { kind: 'before', daysUntil: daysToStart };
  }
  const daysAfterEnd = diffDays(trip.endDate, today);
  if (daysAfterEnd > 0) {
    return { kind: 'after', daysSince: daysAfterEnd };
  }
  const matchingDay = trip.days.find((d) => d.date === today);
  const fallbackDayNumber = Math.min(Math.max(1, diffDays(trip.startDate, today) + 1), trip.days.length);
  return { kind: 'during', dayNumber: matchingDay?.dayNumber ?? fallbackDayNumber };
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function isIosStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || window.matchMedia('(display-mode: standalone)').matches;
}

// Incremental PWA delta check against dist/version.json (never cached)
export interface VersionManifest {
  buildId: string;
  builtAt: string;
  base: string;
  assets?: string[];
  assetHashes: Record<string, string>;
}

export function getCurrentBuildId(): string {
  return __APP_BUILD_ID__;
}

export function isSafeToAutoReload(): boolean {
  if (document.visibilityState !== 'visible') return false;
  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
      return false;
    }
  }
  if (document.querySelector('[role="dialog"]')) {
    return false;
  }
  return true;
}

export async function triggerServiceWorkerUpdate(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    await reg.update();
    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  } catch {
    // Offline or transient failure
  }
}

export interface PrewarmDeltaResult {
  ok: boolean;
  timedOut: boolean;
  failedChunks: number;
  shellCommitted: boolean;
}

async function getActiveServiceWorker(): Promise<ServiceWorker | null> {
  if (!('serviceWorker' in navigator)) return null;
  if (navigator.serviceWorker.controller) {
    return navigator.serviceWorker.controller;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg?.active ?? null;
  } catch {
    return null;
  }
}

export async function triggerCurrentBuildCacheSelfHeal(): Promise<void> {
  if (import.meta.env.DEV) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const target = await getActiveServiceWorker();
  if (!target) return;
  try {
    target.postMessage({ type: 'CLIENT_BUILD_ACTIVE', buildId: __APP_BUILD_ID__ });
  } catch {
    // Ignore transient postMessage failures
  }
}

export async function checkForDeltaUpdate(): Promise<VersionManifest | null> {
  if (import.meta.env.DEV) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;

  // Ask iOS Safari / standalone WebApp to also check for a newer sw.js in parallel
  void triggerServiceWorkerUpdate();

  try {
    const versionUrl = new URL('version.json', document.baseURI);
    // Append timestamp query string to bypass iOS standalone WebView & GitHub Pages CDN caching
    versionUrl.searchParams.set('t', String(Date.now()));
    const res = await fetch(versionUrl.toString(), { cache: 'no-store' });
    if (!res.ok) return null;
    const remote = (await res.json()) as VersionManifest;
    if (!remote?.buildId) {
      return null;
    }
    if (remote.buildId === __APP_BUILD_ID__) {
      // Self-heal any lazy chunks that may have failed during initial offline/flaky install
      void triggerCurrentBuildCacheSelfHeal();
      return null;
    }
    return remote;
  } catch {
    return null;
  }
}

export async function prewarmDeltaInServiceWorker(
  manifest: VersionManifest,
  timeoutMs = 12_000
): Promise<PrewarmDeltaResult> {
  if (!('serviceWorker' in navigator)) {
    return { ok: true, timedOut: false, failedChunks: 0, shellCommitted: true };
  }
  const target = await getActiveServiceWorker();
  if (!target) {
    return { ok: true, timedOut: false, failedChunks: 0, shellCommitted: true };
  }

  return new Promise<PrewarmDeltaResult>((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(
      () => resolve({ ok: false, timedOut: true, failedChunks: 1, shellCommitted: false }),
      timeoutMs
    );
    channel.port1.onmessage = (event: MessageEvent) => {
      window.clearTimeout(timer);
      const summary = event.data?.summary as
        | { failedChunks?: number; shellCommitted?: boolean }
        | null
        | undefined;
      if (!summary || typeof summary !== 'object') {
        resolve({ ok: false, timedOut: false, failedChunks: 1, shellCommitted: false });
        return;
      }
      const failedChunks = typeof summary.failedChunks === 'number' ? summary.failedChunks : 0;
      const shellCommitted = summary.shellCommitted !== false;
      resolve({
        ok: failedChunks === 0 && shellCommitted,
        timedOut: false,
        failedChunks,
        shellCommitted,
      });
    };
    try {
      target.postMessage({ type: 'SYNC_DELTA', payload: manifest }, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve({ ok: false, timedOut: false, failedChunks: 1, shellCommitted: false });
    }
  });
}
