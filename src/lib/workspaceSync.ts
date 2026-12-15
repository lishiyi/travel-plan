import type {
  AppPreferences,
  ColorStyleMode,
  ConflictResolutionChoice,
  GitHubSyncConfig,
  MapAppPreference,
  ThemeMode,
  ThemePaletteId,
  Trip,
  TripConflictItem,
  WorkspaceBlobMeta,
  WorkspaceManifest,
  WorkspaceSyncResult,
} from '../types/trip';
import { decryptPayload, encryptPayload, isEncryptedEnvelope } from './crypto';
import {
  deleteTrip,
  getAllBlobs,
  getAllTrips,
  saveBlob,
  saveTrip,
  validateTripObject,
  type StoredBlobRecord,
} from './db';
import {
  decodeContentBase64,
  deleteGitHubFile,
  encodeContentBase64,
  getGitHubFileRaw,
  listGitHubDirFiles,
  putGitHubFileBase64,
  type GitHubTripFile,
} from './githubSync';
import { base64ToBlob, blobToBase64, compressVoucherImage } from './imageCompress';
import {
  loadActiveTripId,
  loadPreferences,
  loadWorkspaceMeta,
  saveActiveTripId,
  savePreferences,
  saveWorkspaceMeta,
} from './ios';
import { hasSubstantiveTripDiff, mergeTripsSmart } from './tripMerge';

const PLAIN_MANIFEST_PATH = 'sync/workspace.json';
const ENCRYPTED_MANIFEST_PATH = 'sync/workspace.enc.json';
const RECOMPRESS_THRESHOLD_BYTES = 650 * 1024;

const VALID_PALETTE_IDS: ReadonlySet<string> = new Set<ThemePaletteId>([
  'trip',
  'caribbean',
  'kyoto',
  'sunset',
  'rainforest',
  'aurora',
]);

export class SyncPassphraseRequiredError extends Error {
  readonly code = 'SYNC_PASSPHRASE_REQUIRED' as const;
  readonly hint?: string;

  constructor(message = '远端同步数据已加密，请输入口令后重试', hint?: string) {
    super(message);
    this.name = 'SyncPassphraseRequiredError';
    this.hint = hint;
  }
}

export class SyncConflictError extends Error {
  readonly code = 'SYNC_CONFLICT' as const;
  readonly conflicts: TripConflictItem[];

  constructor(conflicts: TripConflictItem[], message?: string) {
    super(
      message ?? `检测到 ${conflicts.length} 个行程存在双端并发修改，请选择合并或保留方案`
    );
    this.name = 'SyncConflictError';
    this.conflicts = conflicts;
  }
}

interface EncryptedBlobPayload {
  mimeType: string;
  name?: string;
  createdAt: string;
  dataBase64: string;
}

function recordsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function buildCommitMessage(action: string): string {
  const clean = action.trim();
  return clean.endsWith('[skip ci]') ? clean : `${clean} [skip ci]`;
}

function compareIso(a?: string, b?: string): number {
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

function sanitizePathSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return cleaned || 'trip';
}

function extensionForMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/gif':
      return 'gif';
    case 'image/avif':
      return 'avif';
    case 'application/pdf':
      return 'pdf';
    default:
      return 'bin';
  }
}

function mimeForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}

function parseBlobKeyFromFileName(name: string): { key: string; encrypted: boolean } | null {
  if (!name) return null;
  if (name.endsWith('.enc.json')) {
    const key = name.slice(0, -'.enc.json'.length);
    return key ? { key, encrypted: true } : null;
  }
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > 0) {
    const key = name.slice(0, dotIdx);
    return key ? { key, encrypted: false } : null;
  }
  return { key: name, encrypted: false };
}

