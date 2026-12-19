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
  TripDirtySection,
  WorkspaceBlobMeta,
  WorkspaceManifest,
  WorkspaceSyncResult,
} from '../types/trip';
import { CryptoPassphraseError, decryptPayload, encryptPayload, isEncryptedEnvelope } from './crypto';
import {
  deleteSyncBase,
  deleteTrip,
  enqueueTripWrite,
  getAllBlobs,
  getAllTrips,
  getSyncBase,
  getTripById,
  saveBlob,
  saveSyncBase,
  saveTrip,
  validateTripObject,
  waitForPendingTripWrites,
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
  computeNextDirtySectionsAfterSync,
  isWorkspaceSyncRunning,
  loadActiveTripId,
  loadPreferences,
  loadWorkspaceMeta,
  nextMonotonicTimestamp,
  saveActiveTripId,
  savePreferences,
  saveWorkspaceMeta,
  subscribeWorkspaceSyncState,
  tryAcquireWorkspaceSyncLock,
} from './ios';
import { hasSubstantiveTripDiff, mergeTripsSmart } from './tripMerge';

export { isWorkspaceSyncRunning, subscribeWorkspaceSyncState };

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

export class SyncAlreadyInProgressError extends Error {
  readonly code = 'SYNC_IN_PROGRESS' as const;

  constructor(message = '正在进行整库同步，请等待当前同步完成后再试') {
    super(message);
    this.name = 'SyncAlreadyInProgressError';
  }
}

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

