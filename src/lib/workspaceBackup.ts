import type {
  AppPreferences,
  ColorStyleMode,
  MapAppPreference,
  ThemeMode,
  ThemePaletteId,
  Trip,
  WorkspaceBackupBundle,
} from '../types/trip';
import {
  deleteSyncBase,
  getAllTrips,
  getBlob,
  replaceAllTripsAndBlobs,
  saveBlob,
  saveTrip,
  validateTripObject,
  waitForPendingTripWrites,
  type StoredBlobRecord,
} from './db';
import { base64ToBlob, blobToBase64, compressVoucherImage } from './imageCompress';
import {
  ALL_TRIP_DIRTY_SECTIONS,
  clearTripDeleted,
  clearTripSyncBaseline,
  loadActiveTripId,
  loadPreferences,
  markTripDirty,
  nextMonotonicTimestamp,
  recordTripDeleted,
  saveActiveTripId,
  savePreferences,
  touchPreferencesUpdatedAt,
  tryAcquireWorkspaceSyncLock,
} from './ios';

const RECOMPRESS_THRESHOLD_BYTES = 650 * 1024;

const VALID_PALETTE_IDS: ReadonlySet<string> = new Set<ThemePaletteId>([
  'trip',
  'caribbean',
  'kyoto',
  'sunset',
  'rainforest',
  'aurora',
]);

function compareIsoTimestamps(a?: string, b?: string): number {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const aValid = !Number.isNaN(ta);
  const bValid = !Number.isNaN(tb);
  if (aValid && bValid) {
    if (ta === tb) return 0;
    return ta > tb ? 1 : -1;
  }
  if (aValid) return 1;
  if (bValid) return -1;
  return (a ?? '').localeCompare(b ?? '');
}

function sanitizePreferences(raw: unknown): AppPreferences {
  const fallback = loadPreferences();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fallback;
  }
  const obj = raw as Record<string, unknown>;
  const theme: ThemeMode =
    obj.theme === 'light' || obj.theme === 'dark' || obj.theme === 'system'
      ? obj.theme
      : fallback.theme;
  const mapApp: MapAppPreference =
    obj.mapApp === 'google' || obj.mapApp === 'apple' ? obj.mapApp : fallback.mapApp;
  const colorStyle: ColorStyleMode =
    obj.colorStyle === 'minimal' || obj.colorStyle === 'vibrant'
      ? obj.colorStyle
      : fallback.colorStyle;
  const paletteId: ThemePaletteId =
    typeof obj.paletteId === 'string' && VALID_PALETTE_IDS.has(obj.paletteId)
      ? (obj.paletteId as ThemePaletteId)
      : fallback.paletteId;
  return { theme, mapApp, colorStyle, paletteId };
}

export function isWorkspaceBackupBundle(data: unknown): data is WorkspaceBackupBundle {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  const obj = data as Record<string, unknown>;
  return (
    obj.format === 'travel-plan-workspace-backup' &&
    obj.version === 1 &&
    typeof obj.exportedAt === 'string' &&
    (obj.activeTripId === null || typeof obj.activeTripId === 'string') &&
    Boolean(obj.preferences && typeof obj.preferences === 'object' && !Array.isArray(obj.preferences)) &&
    Array.isArray(obj.trips) &&
    Array.isArray(obj.blobs)
  );
}

export async function buildWorkspaceBackupBundle(options?: {
  includeDemo?: boolean;
}): Promise<WorkspaceBackupBundle> {
  const allTrips = await getAllTrips();
  const nonDemoTrips = allTrips.filter((t) => !t.isDemo);
  const selectedTrips = options?.includeDemo
    ? allTrips
    : nonDemoTrips.length > 0
      ? nonDemoTrips
      : allTrips;

  // Collect only blobKeys referenced by the selected trips (skip orphan blobs).
  const referencedKeys = new Set<string>();
  for (const trip of selectedTrips) {
    for (const doc of trip.vault?.documents ?? []) {
      if (doc.blobKey) {
        referencedKeys.add(doc.blobKey);
      }
    }
  }

  const packedBlobs: WorkspaceBackupBundle['blobs'] = [];
  for (const key of referencedKeys) {
    const rec = await getBlob(key);
    if (!rec) continue;

    let blobToPack = rec.blob;
    let mimeType = rec.mimeType || rec.blob.type || 'application/octet-stream';
    let name = rec.name;

    if (blobToPack.size > RECOMPRESS_THRESHOLD_BYTES && mimeType.startsWith('image/')) {
      const compressed = await compressVoucherImage(blobToPack, name);
      if (compressed.compressedSize < blobToPack.size) {
        blobToPack = compressed.blob;
        mimeType = compressed.mimeType;
        name = compressed.name;
      }
    }

    const dataBase64 = await blobToBase64(blobToPack);
    packedBlobs.push({
      key: rec.key,
      mimeType,
      name,
      createdAt: rec.createdAt || new Date().toISOString(),
      dataBase64,
    });
  }

  const storedActiveId = loadActiveTripId();
  const activeTripId =
    storedActiveId && selectedTrips.some((t) => t.id === storedActiveId)
      ? storedActiveId
      : (selectedTrips[0]?.id ?? null);

  return {
    format: 'travel-plan-workspace-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    activeTripId,
    preferences: loadPreferences(),
    trips: selectedTrips,
    blobs: packedBlobs,
  };
}

