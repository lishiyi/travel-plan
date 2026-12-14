import type {
  AppPreferences,
  ColorStyleMode,
  MapAppPreference,
  ThemeMode,
  ThemePaletteId,
  Trip,
  WorkspaceSyncLocalMeta,
} from '../types/trip';

const PREF_THEME_KEY = 'tp_theme_mode';
const PREF_MAP_KEY = 'tp_map_app';
const PREF_COLOR_STYLE_KEY = 'tp_color_style';
const PREF_PALETTE_KEY = 'tp_palette_id';
const ACTIVE_TRIP_KEY = 'tp_active_trip_id';
const WORKSPACE_META_KEY = 'tp_workspace_meta_v1';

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

// Local workspace sync metadata only — strictly excludes GitHub PAT or credentials.
export function loadWorkspaceMeta(): WorkspaceSyncLocalMeta {
  const fallback: WorkspaceSyncLocalMeta = {
    preferencesUpdatedAt: '',
    deletedTrips: {},
    tripPaths: {},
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
    };
  } catch {
    return fallback;
  }
}

export function saveWorkspaceMeta(meta: WorkspaceSyncLocalMeta): void {
  const safePayload: WorkspaceSyncLocalMeta = {
    preferencesUpdatedAt: typeof meta.preferencesUpdatedAt === 'string' ? meta.preferencesUpdatedAt : '',
    deletedTrips: sanitizeStringRecord(meta.deletedTrips),
    tripPaths: sanitizeStringRecord(meta.tripPaths),
    ...(meta.lastSyncedAt ? { lastSyncedAt: meta.lastSyncedAt } : {}),
    ...(meta.lastSyncSummary ? { lastSyncSummary: meta.lastSyncSummary } : {}),
  };
  localStorage.setItem(WORKSPACE_META_KEY, JSON.stringify(safePayload));
}

export function touchPreferencesUpdatedAt(): string {
  const meta = loadWorkspaceMeta();
  const now = new Date().toISOString();
  saveWorkspaceMeta({
    ...meta,
    preferencesUpdatedAt: now,
  });
  return now;
}

export function recordTripDeleted(tripId: string): void {
  if (!tripId) return;
  const meta = loadWorkspaceMeta();
  saveWorkspaceMeta({
    ...meta,
    deletedTrips: {
      ...meta.deletedTrips,
      [tripId]: new Date().toISOString(),
    },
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
    textarea.select();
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
    if (!remote?.buildId || remote.buildId === __APP_BUILD_ID__) {
      return null;
    }
    return remote;
  } catch {
    return null;
  }
}

export async function prewarmDeltaInServiceWorker(manifest: VersionManifest, timeoutMs = 1500): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  let target = navigator.serviceWorker.controller;
  if (!target) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      target = reg?.active ?? null;
    } catch {
      target = null;
    }
  }
  if (!target) return;

  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(), timeoutMs);
    channel.port1.onmessage = () => {
      window.clearTimeout(timer);
      resolve();
    };
    try {
      target.postMessage({ type: 'SYNC_DELTA', payload: manifest }, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve();
    }
  });
}