function sanitizePreferences(raw: unknown, fallback: AppPreferences): AppPreferences {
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

function isWorkspaceManifest(data: unknown): data is WorkspaceManifest {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  const obj = data as Record<string, unknown>;
  return (
    obj.format === 'travel-plan-workspace' &&
    obj.version === 1 &&
    typeof obj.updatedAt === 'string' &&
    typeof obj.preferencesUpdatedAt === 'string'
  );
}

async function decodeJsonOrDecrypt(rawText: string, passphrase?: string): Promise<unknown> {
  const parsed: unknown = JSON.parse(rawText);
  if (isEncryptedEnvelope(parsed)) {
    if (!passphrase) {
      throw new SyncPassphraseRequiredError(
        '远端数据已加密，请输入同步口令以继续',
        parsed.hint
      );
    }
    return decryptPayload(parsed, passphrase);
  }
  return parsed;
}

function resolveRemoteTripTargetPath(
  tripId: string,
  existingPath: string | undefined,
  encrypt: boolean
): string {
  const safeId = sanitizePathSegment(tripId);
  if (existingPath && existingPath.trim()) {
    const clean = existingPath.trim();
    if (encrypt && clean.endsWith('.enc.json')) return clean;
    if (!encrypt && clean.endsWith('.trip.json')) return clean;
  }
  return `trips/${safeId}.${encrypt ? 'enc' : 'trip'}.json`;
}

function formatSyncSummary(counts: {
  pushedTrips: number;
  pulledTrips: number;
  mergedTrips: number;
  deletedLocalTrips: number;
  deletedRemoteTrips: number;
  uploadedBlobs: number;
  downloadedBlobs: number;
  prefsDirection: 'pushed' | 'pulled' | 'unchanged';
}): string {
  const parts: string[] = [];
  if (counts.mergedTrips > 0) parts.push(`合并 ${counts.mergedTrips} 个并发行程`);
  if (counts.pushedTrips > 0) parts.push(`上传 ${counts.pushedTrips} 份行程`);
  if (counts.pulledTrips > 0) parts.push(`拉取 ${counts.pulledTrips} 份行程`);
  if (counts.deletedLocalTrips > 0) parts.push(`清理本机 ${counts.deletedLocalTrips} 份已删行程`);
  if (counts.deletedRemoteTrips > 0) parts.push(`清理远端 ${counts.deletedRemoteTrips} 份已删行程`);
  if (counts.uploadedBlobs > 0) parts.push(`上传 ${counts.uploadedBlobs} 张凭证图`);
  if (counts.downloadedBlobs > 0) parts.push(`下载 ${counts.downloadedBlobs} 张凭证图`);
  if (counts.prefsDirection === 'pushed') parts.push('推送偏好设置');
  if (counts.prefsDirection === 'pulled') parts.push('拉取偏好设置');
  return parts.length > 0 ? parts.join('，') : '已是最新，无变更';
}

export async function syncWorkspaceWithGitHub(
  config: GitHubSyncConfig,
  options?: {
    passphrase?: string;
    resolutions?: Record<string, ConflictResolutionChoice>;
    onProgress?: (stage: string) => void;
  }
): Promise<WorkspaceSyncResult> {
  const onProgress = options?.onProgress;
  const passphrase = options?.passphrase?.trim() || undefined;
  const resolutions = options?.resolutions;

  if (!config.owner.trim() || !config.repo.trim() || !config.token.trim()) {
    throw new Error('请填写完整的 Owner、Repo 与 Fine-grained PAT');
  }

  // 1. Pre-flight check & fetch remote index + directory listings in parallel
  onProgress?.('正在读取远端工作区索引…');
  const [encManifestRaw, plainManifestRaw, tripsDirFiles, blobsDirFiles] = await Promise.all([
    getGitHubFileRaw(config, ENCRYPTED_MANIFEST_PATH),
    getGitHubFileRaw(config, PLAIN_MANIFEST_PATH),
    listGitHubDirFiles(config, 'trips'),
    listGitHubDirFiles(config, 'blobs'),
  ]);

  const preferredManifestEntry = config.encryptBeforePush
    ? encManifestRaw
      ? { path: ENCRYPTED_MANIFEST_PATH, raw: encManifestRaw }
      : plainManifestRaw
        ? { path: PLAIN_MANIFEST_PATH, raw: plainManifestRaw }
        : null
    : plainManifestRaw
      ? { path: PLAIN_MANIFEST_PATH, raw: plainManifestRaw }
      : encManifestRaw
        ? { path: ENCRYPTED_MANIFEST_PATH, raw: encManifestRaw }
        : null;

  let remoteManifest: WorkspaceManifest | null = null;
  let remoteManifestPath: string | null = null;
  let remoteManifestSha: string | undefined;

  if (preferredManifestEntry) {
    remoteManifestPath = preferredManifestEntry.path;
    remoteManifestSha = preferredManifestEntry.raw.sha;
    const text = decodeContentBase64(preferredManifestEntry.raw.base64);
    const decoded = await decodeJsonOrDecrypt(text, passphrase);
    if (isWorkspaceManifest(decoded)) {
      remoteManifest = decoded;
    }
  }

  // Require passphrase upfront when encryption mode is enabled to avoid partial syncs.
  if (config.encryptBeforePush && !passphrase) {
    throw new SyncPassphraseRequiredError('已开启端到端加密同步，请输入加密口令以继续');
  }

  const remoteTripFiles: GitHubTripFile[] = tripsDirFiles.filter(
    (f) => f.name.endsWith('.trip.json') || f.name.endsWith('.enc.json')
  );

  // 2. Merge tombstones & preferences
  onProgress?.('正在合并偏好设置与删除记录…');
  const nowIso = new Date().toISOString();
  const localMeta = loadWorkspaceMeta();
  const localPrefs = loadPreferences();

  const mergedDeletedTrips: Record<string, string> = {};
  const remoteDeletedTrips = remoteManifest?.deletedTrips ?? {};
  const allDeletedIds = new Set([
    ...Object.keys(localMeta.deletedTrips),
    ...Object.keys(remoteDeletedTrips),
  ]);
  for (const tripId of allDeletedIds) {
    const localTs = localMeta.deletedTrips[tripId];
    const remoteTs = remoteDeletedTrips[tripId];
    mergedDeletedTrips[tripId] =
      compareIso(localTs, remoteTs) >= 0 ? (localTs ?? remoteTs) : (remoteTs ?? localTs);
  }

  const mergedTripPaths: Record<string, string> = {
    ...(remoteManifest?.tripPaths ?? {}),
    ...localMeta.tripPaths,
  };

  let manifestDirty = false;
  if (!recordsEqual(mergedDeletedTrips, remoteDeletedTrips)) {
    manifestDirty = true;
  }

  let finalPreferences: AppPreferences = localPrefs;
  let mergedPrefsUpdatedAt = localMeta.preferencesUpdatedAt;
  let prefsDirection: 'pushed' | 'pulled' | 'unchanged' = 'unchanged';

  const remotePrefTs = remoteManifest?.preferencesUpdatedAt ?? '';
  const localPrefTs = localMeta.preferencesUpdatedAt;

  if (remoteManifest && compareIso(remotePrefTs, localPrefTs) > 0) {
    finalPreferences = sanitizePreferences(remoteManifest.preferences, localPrefs);
    mergedPrefsUpdatedAt = remotePrefTs;
    prefsDirection = 'pulled';
  } else if (!remoteManifest || compareIso(localPrefTs, remotePrefTs) > 0) {
    finalPreferences = localPrefs;
    mergedPrefsUpdatedAt = localPrefTs || nowIso;
    prefsDirection = 'pushed';
    manifestDirty = true;
  } else {
    mergedPrefsUpdatedAt = remotePrefTs || localPrefTs || nowIso;
  }

  // 3. Bidirectional sync for all non-demo trips
  onProgress?.('正在双向同步全部行程…');
  const allLocalTrips = await getAllTrips();
  const localTripMap = new Map<string, Trip>();
  for (const trip of allLocalTrips) {
    if (!trip.isDemo) {
      localTripMap.set(trip.id, trip);
    }
  }

  const remoteTripMap = new Map<string, { trip: Trip; path: string; sha: string }>();
  for (const file of remoteTripFiles) {
    const raw = await getGitHubFileRaw(config, file.path);
    if (!raw) continue;
    let parsed: unknown;
    try {
      const text = decodeContentBase64(raw.base64);
      parsed = await decodeJsonOrDecrypt(text, passphrase);
    } catch (err) {
      if (err instanceof SyncPassphraseRequiredError) {
        throw err;
      }
      // Re-throw wrong passphrase errors; skip non-JSON stray files
      if (err instanceof Error && err.message.includes('口令')) {
        throw err;
      }
      continue;
    }

    const validated = validateTripObject(parsed);
    if (!validated.valid || validated.trip.isDemo) {
      continue;
    }

    const existingRemote = remoteTripMap.get(validated.trip.id);
    if (
      !existingRemote ||
      compareIso(validated.trip.updatedAt, existingRemote.trip.updatedAt) > 0
    ) {
      remoteTripMap.set(validated.trip.id, {
        trip: validated.trip,
        path: file.path,
        sha: raw.sha,
      });
    }
  }

  let pushedTrips = 0;
  let pulledTrips = 0;
  let mergedTrips = 0;
  let deletedLocalTrips = 0;
  let deletedRemoteTrips = 0;

  const pushTripToRemote = async (
    tripId: string,
    tripToPush: Trip,
    remote?: { trip: Trip; path: string; sha: string }
  ): Promise<void> => {
    const targetPath = resolveRemoteTripTargetPath(
      tripId,
      mergedTripPaths[tripId] ?? remote?.path,
      config.encryptBeforePush
    );

    const contentText = config.encryptBeforePush
      ? JSON.stringify(await encryptPayload(tripToPush, passphrase!), null, 2)
      : JSON.stringify(tripToPush, null, 2);

    await putGitHubFileBase64(
      config,
      targetPath,
      encodeContentBase64(contentText),
      buildCommitMessage(`sync: update trip ${tripId}`),
      targetPath === remote?.path ? remote.sha : undefined
    );

    if (remote && remote.path !== targetPath) {
      await deleteGitHubFile(
        config,
        remote.path,
        buildCommitMessage(`sync: replace trip file ${tripId}`),
        remote.sha
      ).catch(() => {});
    }

    mergedTripPaths[tripId] = targetPath;
    manifestDirty = true;
  };

  // 3a. Pre-scan all non-demo trips for concurrent offline edits before mutating anything
  const allTripIds = Array.from(new Set([...localTripMap.keys(), ...remoteTripMap.keys()]));
  const conflicts: TripConflictItem[] = [];
  const resolvedMerges = new Map<string, { choice: ConflictResolutionChoice; mergedTrip: Trip }>();

  for (const tripId of allTripIds) {
    const local = localTripMap.get(tripId);
    const remote = remoteTripMap.get(tripId);
    if (!local || !remote) continue;

    const deletedAt = mergedDeletedTrips[tripId];
    if (
      deletedAt &&
      (compareIso(deletedAt, local.updatedAt) > 0 ||
        compareIso(deletedAt, remote.trip.updatedAt) > 0)
    ) {
      continue;
    }

    if (compareIso(local.updatedAt, remote.trip.updatedAt) === 0) {
      continue;
    }

    const baseTs = localMeta.syncedTripUpdatedAt?.[tripId];
    const isFastForwardPush =
      Boolean(baseTs) &&
      compareIso(remote.trip.updatedAt, baseTs) <= 0 &&
      compareIso(local.updatedAt, baseTs) > 0;
    const isFastForwardPull =
      Boolean(baseTs) &&
      compareIso(local.updatedAt, baseTs) <= 0 &&
      compareIso(remote.trip.updatedAt, baseTs) > 0;

    if (isFastForwardPush || isFastForwardPull) {
      continue;
    }

    const bothAdvancedPastBase =
      Boolean(baseTs) &&
      compareIso(local.updatedAt, baseTs) > 0 &&
      compareIso(remote.trip.updatedAt, baseTs) > 0;
    const unbaselinedDiff = !baseTs && hasSubstantiveTripDiff(local, remote.trip);

    if (bothAdvancedPastBase || unbaselinedDiff) {
      const smart = mergeTripsSmart(local, remote.trip, localMeta.dirtySections?.[tripId]);
      const choice = resolutions?.[tripId];
      if (!choice) {
        conflicts.push({
          tripId,
          title: local.title || remote.trip.title,
          localUpdatedAt: local.updatedAt,
          remoteUpdatedAt: remote.trip.updatedAt,
          localSummary: smart.localSummary,
          remoteSummary: smart.remoteSummary,
          mergePreviewSummary: smart.mergePreviewSummary,
          localTrip: local,
          remoteTrip: remote.trip,
          mergedTrip: smart.mergedTrip,
          remotePath: remote.path,
        });
      } else {
        resolvedMerges.set(tripId, { choice, mergedTrip: smart.mergedTrip });
      }
    }
  }

  if (conflicts.length > 0) {
    throw new SyncConflictError(conflicts);
  }

  // Persist pulled preferences only after conflict scan passes so canceling has zero side effects
  if (prefsDirection === 'pulled') {
    savePreferences(finalPreferences);
  }

  // 3b. Execute tombstones, fast-forwards, and confirmed conflict resolutions
  for (const tripId of allTripIds) {
    let local = localTripMap.get(tripId);
    let remote = remoteTripMap.get(tripId);
    const deletedAt = mergedDeletedTrips[tripId];

    // Check remote deletion tombstone
    if (remote && deletedAt && compareIso(deletedAt, remote.trip.updatedAt) > 0) {
      await deleteGitHubFile(
        config,
        remote.path,
        buildCommitMessage(`sync: remove deleted trip ${tripId}`),
        remote.sha
      );
      remoteTripMap.delete(tripId);
      remote = undefined;
      delete mergedTripPaths[tripId];
      deletedRemoteTrips++;
      manifestDirty = true;
    }

    // Check local deletion tombstone
    if (local && deletedAt && compareIso(deletedAt, local.updatedAt) > 0) {
      await deleteTrip(tripId);
      localTripMap.delete(tripId);
      local = undefined;
      deletedLocalTrips++;
    }

    // Clear stale tombstone if surviving copy is newer than deletion
    if (deletedAt) {
      const survivingTs =
        local && remote
          ? compareIso(local.updatedAt, remote.trip.updatedAt) >= 0
            ? local.updatedAt
            : remote.trip.updatedAt
          : (local?.updatedAt ?? remote?.trip.updatedAt);
      if (survivingTs && compareIso(survivingTs, deletedAt) >= 0) {
        delete mergedDeletedTrips[tripId];
        manifestDirty = true;
      }
    }

    if (!local && !remote) {
      continue;
    }

    if (!local && remote) {
      await saveTrip(remote.trip, { preserveUpdatedAt: true });
      localTripMap.set(tripId, remote.trip);
      if (mergedTripPaths[tripId] !== remote.path) {
        mergedTripPaths[tripId] = remote.path;
        manifestDirty = true;
      }
      pulledTrips++;
      continue;
    }

    if (local && !remote) {
      await pushTripToRemote(tripId, local, undefined);
      pushedTrips++;
      continue;
    }

    // Both local and remote exist
    const currentLocal = local!;
    const currentRemote = remote!;
    if (mergedTripPaths[tripId] !== currentRemote.path) {
      mergedTripPaths[tripId] = currentRemote.path;
      manifestDirty = true;
    }

    const resolved = resolvedMerges.get(tripId);
    if (resolved) {
      if (resolved.choice === 'merge') {
        await saveTrip(resolved.mergedTrip, { preserveUpdatedAt: true });
        localTripMap.set(tripId, resolved.mergedTrip);
        await pushTripToRemote(tripId, resolved.mergedTrip, currentRemote);
        mergedTrips++;
      } else if (resolved.choice === 'local') {
        await pushTripToRemote(tripId, currentLocal, currentRemote);
        pushedTrips++;
      } else {
        await saveTrip(currentRemote.trip, { preserveUpdatedAt: true });
        localTripMap.set(tripId, currentRemote.trip);
        pulledTrips++;
      }
      continue;
    }

    const cmp = compareIso(currentLocal.updatedAt, currentRemote.trip.updatedAt);
    if (cmp === 0) {
      continue;
    }

    const baseTs = localMeta.syncedTripUpdatedAt?.[tripId];
    const isFastForwardPush =
      Boolean(baseTs) &&
      compareIso(currentRemote.trip.updatedAt, baseTs) <= 0 &&
      compareIso(currentLocal.updatedAt, baseTs) > 0;
    const isFastForwardPull =
      Boolean(baseTs) &&
      compareIso(currentLocal.updatedAt, baseTs) <= 0 &&
      compareIso(currentRemote.trip.updatedAt, baseTs) > 0;

    if (isFastForwardPush || (!isFastForwardPull && cmp > 0)) {
      await pushTripToRemote(tripId, currentLocal, currentRemote);
      pushedTrips++;
    } else {
      await saveTrip(currentRemote.trip, { preserveUpdatedAt: true });
      localTripMap.set(tripId, currentRemote.trip);
      pulledTrips++;
    }
  }

  // Prune stale tripPaths for trips that no longer exist
  for (const tripId of Object.keys(mergedTripPaths)) {
    if (!localTripMap.has(tripId)) {
      delete mergedTripPaths[tripId];
      manifestDirty = true;
    }
  }

  // 4. Incremental sync of voucher image blobs referenced by non-demo trips
  onProgress?.('正在增量同步离线凭证图…');
  const referencedKeys = new Set<string>();
  for (const trip of localTripMap.values()) {
    for (const doc of trip.vault?.documents ?? []) {
      if (doc.blobKey) {
        referencedKeys.add(doc.blobKey);
      }
    }
  }

  const remoteBlobFileByPath = new Map<string, GitHubTripFile>(
    blobsDirFiles.map((f) => [f.path, f])
  );
  const remoteBlobByKey = new Map<string, WorkspaceBlobMeta>();
  const nextManifestBlobs: Record<string, WorkspaceBlobMeta> = {};

  // Seed from remote manifest only if the referenced blob file actually exists in blobs/
  for (const [key, meta] of Object.entries(remoteManifest?.blobs ?? {})) {
    if (meta && typeof meta.path === 'string' && remoteBlobFileByPath.has(meta.path)) {
      remoteBlobByKey.set(key, meta);
      nextManifestBlobs[key] = meta;
    } else {
      manifestDirty = true;
    }
  }

  // Also discover blobs present in blobs/ directory even if not yet indexed in manifest
  for (const file of blobsDirFiles) {
    const parsed = parseBlobKeyFromFileName(file.name);
    if (!parsed) continue;
    if (!remoteBlobByKey.has(parsed.key)) {
      const inferredMeta: WorkspaceBlobMeta = {
        path: file.path,
        mimeType: parsed.encrypted ? 'application/octet-stream' : mimeForPath(file.path),
        createdAt: nowIso,
        size: file.size,
        encrypted: parsed.encrypted,
      };
      remoteBlobByKey.set(parsed.key, inferredMeta);
      nextManifestBlobs[parsed.key] = inferredMeta;
    }
  }

  const localBlobs = await getAllBlobs();
  const localBlobMap = new Map<string, StoredBlobRecord>(localBlobs.map((b) => [b.key, b]));

  let uploadedBlobs = 0;
  let downloadedBlobs = 0;

  // 4a. Upload local referenced blobs missing on remote
  for (const blobKey of referencedKeys) {
    const localRec = localBlobMap.get(blobKey);
    if (!localRec || remoteBlobByKey.has(blobKey)) {
      continue;
    }

    let activeRecord = localRec;
    if (
      activeRecord.blob.size > RECOMPRESS_THRESHOLD_BYTES &&
      activeRecord.mimeType.startsWith('image/')
    ) {
      const compressed = await compressVoucherImage(activeRecord.blob, activeRecord.name);
      if (compressed.compressedSize < activeRecord.blob.size) {
        activeRecord = {
          ...activeRecord,
          blob: compressed.blob,
          mimeType: compressed.mimeType,
          name: compressed.name,
        };
        await saveBlob(activeRecord);
        localBlobMap.set(blobKey, activeRecord);
      }
    }

    const dataBase64 = await blobToBase64(activeRecord.blob);
    const createdAt = activeRecord.createdAt || nowIso;

    if (config.encryptBeforePush) {
      const blobPath = `blobs/${sanitizePathSegment(blobKey)}.enc.json`;
      const payload: EncryptedBlobPayload = {
        mimeType: activeRecord.mimeType || 'image/jpeg',
        name: activeRecord.name,
        createdAt,
        dataBase64,
      };
      const envelope = await encryptPayload(payload, passphrase!);
      await putGitHubFileBase64(
        config,
        blobPath,
        encodeContentBase64(JSON.stringify(envelope)),
        buildCommitMessage(`sync: upload encrypted voucher ${blobKey}`)
      );
      const meta: WorkspaceBlobMeta = {
        path: blobPath,
        mimeType: payload.mimeType,
        name: payload.name,
        createdAt,
        size: activeRecord.blob.size,
        encrypted: true,
      };
      nextManifestBlobs[blobKey] = meta;
      remoteBlobByKey.set(blobKey, meta);
    } else {
      const ext = extensionForMime(activeRecord.mimeType || 'application/octet-stream');
      const blobPath = `blobs/${sanitizePathSegment(blobKey)}.${ext}`;
      await putGitHubFileBase64(
        config,
        blobPath,
        dataBase64,
        buildCommitMessage(`sync: upload voucher ${blobKey}`)
      );
      const meta: WorkspaceBlobMeta = {
        path: blobPath,
        mimeType: activeRecord.mimeType || mimeForPath(blobPath),
        name: activeRecord.name,
        createdAt,
        size: activeRecord.blob.size,
        encrypted: false,
      };
      nextManifestBlobs[blobKey] = meta;
      remoteBlobByKey.set(blobKey, meta);
    }

    uploadedBlobs++;
    manifestDirty = true;
  }

  // 4b. Download remote referenced blobs missing locally
  for (const blobKey of referencedKeys) {
    if (localBlobMap.has(blobKey)) {
      continue;
    }
    const remoteMeta = remoteBlobByKey.get(blobKey);
    if (!remoteMeta) {
      continue;
    }

    const raw = await getGitHubFileRaw(config, remoteMeta.path);
    if (!raw) {
      continue;
    }

    if (remoteMeta.encrypted || remoteMeta.path.endsWith('.enc.json')) {
      const text = decodeContentBase64(raw.base64);
      const decoded = (await decodeJsonOrDecrypt(text, passphrase)) as Partial<EncryptedBlobPayload>;
      if (!decoded || typeof decoded.dataBase64 !== 'string') {
        continue;
      }
      const mimeType =
        typeof decoded.mimeType === 'string' && decoded.mimeType
          ? decoded.mimeType
          : 'image/jpeg';
      const blob = base64ToBlob(decoded.dataBase64, mimeType);
      const record: StoredBlobRecord = {
        key: blobKey,
        blob,
        mimeType,
        name: typeof decoded.name === 'string' ? decoded.name : remoteMeta.name,
        createdAt: typeof decoded.createdAt === 'string' ? decoded.createdAt : remoteMeta.createdAt,
      };
      await saveBlob(record);
      localBlobMap.set(blobKey, record);
    } else {
      const mimeType = remoteMeta.mimeType || mimeForPath(remoteMeta.path);
      const blob = base64ToBlob(raw.base64, mimeType);
      const record: StoredBlobRecord = {
        key: blobKey,
        blob,
        mimeType,
        name: remoteMeta.name,
        createdAt: remoteMeta.createdAt || nowIso,
      };
      await saveBlob(record);
      localBlobMap.set(blobKey, record);
    }

    downloadedBlobs++;
  }

  // 5. Reconcile activeTripId & write back workspace manifest only when needed
  if (
    prefsDirection === 'pulled' &&
    remoteManifest?.activeTripId &&
    localTripMap.has(remoteManifest.activeTripId)
  ) {
    saveActiveTripId(remoteManifest.activeTripId);
  }

  const currentActiveId = loadActiveTripId();
  const resolvedActiveTripId =
    currentActiveId && localTripMap.has(currentActiveId)
      ? currentActiveId
      : (Array.from(localTripMap.keys())[0] ?? null);

  const syncedAt = new Date().toISOString();
  const targetManifestPath = config.encryptBeforePush
    ? ENCRYPTED_MANIFEST_PATH
    : PLAIN_MANIFEST_PATH;

  const shouldWriteManifest =
    !remoteManifest ||
    manifestDirty ||
    pushedTrips > 0 ||
    mergedTrips > 0 ||
    deletedRemoteTrips > 0 ||
    uploadedBlobs > 0 ||
    prefsDirection === 'pushed' ||
    remoteManifestPath !== targetManifestPath;

  if (shouldWriteManifest) {
    onProgress?.('正在更新远端同步索引…');
    const nextManifest: WorkspaceManifest = {
      format: 'travel-plan-workspace',
      version: 1,
      updatedAt: syncedAt,
      activeTripId: resolvedActiveTripId,
      preferences: finalPreferences,
      preferencesUpdatedAt: mergedPrefsUpdatedAt,
      deletedTrips: mergedDeletedTrips,
      tripPaths: mergedTripPaths,
      blobs: nextManifestBlobs,
    };

    const manifestText = config.encryptBeforePush
      ? JSON.stringify(await encryptPayload(nextManifest, passphrase!), null, 2)
      : JSON.stringify(nextManifest, null, 2);

    const knownManifestSha =
      remoteManifestPath === targetManifestPath ? remoteManifestSha : undefined;

    await putGitHubFileBase64(
      config,
      targetManifestPath,
      encodeContentBase64(manifestText),
      buildCommitMessage('sync: update workspace manifest'),
      knownManifestSha
    );

    if (remoteManifestPath && remoteManifestPath !== targetManifestPath) {
      await deleteGitHubFile(
        config,
        remoteManifestPath,
        buildCommitMessage('sync: switch workspace manifest mode'),
        remoteManifestSha
      ).catch(() => {});
    }
  }

  const summary = formatSyncSummary({
    pushedTrips,
    pulledTrips,
    mergedTrips,
    deletedLocalTrips,
    deletedRemoteTrips,
    uploadedBlobs,
    downloadedBlobs,
    prefsDirection,
  });

  const nextSyncedTripUpdatedAt: Record<string, string> = {};
  for (const [tripId, trip] of localTripMap.entries()) {
    nextSyncedTripUpdatedAt[tripId] = trip.updatedAt;
  }

  saveWorkspaceMeta({
    preferencesUpdatedAt: mergedPrefsUpdatedAt,
    lastSyncedPreferencesAt: mergedPrefsUpdatedAt,
    deletedTrips: mergedDeletedTrips,
    tripPaths: mergedTripPaths,
    syncedTripUpdatedAt: nextSyncedTripUpdatedAt,
    dirtySections: {},
    lastSyncedAt: syncedAt,
    lastSyncSummary: summary,
  });

  return {
    pushedTrips,
    pulledTrips,
    mergedTrips,
    deletedLocalTrips,
    deletedRemoteTrips,
    uploadedBlobs,
    downloadedBlobs,
    prefsDirection,
    syncedAt,
    summary,
  };
}