export async function restoreWorkspaceBackupBundle(
  bundle: WorkspaceBackupBundle,
  mode: 'merge' | 'replace'
): Promise<{ restoredTrips: number; restoredBlobs: number }> {
  const releaseLock = tryAcquireWorkspaceSyncLock();
  if (!releaseLock) {
    throw new Error('正在进行整库同步或其他恢复操作，请等待完成后再恢复备份');
  }

  try {
    await waitForPendingTripWrites();

    const validTrips: Trip[] = [];
    for (const rawTrip of bundle.trips) {
      const check = validateTripObject(rawTrip);
      if (check.valid) {
        validTrips.push(check.trip);
      }
    }

    const sanitizedPrefs = sanitizePreferences(bundle.preferences);
    let restoredTrips = 0;
    let restoredBlobs = 0;

    if (mode === 'replace') {
      const previousTrips = await getAllTrips();
      const previousMap = new Map<string, Trip>(previousTrips.map((t) => [t.id, t]));
      const restoredIds = new Set<string>(validTrips.map((t) => t.id));

      const tripsToWrite: Trip[] = [];
      for (const trip of validTrips) {
        const prevLocal = previousMap.get(trip.id);
        if (!trip.isDemo) {
          tripsToWrite.push({
            ...trip,
            updatedAt: nextMonotonicTimestamp(trip.updatedAt, prevLocal?.updatedAt),
          });
        } else {
          tripsToWrite.push(trip);
        }
      }

      const blobsToWrite: StoredBlobRecord[] = [];
      for (const item of bundle.blobs) {
        if (!item || typeof item.key !== 'string' || typeof item.dataBase64 !== 'string') {
          continue;
        }
        try {
          const mimeType =
            typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : 'image/jpeg';
          const blob = base64ToBlob(item.dataBase64, mimeType);
          blobsToWrite.push({
            key: item.key,
            blob,
            mimeType,
            name: typeof item.name === 'string' ? item.name : undefined,
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
          });
        } catch {
          // Skip malformed blob entries without aborting the restore
        }
      }

      // Single atomic IDB transaction: if writing fails, existing data remains intact.
      await replaceAllTripsAndBlobs(tripsToWrite, blobsToWrite);
      restoredTrips = tripsToWrite.length;
      restoredBlobs = blobsToWrite.length;

      // Record monotonic deletion tombstones for removed non-demo trips so next sync won't resurrect them
      for (const oldTrip of previousTrips) {
        if (!oldTrip.isDemo && !restoredIds.has(oldTrip.id)) {
          recordTripDeleted(oldTrip.id, oldTrip.updatedAt);
        }
      }

      for (const trip of tripsToWrite) {
        clearTripDeleted(trip.id);
        if (!trip.isDemo) {
          clearTripSyncBaseline(trip.id);
          markTripDirty(trip.id, ALL_TRIP_DIRTY_SECTIONS);
        }
      }

      // Never touch GitHub PAT config in localStorage; only restore app preferences & active trip.
      savePreferences(sanitizedPrefs);
      touchPreferencesUpdatedAt();
      const nextActiveId =
        bundle.activeTripId && validTrips.some((t) => t.id === bundle.activeTripId)
          ? bundle.activeTripId
          : (validTrips[0]?.id ?? null);
      if (nextActiveId) {
        saveActiveTripId(nextActiveId);
      }

      return { restoredTrips, restoredBlobs };
    }

    // Merge mode: keep newer trip by updatedAt, restore missing blobs, and update preferences.
    const existingTrips = await getAllTrips();
    const existingMap = new Map<string, Trip>(existingTrips.map((t) => [t.id, t]));

    for (const incoming of validTrips) {
      const existing = existingMap.get(incoming.id);
      if (!existing || compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0) {
        if (!incoming.isDemo) {
          const restoredTrip: Trip = {
            ...incoming,
            updatedAt: nextMonotonicTimestamp(incoming.updatedAt, existing?.updatedAt),
          };
          await saveTrip(restoredTrip, { preserveUpdatedAt: true });
          clearTripDeleted(restoredTrip.id);
          await deleteSyncBase(restoredTrip.id);
          clearTripSyncBaseline(restoredTrip.id);
          markTripDirty(restoredTrip.id, ALL_TRIP_DIRTY_SECTIONS);
          existingMap.set(restoredTrip.id, restoredTrip);
        } else {
          await saveTrip(incoming, { preserveUpdatedAt: true });
          clearTripDeleted(incoming.id);
          existingMap.set(incoming.id, incoming);
        }
        restoredTrips++;
      }
    }

    for (const item of bundle.blobs) {
      if (!item || typeof item.key !== 'string' || typeof item.dataBase64 !== 'string') {
        continue;
      }
      const existingBlob = await getBlob(item.key);
      if (existingBlob) continue;
      try {
        const mimeType =
          typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : 'image/jpeg';
        const blob = base64ToBlob(item.dataBase64, mimeType);
        await saveBlob({
          key: item.key,
          blob,
          mimeType,
          name: typeof item.name === 'string' ? item.name : undefined,
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        });
        restoredBlobs++;
      } catch {
        // Skip malformed blob entries
      }
    }

    savePreferences(sanitizedPrefs);
    touchPreferencesUpdatedAt();
    const currentActiveId = loadActiveTripId();
    if (!currentActiveId || !existingMap.has(currentActiveId)) {
      const fallbackActiveId =
        bundle.activeTripId && existingMap.has(bundle.activeTripId)
          ? bundle.activeTripId
          : (validTrips[0]?.id ?? null);
      if (fallbackActiveId) {
        saveActiveTripId(fallbackActiveId);
      }
    }

    return { restoredTrips, restoredBlobs };
  } finally {
    releaseLock();
  }
}