interface RemoteTripEntry {
  trip: Trip;
  path: string;
  sha: string;
  isEncrypted: boolean;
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

function extractTripFileStem(fileName: string): string | null {
  if (fileName.endsWith('.enc.json')) {
    const stem = fileName.slice(0, -'.enc.json'.length);
    return stem || null;
  }
  if (fileName.endsWith('.trip.json')) {
    const stem = fileName.slice(0, -'.trip.json'.length);
    return stem || null;
  }
  return null;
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

async function decodeJsonOrDecryptWithMeta(
  rawText: string,
  passphrase?: string
): Promise<{ data: unknown; wasEncrypted: boolean }> {
  const parsed: unknown = JSON.parse(rawText);
  if (isEncryptedEnvelope(parsed)) {
    if (!passphrase) {
      throw new SyncPassphraseRequiredError(
        '远端数据已加密，请输入同步口令以继续',
        parsed.hint
      );
    }
    return {
      data: await decryptPayload(parsed, passphrase),
      wasEncrypted: true,
    };
  }
  return {
    data: parsed,
    wasEncrypted: false,
  };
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
  migratedPlaintextCount: number;
  skippedUnwritableCount: number;
  casRemergedTrips: number;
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
  if (counts.migratedPlaintextCount > 0) {
    parts.push(`加密迁移并清理 ${counts.migratedPlaintextCount} 个远端明文文件`);
  }
  if (counts.prefsDirection === 'pushed') parts.push('推送偏好设置');
  if (counts.prefsDirection === 'pulled') parts.push('拉取偏好设置');
  if (counts.casRemergedTrips > 0) {
    parts.push(`${counts.casRemergedTrips} 份行程在同步期间有本机新编辑，已保留并本地三方合并，请再次同步上传`);
  }
  if (counts.skippedUnwritableCount > 0) {
    parts.push(`跳过 ${counts.skippedUnwritableCount} 个远端无法解析的高版本/损坏文件，避免误覆盖`);
  }
  return parts.length > 0 ? parts.join('，') : '已是最新，无变更';
}

function cloneDirtySections(
  input?: Record<string, TripDirtySection[]>
): Record<string, TripDirtySection[]> {
  const out: Record<string, TripDirtySection[]> = {};
  if (!input) return out;
  for (const [k, list] of Object.entries(input)) {
    if (Array.isArray(list) && list.length > 0) {
      out[k] = [...list];
    }
  }
  return out;
}

export type TripSyncDecision = 'noop' | 'push' | 'pull' | 'conflict';

/**
 * Determines sync direction for a trip present on both local and remote.
 * Strictly honors `localDirtySections` so skewed clocks never cause remote to silently overwrite local edits.
 */
export function classifyTripSyncDirection(params: {
  localTrip: Trip;
  remoteTrip: Trip;
  baseTs?: string;
  localDirtySections?: TripDirtySection[];
  remoteShaChanged?: boolean;
}): TripSyncDecision {
  const { localTrip, remoteTrip, baseTs, localDirtySections, remoteShaChanged } = params;
  const hasLocalDirty = Boolean(localDirtySections && localDirtySections.length > 0);
  const cmp = compareIso(localTrip.updatedAt, remoteTrip.updatedAt);

  if (hasLocalDirty) {
    if (baseTs) {
      const remoteAdvancedPastBase =
        compareIso(remoteTrip.updatedAt, baseTs) > 0 || Boolean(remoteShaChanged);
      // Remote still at/before base while local has dirty edits -> push (even if local clock was behind)
      if (!remoteAdvancedPastBase) {
        return 'push';
      }
      // Partial failure recovery: if local and remote already match substantively, avoid false conflict
      if (!hasSubstantiveTripDiff(localTrip, remoteTrip)) {
        return 'noop';
      }
      // Remote also changed past base while local has dirty edits -> MUST merge/conflict
      return 'conflict';
    }
    // No baseTs recorded, yet local has explicit dirty edits
    if (hasSubstantiveTripDiff(localTrip, remoteTrip)) {
      return 'conflict';
    }
    return cmp > 0 ? 'push' : 'noop';
  }

  if (cmp === 0) {
    if (remoteShaChanged && hasSubstantiveTripDiff(localTrip, remoteTrip)) {
      return 'pull';
    }
    return 'noop';
  }

  if (baseTs) {
    const localAdvanced = compareIso(localTrip.updatedAt, baseTs) > 0;
    const remoteAdvanced =
      compareIso(remoteTrip.updatedAt, baseTs) > 0 || Boolean(remoteShaChanged);
    if (localAdvanced && !remoteAdvanced) return 'push';
    if (!localAdvanced && remoteAdvanced) return 'pull';
    if (localAdvanced && remoteAdvanced) {
      return hasSubstantiveTripDiff(localTrip, remoteTrip) ? 'conflict' : 'noop';
    }
    return cmp > 0 ? 'push' : 'pull';
  }

  if (hasSubstantiveTripDiff(localTrip, remoteTrip)) {
    return 'conflict';
  }
  return cmp > 0 ? 'push' : 'pull';
}

export async function syncWorkspaceWithGitHub(
  config: GitHubSyncConfig,
  options?: {
    passphrase?: string;
    resolutions?: Record<string, ConflictResolutionChoice>;
    expectedConflictShas?: Record<string, string>;
    onProgress?: (stage: string) => void;
  }
): Promise<WorkspaceSyncResult> {
  if (!config.owner.trim() || !config.repo.trim() || !config.token.trim()) {
    throw new Error('请填写完整的 Owner、Repo 与 Fine-grained PAT');
  }

  const releaseLock = tryAcquireWorkspaceSyncLock();
  if (!releaseLock) {
    throw new SyncAlreadyInProgressError();
  }

  try {
    return await runWorkspaceSyncLocked(config, options);
  } finally {
    releaseLock();
  }
}

async function runWorkspaceSyncLocked(
  config: GitHubSyncConfig,
  options?: {
    passphrase?: string;
    resolutions?: Record<string, ConflictResolutionChoice>;
    expectedConflictShas?: Record<string, string>;
    onProgress?: (stage: string) => void;
  }
): Promise<WorkspaceSyncResult> {
  const onProgress = options?.onProgress;
  const passphrase = options?.passphrase?.trim() || undefined;
  const resolutions = options?.resolutions;
  const expectedConflictShas = options?.expectedConflictShas;

  // Flush any pending UI IndexedDB writes before taking start snapshots
  await waitForPendingTripWrites();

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
  let manifestDecryptedWithPassphrase = false;

  if (preferredManifestEntry) {
    remoteManifestPath = preferredManifestEntry.path;
    remoteManifestSha = preferredManifestEntry.raw.sha;
    const text = decodeContentBase64(preferredManifestEntry.raw.base64);
    const { data: decoded, wasEncrypted } = await decodeJsonOrDecryptWithMeta(text, passphrase);
    if (isWorkspaceManifest(decoded)) {
      remoteManifest = decoded;
      if (wasEncrypted) {
        manifestDecryptedWithPassphrase = true;
      }
    } else if (
      decoded &&
      typeof decoded === 'object' &&
      !Array.isArray(decoded) &&
      (decoded as Record<string, unknown>).format === 'travel-plan-workspace' &&
      (decoded as Record<string, unknown>).version !== 1
    ) {
      throw new Error(
        `远端工作区索引版本不兼容（version=${String((decoded as Record<string, unknown>).version)}），已中止同步以避免覆盖`
      );
    } else {
      throw new Error(`远端工作区索引 ${remoteManifestPath} 格式无效，已中止同步以避免误覆盖`);
    }
  }

  // Require passphrase upfront when encryption mode is enabled to avoid partial syncs.
  if (config.encryptBeforePush && !passphrase) {
    throw new SyncPassphraseRequiredError('已开启端到端加密同步，请输入加密口令以继续');
  }

  const remoteTripFiles: GitHubTripFile[] = tripsDirFiles.filter(
    (f) => f.name.endsWith('.trip.json') || f.name.endsWith('.enc.json')
  );

  // 2. Snapshot local meta & merge tombstones + preferences
  onProgress?.('正在合并偏好设置与删除记录…');
  const nowIso = new Date().toISOString();
  const localMeta = loadWorkspaceMeta();
  const localPrefs = loadPreferences();
  const startDirtySections = cloneDirtySections(localMeta.dirtySections);
  const startPreferencesUpdatedAt = localMeta.preferencesUpdatedAt;
  const startDeletedTrips: Record<string, string> = { ...localMeta.deletedTrips };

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

  // 3. Snapshot local non-demo trips & scan remote trips (tracking unwritable files)
  onProgress?.('正在双向同步全部行程…');
  const allLocalTrips = await getAllTrips();
  const localTripMap = new Map<string, Trip>();
  const startUpdatedAt: Record<string, string> = {};
  const stemToLocalTripId = new Map<string, string>();
  for (const trip of allLocalTrips) {
    if (!trip.isDemo) {
      localTripMap.set(trip.id, trip);
      startUpdatedAt[trip.id] = trip.updatedAt;
      stemToLocalTripId.set(sanitizePathSegment(trip.id), trip.id);
    }
  }

  const pathToTripId = new Map<string, string>();
  for (const [tid, p] of Object.entries(remoteManifest?.tripPaths ?? {})) {
    if (p) pathToTripId.set(p, tid);
  }
  for (const [tid, p] of Object.entries(localMeta.tripPaths ?? {})) {
    if (p && !pathToTripId.has(p)) pathToTripId.set(p, tid);
  }

  const unwritableRemotePaths = new Set<string>();
  const unwritableTripIds = new Set<string>();
  const unwritableReasons: Array<{ path: string; tripId?: string; reason: string }> = [];

  const markRemoteFileUnwritable = (
    file: GitHubTripFile,
    reason: string,
    explicitTripId?: string
  ) => {
    unwritableRemotePaths.add(file.path);
    const stem = extractTripFileStem(file.name);
    const inferredIds = new Set<string>();
    if (explicitTripId && explicitTripId.trim()) inferredIds.add(explicitTripId.trim());
    const fromManifest = pathToTripId.get(file.path);
    if (fromManifest) inferredIds.add(fromManifest);
    if (stem) {
      const fromLocalStem = stemToLocalTripId.get(stem);
      if (fromLocalStem) inferredIds.add(fromLocalStem);
      inferredIds.add(stem);
    }
    for (const tid of inferredIds) {
      unwritableTripIds.add(tid);
    }
    unwritableReasons.push({
      path: file.path,
      tripId: explicitTripId ?? fromManifest ?? (stem ? stemToLocalTripId.get(stem) ?? stem : undefined),
      reason,
    });
  };

  const remoteTripMap = new Map<string, RemoteTripEntry>();
  const readableTripFilesByPath = new Map<
    string,
    { tripId: string; sha: string; isEncrypted: boolean }
  >();
  const extraPlaintextFilesByTripId = new Map<string, Array<{ path: string; sha: string }>>();

  for (const file of remoteTripFiles) {
    const raw = await getGitHubFileRaw(config, file.path);
    if (!raw) continue;
    let parsed: unknown;
    let wasEncrypted = false;
    try {
      const text = decodeContentBase64(raw.base64);
      const decodedRes = await decodeJsonOrDecryptWithMeta(text, passphrase);
      parsed = decodedRes.data;
      wasEncrypted = decodedRes.wasEncrypted;
    } catch (err) {
      if (err instanceof SyncPassphraseRequiredError) {
        throw err;
      }
      // Re-throw wrong passphrase errors only when the passphrase was not already proven valid
      // by decrypting the workspace manifest. Once manifest decryption succeeded with this
      // passphrase, isolate a single unreadable/old-key .enc.json trip via markRemoteFileUnwritable.
      if (!manifestDecryptedWithPassphrase && err instanceof CryptoPassphraseError) {
        throw err;
      }
      markRemoteFileUnwritable(
        file,
        err instanceof Error ? err.message : '远端行程文件解析或解密失败'
      );
      continue;
    }

    const validated = validateTripObject(parsed);
    if (!validated.valid) {
      const explicitId =
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof (parsed as Record<string, unknown>).id === 'string'
          ? ((parsed as Record<string, unknown>).id as string)
          : undefined;
      markRemoteFileUnwritable(file, validated.error, explicitId);
      continue;
    }
    if (validated.trip.isDemo) {
      continue;
    }

    const isFileEncrypted = wasEncrypted && file.path.endsWith('.enc.json');
    readableTripFilesByPath.set(file.path, {
      tripId: validated.trip.id,
      sha: raw.sha,
      isEncrypted: isFileEncrypted,
    });

    if (!isFileEncrypted) {
      const list = extraPlaintextFilesByTripId.get(validated.trip.id) ?? [];
      list.push({ path: file.path, sha: raw.sha });
      extraPlaintextFilesByTripId.set(validated.trip.id, list);
    }

    const existingRemote = remoteTripMap.get(validated.trip.id);
    if (
      !existingRemote ||
      compareIso(validated.trip.updatedAt, existingRemote.trip.updatedAt) > 0 ||
      (compareIso(validated.trip.updatedAt, existingRemote.trip.updatedAt) === 0 &&
        config.encryptBeforePush &&
        isFileEncrypted &&
        !existingRemote.isEncrypted)
    ) {
      remoteTripMap.set(validated.trip.id, {
        trip: validated.trip,
        path: file.path,
        sha: raw.sha,
        isEncrypted: isFileEncrypted,
      });
    }
  }

  let pushedTrips = 0;
  let pulledTrips = 0;
  let mergedTrips = 0;
  let deletedLocalTrips = 0;
  let deletedRemoteTrips = 0;
  let migratedPlaintextCount = 0;
  let casRemergedTrips = 0;

  // Track trips that synced cleanly and their expected post-sync local/remote baseline timestamps
  const syncedTripIds = new Set<string>();
  const syncedFinalUpdatedAt: Record<string, string> = {};
  const syncedTripBaselineUpdatedAt: Record<string, string> = {};
  const syncedTripBaselineSha: Record<string, string> = {};

  const isTripBlockedByUnwritable = (tripId: string, remote?: RemoteTripEntry): boolean => {
    if (unwritableTripIds.has(tripId)) return true;
    const mappedPath = mergedTripPaths[tripId];
    if (mappedPath && unwritableRemotePaths.has(mappedPath)) return true;
    const candidateTarget = resolveRemoteTripTargetPath(
      tripId,
      mappedPath ?? remote?.path,
      config.encryptBeforePush
    );
    if (unwritableRemotePaths.has(candidateTarget)) return true;
    return false;
  };

  const cleanupExtraPlaintextTripFiles = async (
    tripId: string,
    keepPath: string,
    alreadyDeletedPath?: string
  ): Promise<void> => {
    if (!config.encryptBeforePush) return;
    const extras = extraPlaintextFilesByTripId.get(tripId);
    if (!extras || extras.length === 0) return;
    for (const extra of extras) {
      if (extra.path === keepPath || extra.path === alreadyDeletedPath) continue;
      if (unwritableRemotePaths.has(extra.path)) continue;
      await deleteGitHubFile(
        config,
        extra.path,
        buildCommitMessage(`sync: remove plaintext trip ${tripId}`),
        extra.sha
      );
      migratedPlaintextCount += 1;
      manifestDirty = true;
    }
  };

  const pushTripToRemote = async (
    tripId: string,
    tripToPush: Trip,
    remote?: RemoteTripEntry
  ): Promise<void> => {
    const targetPath = resolveRemoteTripTargetPath(
      tripId,
      mergedTripPaths[tripId] ?? remote?.path,
      config.encryptBeforePush
    );

    if (unwritableTripIds.has(tripId) || unwritableRemotePaths.has(targetPath)) {
      throw new Error(`远端文件 ${targetPath} 无法解析，已禁止覆盖写入`);
    }

    const contentText = config.encryptBeforePush
      ? JSON.stringify(await encryptPayload(tripToPush, passphrase!), null, 2)
      : JSON.stringify(tripToPush, null, 2);

    // Only supply knownSha when updating a file we already read and verified belongs to this tripId
    let knownSha: string | undefined;
    if (targetPath === remote?.path) {
      knownSha = remote.sha;
    } else {
      const readableAtTarget = readableTripFilesByPath.get(targetPath);
      if (readableAtTarget && readableAtTarget.tripId === tripId) {
        knownSha = readableAtTarget.sha;
      }
    }

    const putRes = await putGitHubFileBase64(
      config,
      targetPath,
      encodeContentBase64(contentText),
      buildCommitMessage(`sync: update trip ${tripId}`),
      knownSha
    );

    readableTripFilesByPath.set(targetPath, {
      tripId,
      sha: putRes.sha,
      isEncrypted: config.encryptBeforePush,
    });
    if (putRes.sha) {
      syncedTripBaselineSha[tripId] = putRes.sha;
    }

    let deletedOldPath: string | undefined;
    if (remote && remote.path !== targetPath) {
      const isPlaintextMigration =
        config.encryptBeforePush && (!remote.isEncrypted || !remote.path.endsWith('.enc.json'));
      if (isPlaintextMigration) {
        await deleteGitHubFile(
          config,
          remote.path,
          buildCommitMessage(`sync: remove plaintext trip ${tripId}`),
          remote.sha
        );
        migratedPlaintextCount += 1;
        deletedOldPath = remote.path;
      } else {
        await deleteGitHubFile(
          config,
          remote.path,
          buildCommitMessage(`sync: replace trip file ${tripId}`),
          remote.sha
        ).catch(() => {});
        deletedOldPath = remote.path;
      }
    } else if (remote && remote.path === targetPath && config.encryptBeforePush && !remote.isEncrypted) {
      // Replaced plaintext JSON stored inside an .enc.json path with real encrypted payload
      migratedPlaintextCount += 1;
    }

    await cleanupExtraPlaintextTripFiles(tripId, targetPath, deletedOldPath);

    mergedTripPaths[tripId] = targetPath;
    manifestDirty = true;
  };

  // CAS-protected local save for pull operations: never overwrite mid-sync user edits!
  const savePulledTripWithCas = async (
    tripId: string,
    remoteTrip: Trip
  ): Promise<{ casRemerged: boolean; localTripAfter: Trip }> => {
    return enqueueTripWrite(tripId, async () => {
      const latestLocal = await getTripById(tripId);
      const expectedStart = startUpdatedAt[tripId];

      const changedMidSync = expectedStart
        ? Boolean(latestLocal && latestLocal.updatedAt !== expectedStart)
        : Boolean(latestLocal);

      if (changedMidSync && latestLocal) {
        const baseTrip = await getSyncBase(tripId);
        const latestDirty = loadWorkspaceMeta().dirtySections?.[tripId];
        const remerged = mergeTripsSmart(latestLocal, remoteTrip, latestDirty, baseTrip);
        await saveTrip(remerged.mergedTrip, { preserveUpdatedAt: true });
        await saveSyncBase(remoteTrip);
        return { casRemerged: true, localTripAfter: remerged.mergedTrip };
      }

      await saveTrip(remoteTrip, { preserveUpdatedAt: true });
      await saveSyncBase(remoteTrip);
      return { casRemerged: false, localTripAfter: remoteTrip };
    });
  };

  // 3a. Pre-scan all non-demo trips for concurrent offline edits before mutating anything
  const allTripIds = Array.from(new Set([...localTripMap.keys(), ...remoteTripMap.keys()]));
  const conflicts: TripConflictItem[] = [];
  const resolvedMerges = new Map<string, { choice: ConflictResolutionChoice; mergedTrip: Trip }>();

  for (const tripId of allTripIds) {
    const local = localTripMap.get(tripId);
    const remote = remoteTripMap.get(tripId);
    if (!local || !remote) continue;
    if (isTripBlockedByUnwritable(tripId, remote)) continue;

    const deletedAt = mergedDeletedTrips[tripId];
    if (
      deletedAt &&
      (compareIso(deletedAt, local.updatedAt) > 0 ||
        compareIso(deletedAt, remote.trip.updatedAt) > 0)
    ) {
      continue;
    }

    const baseTs = localMeta.syncedTripUpdatedAt?.[tripId];
    const baseSha = localMeta.syncedTripShas?.[tripId];
    const remoteShaChanged = Boolean(baseSha && remote.sha && remote.sha !== baseSha);
    const decision = classifyTripSyncDirection({
      localTrip: local,
      remoteTrip: remote.trip,
      baseTs,
      localDirtySections: startDirtySections[tripId],
      remoteShaChanged,
    });

    if (decision === 'conflict') {
      const baseTrip = await getSyncBase(tripId);
      const smart = mergeTripsSmart(
        local,
        remote.trip,
        startDirtySections[tripId],
        baseTrip
      );
      const choice = resolutions?.[tripId];
      const expectedSha = expectedConflictShas?.[tripId];
      const remoteMovedSinceReview = Boolean(
        choice && expectedSha && remote.sha && remote.sha !== expectedSha
      );
      if (!choice || remoteMovedSinceReview) {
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
          remoteSha: remote.sha,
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

  // 3b. Execute tombstones, fast-forwards, encryption migrations, and confirmed conflict resolutions
  for (const tripId of allTripIds) {
    let local = localTripMap.get(tripId);
    let remote = remoteTripMap.get(tripId);

    if (isTripBlockedByUnwritable(tripId, remote)) {
      continue;
    }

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

    // Check local deletion tombstone (CAS-protected: never delete if edited mid-sync)
    if (local && deletedAt && compareIso(deletedAt, local.updatedAt) > 0) {
      const deleteOutcome = await enqueueTripWrite(tripId, async () => {
        const latestLocal = await getTripById(tripId);
        if (
          latestLocal &&
          startUpdatedAt[tripId] &&
          latestLocal.updatedAt !== startUpdatedAt[tripId]
        ) {
          return { aborted: true as const, latestLocal };
        }
        await deleteTrip(tripId);
        return { aborted: false as const };
      });
      if (deleteOutcome.aborted) {
        local = deleteOutcome.latestLocal;
        localTripMap.set(tripId, local);
        casRemergedTrips++;
      } else {
        localTripMap.delete(tripId);
        local = undefined;
        deletedLocalTrips++;
      }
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
      await deleteSyncBase(tripId);
      syncedTripIds.add(tripId);
      continue;
    }

    if (!local && remote) {
      const casRes = await savePulledTripWithCas(tripId, remote.trip);
      localTripMap.set(tripId, casRes.localTripAfter);
      if (mergedTripPaths[tripId] !== remote.path) {
        mergedTripPaths[tripId] = remote.path;
        manifestDirty = true;
      }

      if (casRes.casRemerged) {
        casRemergedTrips++;
        syncedTripBaselineUpdatedAt[tripId] = remote.trip.updatedAt;
      } else {
        pulledTrips++;
        syncedTripIds.add(tripId);
        syncedFinalUpdatedAt[tripId] = remote.trip.updatedAt;
        syncedTripBaselineUpdatedAt[tripId] = remote.trip.updatedAt;
      }
      if (remote.sha) {
        syncedTripBaselineSha[tripId] = remote.sha;
      }

      // If encryption mode is enabled and remote file is still plaintext, migrate remote file now
      if (config.encryptBeforePush && (!remote.isEncrypted || !remote.path.endsWith('.enc.json'))) {
        await pushTripToRemote(tripId, remote.trip, remote);
      } else {
        await cleanupExtraPlaintextTripFiles(tripId, remote.path);
      }
      continue;
    }

    if (local && !remote) {
      await pushTripToRemote(tripId, local, undefined);
      await saveSyncBase(local);
      pushedTrips++;
      syncedTripIds.add(tripId);
      syncedFinalUpdatedAt[tripId] = local.updatedAt;
      syncedTripBaselineUpdatedAt[tripId] = local.updatedAt;
      continue;
    }

    // Both local and remote exist
    const currentLocal = local!;
    const currentRemote = remote!;
    const remoteNeedsEncryptMigration =
      config.encryptBeforePush &&
      (!currentRemote.isEncrypted || !currentRemote.path.endsWith('.enc.json'));

    if (mergedTripPaths[tripId] !== currentRemote.path) {
      mergedTripPaths[tripId] = currentRemote.path;
      manifestDirty = true;
    }

    const resolved = resolvedMerges.get(tripId);
    if (resolved) {
      if (resolved.choice === 'merge') {
        const finalMerged = await enqueueTripWrite(tripId, async () => {
          const latestLocal = await getTripById(tripId);
          let tripToSave = resolved.mergedTrip;
          if (
            latestLocal &&
            startUpdatedAt[tripId] &&
            latestLocal.updatedAt !== startUpdatedAt[tripId]
          ) {
            const baseTrip = await getSyncBase(tripId);
            const latestDirty = loadWorkspaceMeta().dirtySections?.[tripId];
            tripToSave = mergeTripsSmart(
              latestLocal,
              currentRemote.trip,
              latestDirty,
              baseTrip
            ).mergedTrip;
          }
          await saveTrip(tripToSave, { preserveUpdatedAt: true });
          return tripToSave;
        });
        localTripMap.set(tripId, finalMerged);
        await pushTripToRemote(tripId, finalMerged, currentRemote);
        await saveSyncBase(finalMerged);
        mergedTrips++;
        syncedTripIds.add(tripId);
        syncedFinalUpdatedAt[tripId] = finalMerged.updatedAt;
        syncedTripBaselineUpdatedAt[tripId] = finalMerged.updatedAt;
      } else if (resolved.choice === 'local') {
        await pushTripToRemote(tripId, currentLocal, currentRemote);
        await saveSyncBase(currentLocal);
        pushedTrips++;
        syncedTripIds.add(tripId);
        syncedFinalUpdatedAt[tripId] = currentLocal.updatedAt;
        syncedTripBaselineUpdatedAt[tripId] = currentLocal.updatedAt;
      } else {
        const casRes = await savePulledTripWithCas(tripId, currentRemote.trip);
        localTripMap.set(tripId, casRes.localTripAfter);
        if (casRes.casRemerged) {
          casRemergedTrips++;
          syncedTripBaselineUpdatedAt[tripId] = currentRemote.trip.updatedAt;
        } else {
          pulledTrips++;
          syncedTripIds.add(tripId);
          syncedFinalUpdatedAt[tripId] = currentRemote.trip.updatedAt;
          syncedTripBaselineUpdatedAt[tripId] = currentRemote.trip.updatedAt;
        }
        if (currentRemote.sha) {
          syncedTripBaselineSha[tripId] = currentRemote.sha;
        }
        if (remoteNeedsEncryptMigration) {
          await pushTripToRemote(tripId, currentRemote.trip, currentRemote);
        } else {
          await cleanupExtraPlaintextTripFiles(tripId, currentRemote.path);
        }
      }
      continue;
    }

    const baseTs = localMeta.syncedTripUpdatedAt?.[tripId];
    const baseSha = localMeta.syncedTripShas?.[tripId];
    const remoteShaChanged = Boolean(baseSha && currentRemote.sha && currentRemote.sha !== baseSha);
    const decision = classifyTripSyncDirection({
      localTrip: currentLocal,
      remoteTrip: currentRemote.trip,
      baseTs,
      localDirtySections: startDirtySections[tripId],
      remoteShaChanged,
    });

    if (decision === 'noop') {
      if (currentRemote.sha) {
        syncedTripBaselineSha[tripId] = currentRemote.sha;
      }
      // Force migration even when timestamps are identical if encryption mode is on & remote is plaintext
      if (remoteNeedsEncryptMigration) {
        await pushTripToRemote(tripId, currentLocal, currentRemote);
      } else {
        await cleanupExtraPlaintextTripFiles(tripId, currentRemote.path);
      }
      // Seed syncBase on first upgrade if missing or outdated
      const existingBase = await getSyncBase(tripId);
      if (!existingBase || existingBase.updatedAt !== currentLocal.updatedAt) {
        await saveSyncBase(currentLocal);
      }
      syncedTripIds.add(tripId);
      syncedFinalUpdatedAt[tripId] = currentLocal.updatedAt;
      syncedTripBaselineUpdatedAt[tripId] = currentLocal.updatedAt;
      continue;
    }

    if (decision === 'push') {
      let tripToPush = currentLocal;
      // If a dirty local edit had a skewed timestamp <= remote/base, advance it monotonically before push
      if (compareIso(currentLocal.updatedAt, currentRemote.trip.updatedAt) <= 0) {
        const bumpedTs = nextMonotonicTimestamp(
          currentLocal.updatedAt,
          currentRemote.trip.updatedAt,
          baseTs
        );
        tripToPush = await enqueueTripWrite(tripId, async () => {
          const latestLocal = await getTripById(tripId);
          if (
            latestLocal &&
            startUpdatedAt[tripId] &&
            latestLocal.updatedAt !== startUpdatedAt[tripId]
          ) {
            return { ...currentLocal, updatedAt: bumpedTs };
          }
          const updatedLocal: Trip = { ...currentLocal, updatedAt: bumpedTs };
          await saveTrip(updatedLocal, { preserveUpdatedAt: true });
          return updatedLocal;
        });
        localTripMap.set(tripId, tripToPush);
      }
      await pushTripToRemote(tripId, tripToPush, currentRemote);
      await saveSyncBase(tripToPush);
      pushedTrips++;
      syncedTripIds.add(tripId);
      syncedFinalUpdatedAt[tripId] = tripToPush.updatedAt;
      syncedTripBaselineUpdatedAt[tripId] = tripToPush.updatedAt;
    } else {
      const casRes = await savePulledTripWithCas(tripId, currentRemote.trip);
      localTripMap.set(tripId, casRes.localTripAfter);
      if (casRes.casRemerged) {
        casRemergedTrips++;
        syncedTripBaselineUpdatedAt[tripId] = currentRemote.trip.updatedAt;
      } else {
        pulledTrips++;
        syncedTripIds.add(tripId);
        syncedFinalUpdatedAt[tripId] = currentRemote.trip.updatedAt;
        syncedTripBaselineUpdatedAt[tripId] = currentRemote.trip.updatedAt;
      }
      if (currentRemote.sha) {
        syncedTripBaselineSha[tripId] = currentRemote.sha;
      }
      if (remoteNeedsEncryptMigration) {
        await pushTripToRemote(tripId, currentRemote.trip, currentRemote);
      } else {
        await cleanupExtraPlaintextTripFiles(tripId, currentRemote.path);
      }
    }
  }

  // Prune stale tripPaths for trips that no longer exist (never prune unwritable remote mappings)
  for (const tripId of Object.keys(mergedTripPaths)) {
    if (
      !localTripMap.has(tripId) &&
      !unwritableTripIds.has(tripId) &&
      !unwritableRemotePaths.has(mergedTripPaths[tripId])
    ) {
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
  const remotePlaintextBlobFilesByKey = new Map<string, GitHubTripFile[]>();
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
    if (!parsed.encrypted) {
      const list = remotePlaintextBlobFilesByKey.get(parsed.key) ?? [];
      list.push(file);
      remotePlaintextBlobFilesByKey.set(parsed.key, list);
    }
    const existing = remoteBlobByKey.get(parsed.key);
    if (!existing || (config.encryptBeforePush && parsed.encrypted && !existing.encrypted)) {
      const inferredMeta: WorkspaceBlobMeta = {
        path: file.path,
        mimeType: parsed.encrypted
          ? existing?.mimeType || 'application/octet-stream'
          : mimeForPath(file.path),
        name: existing?.name,
        createdAt: existing?.createdAt || nowIso,
        size: file.size,
        encrypted: parsed.encrypted,
      };
      remoteBlobByKey.set(parsed.key, inferredMeta);
      nextManifestBlobs[parsed.key] = inferredMeta;
      if (existing) manifestDirty = true;
    }
  }

  const localBlobs = await getAllBlobs();
  const localBlobMap = new Map<string, StoredBlobRecord>(localBlobs.map((b) => [b.key, b]));

  let uploadedBlobs = 0;
  let downloadedBlobs = 0;

  const uploadBlobRecord = async (
    blobKey: string,
    localRec: StoredBlobRecord,
    commitPrefix: string
  ): Promise<WorkspaceBlobMeta> => {
    let activeRecord = localRec;
    if (
      activeRecord.blob.size > RECOMPRESS_THRESHOLD_BYTES &&
      activeRecord.mimeType.startsWith('image/')
    ) {
      const compressed = await compressVoucherImage(activeRecord.blob, activeRecord.name);
      if (compressed.compressedSize < activeRecord.blob.size) {
        // Compress upload payload only; keep original local blob intact so QR codes stay crisp
        activeRecord = {
          ...activeRecord,
          blob: compressed.blob,
          mimeType: compressed.mimeType,
          name: compressed.name,
        };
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
      const existingAtPath = remoteBlobFileByPath.get(blobPath);
      const parsedAtPath = existingAtPath ? parseBlobKeyFromFileName(existingAtPath.name) : null;
      const knownSha =
        existingAtPath && parsedAtPath?.key === blobKey ? existingAtPath.sha : undefined;
      const putRes = await putGitHubFileBase64(
        config,
        blobPath,
        encodeContentBase64(JSON.stringify(envelope)),
        buildCommitMessage(`${commitPrefix} ${blobKey}`),
        knownSha
      );
      remoteBlobFileByPath.set(blobPath, {
        name: blobPath.slice('blobs/'.length),
        path: blobPath,
        sha: putRes.sha,
        size: activeRecord.blob.size,
      });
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
      return meta;
    } else {
      const ext = extensionForMime(activeRecord.mimeType || 'application/octet-stream');
      const blobPath = `blobs/${sanitizePathSegment(blobKey)}.${ext}`;
      const existingAtPath = remoteBlobFileByPath.get(blobPath);
      const parsedAtPath = existingAtPath ? parseBlobKeyFromFileName(existingAtPath.name) : null;
      const knownSha =
        existingAtPath && parsedAtPath?.key === blobKey ? existingAtPath.sha : undefined;
      const putRes = await putGitHubFileBase64(
        config,
        blobPath,
        dataBase64,
        buildCommitMessage(`${commitPrefix} ${blobKey}`),
        knownSha
      );
      remoteBlobFileByPath.set(blobPath, {
        name: blobPath.slice('blobs/'.length),
        path: blobPath,
        sha: putRes.sha,
        size: activeRecord.blob.size,
      });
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
      return meta;
    }
  };

  // 4a. Upload local referenced blobs missing on remote
  for (const blobKey of referencedKeys) {
    const localRec = localBlobMap.get(blobKey);
    if (!localRec || remoteBlobByKey.has(blobKey)) {
      continue;
    }
    await uploadBlobRecord(
      blobKey,
      localRec,
      config.encryptBeforePush ? 'sync: upload encrypted voucher' : 'sync: upload voucher'
    );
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
      let decodedRaw: unknown;
      try {
        const text = decodeContentBase64(raw.base64);
        const decodedRes = await decodeJsonOrDecryptWithMeta(text, passphrase);
        decodedRaw = decodedRes.data;
      } catch (err) {
        if (err instanceof SyncPassphraseRequiredError) {
          throw err;
        }
        if (!manifestDecryptedWithPassphrase && err instanceof Error && err.message.includes('口令')) {
          throw err;
        }
        continue;
      }
      const decoded = decodedRaw as Partial<EncryptedBlobPayload>;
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

  // 4c. Enforce plaintext -> encrypted migration for referenced blobs AND delete unreferenced orphan blobs
  // Never prune remote orphan blobs if any remote trip file could not be read/parsed (it might reference them).
  const canSafelyPruneOrphanBlobs = unwritableRemotePaths.size === 0;

  if (config.encryptBeforePush) {
    const allBlobKeysToCheck = new Set<string>([
      ...referencedKeys,
      ...remotePlaintextBlobFilesByKey.keys(),
      ...Object.keys(nextManifestBlobs),
    ]);

    for (const blobKey of allBlobKeysToCheck) {
      const isReferenced = referencedKeys.has(blobKey);
      const remoteMeta = remoteBlobByKey.get(blobKey);
      const plaintextFiles = remotePlaintextBlobFilesByKey.get(blobKey) ?? [];
      const metaIsPlaintext = Boolean(
        remoteMeta && (!remoteMeta.encrypted || !remoteMeta.path.endsWith('.enc.json'))
      );

      if (!isReferenced) {
        if (!canSafelyPruneOrphanBlobs) continue;
        // Unreferenced orphan blob (plaintext or encrypted): delete from remote & manifest
        const deletedPaths = new Set<string>();
        if (remoteMeta) {
          const oldFile = remoteBlobFileByPath.get(remoteMeta.path);
          if (oldFile) {
            await deleteGitHubFile(
              config,
              remoteMeta.path,
              buildCommitMessage(
                metaIsPlaintext
                  ? `sync: remove orphan plaintext voucher ${blobKey}`
                  : `sync: remove orphan voucher ${blobKey}`
              ),
              oldFile.sha
            );
            remoteBlobFileByPath.delete(remoteMeta.path);
            deletedPaths.add(remoteMeta.path);
            if (metaIsPlaintext) migratedPlaintextCount++;
            manifestDirty = true;
          }
          delete nextManifestBlobs[blobKey];
          remoteBlobByKey.delete(blobKey);
          manifestDirty = true;
        }
        for (const extra of plaintextFiles) {
          if (deletedPaths.has(extra.path)) continue;
          if (!remoteBlobFileByPath.has(extra.path)) continue;
          await deleteGitHubFile(
            config,
            extra.path,
            buildCommitMessage(`sync: remove orphan plaintext voucher ${blobKey}`),
            extra.sha
          );
          remoteBlobFileByPath.delete(extra.path);
          deletedPaths.add(extra.path);
          migratedPlaintextCount++;
          manifestDirty = true;
        }
        continue;
      }

      if (!metaIsPlaintext && plaintextFiles.length === 0) {
        continue;
      }

      if (metaIsPlaintext && remoteMeta) {
        const localRec = localBlobMap.get(blobKey);
        if (!localRec) continue;

        const oldPath = remoteMeta.path;
        const oldFileSha = remoteBlobFileByPath.get(oldPath)?.sha;

        const newMeta = await uploadBlobRecord(
          blobKey,
          localRec,
          'sync: migrate encrypted voucher'
        );
        uploadedBlobs++;
        manifestDirty = true;

        if (oldPath !== newMeta.path) {
          await deleteGitHubFile(
            config,
            oldPath,
            buildCommitMessage(`sync: remove plaintext voucher ${blobKey}`),
            oldFileSha
          );
          remoteBlobFileByPath.delete(oldPath);
          migratedPlaintextCount++;
        } else {
          migratedPlaintextCount++;
        }

        // Remove any other leftover plaintext variants for the same blobKey
        for (const extra of plaintextFiles) {
          if (extra.path === oldPath || extra.path === newMeta.path) continue;
          await deleteGitHubFile(
            config,
            extra.path,
            buildCommitMessage(`sync: remove plaintext voucher ${blobKey}`),
            extra.sha
          );
          remoteBlobFileByPath.delete(extra.path);
          migratedPlaintextCount++;
        }
      } else if (plaintextFiles.length > 0 && remoteMeta?.encrypted && remoteMeta.path.endsWith('.enc.json')) {
        // Encrypted blob already exists; clean up leftover plaintext files for this key
        for (const extra of plaintextFiles) {
          if (extra.path === remoteMeta.path) continue;
          await deleteGitHubFile(
            config,
            extra.path,
            buildCommitMessage(`sync: remove plaintext voucher ${blobKey}`),
            extra.sha
          );
          remoteBlobFileByPath.delete(extra.path);
          migratedPlaintextCount++;
          manifestDirty = true;
        }
      }
    }
  } else if (canSafelyPruneOrphanBlobs) {
    // Plaintext sync mode: reclaim unreferenced orphan blobs from remote blobs/ & manifest
    const allBlobKeysToCheck = new Set<string>([
      ...remoteBlobByKey.keys(),
      ...Object.keys(nextManifestBlobs),
    ]);
    for (const blobKey of allBlobKeysToCheck) {
      if (referencedKeys.has(blobKey)) continue;
      const remoteMeta = remoteBlobByKey.get(blobKey);
      const deletedPaths = new Set<string>();
      if (remoteMeta) {
        const oldFile = remoteBlobFileByPath.get(remoteMeta.path);
        if (oldFile) {
          await deleteGitHubFile(
            config,
            remoteMeta.path,
            buildCommitMessage(`sync: remove orphan voucher ${blobKey}`),
            oldFile.sha
          );
          remoteBlobFileByPath.delete(remoteMeta.path);
          deletedPaths.add(remoteMeta.path);
        }
        delete nextManifestBlobs[blobKey];
        remoteBlobByKey.delete(blobKey);
        manifestDirty = true;
      }
      for (const extra of remotePlaintextBlobFilesByKey.get(blobKey) ?? []) {
        if (deletedPaths.has(extra.path) || !remoteBlobFileByPath.has(extra.path)) continue;
        await deleteGitHubFile(
          config,
          extra.path,
          buildCommitMessage(`sync: remove orphan voucher ${blobKey}`),
          extra.sha
        );
        remoteBlobFileByPath.delete(extra.path);
        deletedPaths.add(extra.path);
        manifestDirty = true;
      }
    }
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
  const leftoverPlainManifest =
    config.encryptBeforePush && Boolean(plainManifestRaw) ? plainManifestRaw : null;

  const shouldWriteManifest =
    !remoteManifest ||
    manifestDirty ||
    pushedTrips > 0 ||
    mergedTrips > 0 ||
    deletedRemoteTrips > 0 ||
    uploadedBlobs > 0 ||
    migratedPlaintextCount > 0 ||
    prefsDirection === 'pushed' ||
    remoteManifestPath !== targetManifestPath ||
    Boolean(leftoverPlainManifest);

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

    if (leftoverPlainManifest && targetManifestPath === ENCRYPTED_MANIFEST_PATH) {
      await deleteGitHubFile(
        config,
        PLAIN_MANIFEST_PATH,
        buildCommitMessage('sync: remove plaintext workspace manifest'),
        leftoverPlainManifest.sha
      );
      migratedPlaintextCount += 1;
    } else if (remoteManifestPath && remoteManifestPath !== targetManifestPath) {
      await deleteGitHubFile(
        config,
        remoteManifestPath,
        buildCommitMessage('sync: switch workspace manifest mode'),
        remoteManifestSha
      ).catch(() => {});
    }
  }

  const skippedUnwritableCount = unwritableReasons.length;
  const summary = formatSyncSummary({
    pushedTrips,
    pulledTrips,
    mergedTrips,
    deletedLocalTrips,
    deletedRemoteTrips,
    uploadedBlobs,
    downloadedBlobs,
    migratedPlaintextCount,
    skippedUnwritableCount,
    casRemergedTrips,
    prefsDirection,
  });

  // 6. Re-read latest local state & precisely clear only synced, un-mutated dirty sections
  await waitForPendingTripWrites();
  const latestLocalTrips = await getAllTrips();
  const latestUpdatedAt: Record<string, string> = {};
  for (const trip of latestLocalTrips) {
    if (!trip.isDemo) {
      latestUpdatedAt[trip.id] = trip.updatedAt;
    }
  }

  const latestLocalMeta = loadWorkspaceMeta();
  const nextDirtySections = computeNextDirtySectionsAfterSync({
    latestDirtySections: latestLocalMeta.dirtySections ?? {},
    startDirtySections,
    syncedTripIds,
    syncedFinalUpdatedAt,
    latestUpdatedAt,
  });

  // Preserve baselines for skipped/un-synced trips; update baselines for synced/CAS-remerged trips
  const nextSyncedTripUpdatedAt: Record<string, string> = {
    ...(latestLocalMeta.syncedTripUpdatedAt ?? {}),
  };
  for (const [tripId, ts] of Object.entries(syncedTripBaselineUpdatedAt)) {
    nextSyncedTripUpdatedAt[tripId] = ts;
  }
  for (const tripId of Object.keys(nextSyncedTripUpdatedAt)) {
    if (!latestUpdatedAt[tripId] && syncedTripIds.has(tripId)) {
      delete nextSyncedTripUpdatedAt[tripId];
    }
  }

  const nextSyncedTripShas: Record<string, string> = {
    ...(latestLocalMeta.syncedTripShas ?? {}),
  };
  for (const [tripId, sha] of Object.entries(syncedTripBaselineSha)) {
    nextSyncedTripShas[tripId] = sha;
  }
  for (const tripId of Object.keys(nextSyncedTripShas)) {
    if (!latestUpdatedAt[tripId] && syncedTripIds.has(tripId)) {
      delete nextSyncedTripShas[tripId];
    }
  }

  // Preserve ONLY local deletions recorded or updated during sync (never resurrect tombstones pruned this round)
  const finalDeletedTrips: Record<string, string> = { ...mergedDeletedTrips };
  for (const [tripId, delTs] of Object.entries(latestLocalMeta.deletedTrips)) {
    const startTs = startDeletedTrips[tripId];
    const addedOrUpdatedMidSync = !startTs || compareIso(delTs, startTs) > 0;
    if (!addedOrUpdatedMidSync) continue;
    if (!finalDeletedTrips[tripId] || compareIso(delTs, finalDeletedTrips[tripId]) > 0) {
      finalDeletedTrips[tripId] = delTs;
    }
  }

  const finalPrefsUpdatedAt =
    compareIso(latestLocalMeta.preferencesUpdatedAt, startPreferencesUpdatedAt) > 0 &&
    compareIso(latestLocalMeta.preferencesUpdatedAt, mergedPrefsUpdatedAt) > 0
      ? latestLocalMeta.preferencesUpdatedAt
      : mergedPrefsUpdatedAt;

  const hasEverSyncedPlaintext = Boolean(
    latestLocalMeta.hasEverSyncedPlaintext ||
      !config.encryptBeforePush ||
      migratedPlaintextCount > 0
  );

  saveWorkspaceMeta({
    preferencesUpdatedAt: finalPrefsUpdatedAt,
    lastSyncedPreferencesAt: mergedPrefsUpdatedAt,
    deletedTrips: finalDeletedTrips,
    tripPaths: mergedTripPaths,
    syncedTripUpdatedAt: nextSyncedTripUpdatedAt,
    syncedTripShas: nextSyncedTripShas,
    dirtySections: nextDirtySections,
    lastSyncedAt: syncedAt,
    lastSyncSummary: summary,
    lastMigratedPlaintextCount: migratedPlaintextCount > 0 ? migratedPlaintextCount : undefined,
    hasEverSyncedPlaintext,
  });

  return {
    pushedTrips,
    pulledTrips,
    mergedTrips,
    deletedLocalTrips,
    deletedRemoteTrips,
    uploadedBlobs,
    downloadedBlobs,
    migratedPlaintextCount,
    skippedUnwritableCount,
    casRemergedTrips,
    prefsDirection,
    syncedAt,
    summary,
  };
}
