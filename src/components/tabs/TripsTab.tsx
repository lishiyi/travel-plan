import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  FolderCheck,
  FolderOpen,
  Github,
  HardDrive,
  HelpCircle,
  KeyRound,
  Map,
  Moon,
  NotebookPen,
  Palette,
  RefreshCw,
  Share,
  Share2,
  Smartphone,
  Sun,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  ColorStyleMode,
  ConflictResolutionChoice,
  EncryptedTripEnvelope,
  GitHubSyncConfig,
  MapAppPreference,
  ThemeMode,
  ThemePaletteId,
  Trip,
  TripConflictItem,
  WorkspaceBackupBundle,
  WorkspaceSyncLocalMeta,
} from '../../types/trip';
import { THEME_PALETTES, deriveThemeTokens, deriveTripPreviewGradient } from '../../lib/color';
import { decryptPayload, encryptPayload, encryptTrip, isEncryptedEnvelope } from '../../lib/crypto';
import { validateTripObject } from '../../lib/db';
import {
  listGitHubTripFiles,
  loadGitHubSyncConfig,
  pullFromGitHub,
  pushToGitHub,
  saveGitHubSyncConfig,
  testGitHubConnection,
  type GitHubTripFile,
} from '../../lib/githubSync';
import {
  exportJsonFile,
  getCurrentBuildId,
  isIosStandalone,
  loadWorkspaceMeta,
} from '../../lib/ios';
import {
  buildWorkspaceBackupBundle,
  isWorkspaceBackupBundle,
  restoreWorkspaceBackupBundle,
} from '../../lib/workspaceBackup';
import {
  SyncConflictError,
  SyncPassphraseRequiredError,
  syncWorkspaceWithGitHub,
} from '../../lib/workspaceSync';
import { useCopyFeedback } from '../../lib/useCopyFeedback';
import { BottomSheet } from '../ui/BottomSheet';
import { ConflictResolutionSheet } from '../trips/ConflictResolutionSheet';
import { DataBackupSheet } from '../trips/DataBackupSheet';
import { ShareSanitizedSheet } from '../trips/ShareSanitizedSheet';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getLocalDateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatSyncTimestamp(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatBackupExportTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const d = new Date(ts);
  const y = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${mm}-${dd} ${hh}:${mi}`;
}

export const TripsTab: React.FC = () => {
  const {
    trips,
    activeTrip,
    selectTrip,
    importTripData,
    deleteTripById,
    toggleArchiveTrip,
    resetDemoTrip,
    reloadFromStorage,
    updateTripById,
    preferences,
    resolvedDark,
    updatePreferences,
    showToast,
    pendingUpdate,
    applyPendingUpdate,
    checkingUpdate,
    checkForUpdatesNow,
    unsyncedCount,
    refreshUnsyncedCount,
    isSyncing,
  } = useApp();
  const { isCopied, copyWithFeedback } = useCopyFeedback();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Import / Paste / Decrypt modals
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const [pendingEnvelope, setPendingEnvelope] = useState<EncryptedTripEnvelope | null>(null);
  const [decryptPassphrase, setDecryptPassphrase] = useState('');
  const [decryptError, setDecryptError] = useState('');
  const [decryptBusy, setDecryptBusy] = useState(false);

  const [pendingImportTrip, setPendingImportTrip] = useState<Trip | null>(null);
  const [pendingBackupBundle, setPendingBackupBundle] = useState<WorkspaceBackupBundle | null>(null);
  const [backupRestoreBusy, setBackupRestoreBusy] = useState(false);
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState<Trip | null>(null);

  // Encrypted export sheet (shared by single-trip & full workspace backup)
  const [encryptExportTarget, setEncryptExportTarget] = useState<'trip' | 'workspace' | null>(null);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportHint, setExportHint] = useState('');
  const [exportBusy, setExportBusy] = useState(false);
  const [workspaceExportBusy, setWorkspaceExportBusy] = useState(false);
  const [dataBackupOpen, setDataBackupOpen] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [tokenHelpOpen, setTokenHelpOpen] = useState(false);

  // GitHub Private Repo Sync (Full Workspace + Legacy Single-Trip)
  const [syncConfig, setSyncConfig] = useState<GitHubSyncConfig>(() => loadGitHubSyncConfig());
  const [workspaceMeta, setWorkspaceMeta] = useState<WorkspaceSyncLocalMeta>(() => loadWorkspaceMeta());
  const [pendingConflicts, setPendingConflicts] = useState<TripConflictItem[]>([]);
  const [conflictPassphrase, setConflictPassphrase] = useState<string | undefined>(undefined);
  const [showToken, setShowToken] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [advancedSyncOpen, setAdvancedSyncOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [syncBusy, setSyncBusy] = useState<'workspace' | 'test' | 'push' | 'pull' | 'list' | null>(null);
  const [workspaceProgress, setWorkspaceProgress] = useState<string>('');
  const [syncStatusMsg, setSyncStatusMsg] = useState<string>('');
  const [workspacePassOpen, setWorkspacePassOpen] = useState(false);
  const [workspacePassphrase, setWorkspacePassphrase] = useState('');
  const [workspacePassHint, setWorkspacePassHint] = useState('');
  const [workspacePassError, setWorkspacePassError] = useState('');
  const [pushPassOpen, setPushPassOpen] = useState(false);
  const [pushPassphrase, setPushPassphrase] = useState('');
  const [remoteFiles, setRemoteFiles] = useState<GitHubTripFile[]>([]);
  const [remoteFilesLoaded, setRemoteFilesLoaded] = useState(false);
  const [pullingPath, setPullingPath] = useState<string | null>(null);

  const standaloneMode = useMemo(() => isIosStandalone(), []);
  const isVibrant = preferences.colorStyle === 'vibrant';
  const tripSwatch = useMemo(
    () => deriveTripPreviewGradient(activeTrip?.accentColor),
    [activeTrip?.accentColor]
  );

  const activeTrips = trips.filter((t) => t.status !== 'archived');
  const archivedTrips = trips.filter((t) => t.status === 'archived');

  if (!activeTrip) return null;

  // Unified JSON parser for file upload, paste, or GitHub Pull
  const processIncomingJsonText = (rawText: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      showToast('备份文件格式无法识别，请检查文件内容', 'error');
      return;
    }

    if (isEncryptedEnvelope(parsed)) {
      setPendingEnvelope(parsed);
      setDecryptPassphrase('');
      setDecryptError('');
      return;
    }

    if (isWorkspaceBackupBundle(parsed)) {
      setPendingBackupBundle(parsed);
      return;
    }

    const validation = validateTripObject(parsed);
    if (!validation.valid) {
      showToast(validation.error, 'error');
      return;
    }

    const exists = trips.some((t) => t.id === validation.trip.id);
    if (exists) {
      setPendingImportTrip(validation.trip);
    } else {
      void importTripData(validation.trip, 'overwrite').then(() => {
        showToast(`已导入行程「${validation.trip.title}」`, 'success');
      });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      processIncomingJsonText(text);
    } catch {
      showToast('读取文件失败', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handlePasteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    setPasteOpen(false);
    processIncomingJsonText(pasteText.trim());
    setPasteText('');
  };

  const handleDecryptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnvelope) return;
    setDecryptBusy(true);
    setDecryptError('');
    try {
      const decrypted = await decryptPayload(pendingEnvelope, decryptPassphrase);
      if (isWorkspaceBackupBundle(decrypted)) {
        setPendingEnvelope(null);
        setDecryptPassphrase('');
        setPendingBackupBundle(decrypted);
        return;
      }

      const validation = validateTripObject(decrypted);
      if (!validation.valid) {
        setDecryptError(validation.error);
        return;
      }
      setPendingEnvelope(null);
      setDecryptPassphrase('');

      const exists = trips.some((t) => t.id === validation.trip.id);
      if (exists) {
        setPendingImportTrip(validation.trip);
      } else {
        await importTripData(validation.trip, 'overwrite');
        showToast(`解密并导入成功：「${validation.trip.title}」`, 'success');
      }
    } catch (err) {
      setDecryptError(err instanceof Error ? err.message : '解密失败');
    } finally {
      setDecryptBusy(false);
    }
  };

  const handleResolveConflictImport = async (mode: 'overwrite' | 'create-new') => {
    if (!pendingImportTrip) return;
    const saved = await importTripData(pendingImportTrip, mode);
    setPendingImportTrip(null);
    showToast(
      mode === 'overwrite' ? `已覆盖更新「${saved.title}」` : `已另存新副本「${saved.title}」`,
      'success'
    );
  };

  const handleRestoreWorkspaceBackup = async (mode: 'merge' | 'replace') => {
    if (!pendingBackupBundle) return;
    setBackupRestoreBusy(true);
    try {
      const result = await restoreWorkspaceBackupBundle(pendingBackupBundle, mode);
      await reloadFromStorage();
      setWorkspaceMeta(loadWorkspaceMeta());
      setPendingBackupBundle(null);
      showToast(
        mode === 'replace'
          ? `已覆盖还原：${result.restoredTrips} 个行程、${result.restoredBlobs} 张离线凭证图`
          : `已合并恢复：${result.restoredTrips} 个行程、${result.restoredBlobs} 张离线凭证图`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '整库恢复失败', 'error');
    } finally {
      setBackupRestoreBusy(false);
    }
  };

  const handleExportPlain = async () => {
    const filename = `${activeTrip.id}.trip.json`;
    const jsonText = JSON.stringify(activeTrip, null, 2);
    const res = await exportJsonFile(filename, jsonText, activeTrip.title);
    showToast(res === 'shared' ? '已调起系统分享菜单' : `已下载 ${filename}`, 'success');
  };

  const handleExportWorkspacePlain = async () => {
    setWorkspaceExportBusy(true);
    try {
      const bundle = await buildWorkspaceBackupBundle();
      const filename = `travel-plan-backup-${getLocalDateStamp()}.travel-backup.json`;
      const jsonText = JSON.stringify(bundle, null, 2);
      const res = await exportJsonFile(filename, jsonText, 'Travel Plan 整库全量备份');
      showToast(
        res === 'shared'
          ? '已调起系统分享，可直接存到 Google Drive / iCloud Drive'
          : `已下载整库备份 ${filename}`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '整库备份导出失败', 'error');
    } finally {
      setWorkspaceExportBusy(false);
    }
  };

  const handleExportEncrypted = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!encryptExportTarget) return;
    if (exportPassphrase.length < 4) {
      showToast('加密口令至少 4 位字符', 'error');
      return;
    }
    setExportBusy(true);
    try {
      if (encryptExportTarget === 'workspace') {
        const bundle = await buildWorkspaceBackupBundle();
        const envelope = await encryptPayload(bundle, exportPassphrase, exportHint);
        const filename = `travel-plan-backup-${getLocalDateStamp()}.travel-backup.enc.json`;
        const jsonText = JSON.stringify(envelope, null, 2);
        const res = await exportJsonFile(filename, jsonText, 'Travel Plan 加密整库备份');
        setEncryptExportTarget(null);
        setExportPassphrase('');
        setExportHint('');
        showToast(
          res === 'shared'
            ? '加密整库备份已调起分享，可存至云盘'
            : `已导出加密整库备份 ${filename}`,
          'success'
        );
      } else {
        const envelope = await encryptTrip(activeTrip, exportPassphrase, exportHint);
        const filename = `${activeTrip.id}.enc.json`;
        const jsonText = JSON.stringify(envelope, null, 2);
        const res = await exportJsonFile(filename, jsonText, `${activeTrip.title}（加密）`);
        setEncryptExportTarget(null);
        setExportPassphrase('');
        setExportHint('');
        showToast(res === 'shared' ? '加密包已调起分享' : `已导出加密包 ${filename}`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加密导出失败', 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const executeWorkspaceSync = async (
    passphrase?: string,
    resolutions?: Record<string, ConflictResolutionChoice>,
    expectedConflictShas?: Record<string, string>
  ) => {
    if (!syncConfig.owner.trim() || !syncConfig.repo.trim() || !syncConfig.token.trim()) {
      setSyncOpen(true);
      showToast('请先填写用户名、私有仓库名与访问令牌', 'error');
      return;
    }

    setSyncBusy('workspace');
    setWorkspaceProgress('正在扫描远端目录…');
    setSyncStatusMsg('');
    setWorkspacePassError('');

    try {
      const result = await syncWorkspaceWithGitHub(syncConfig, {
        passphrase,
        resolutions,
        expectedConflictShas,
        onProgress: (stage) => setWorkspaceProgress(stage),
      });
      await reloadFromStorage();
      setWorkspaceMeta(loadWorkspaceMeta());
      refreshUnsyncedCount();
      setPendingConflicts([]);
      setConflictPassphrase(undefined);
      setWorkspacePassOpen(false);
      setWorkspacePassphrase('');
      setWorkspacePassHint('');
      setWorkspacePassError('');
      const hasNotableNotice =
        (result.migratedPlaintextCount ?? 0) > 0 ||
        (result.skippedUnwritableCount ?? 0) > 0 ||
        (result.casRemergedTrips ?? 0) > 0;
      showToast(`整库同步完成：${result.summary}`, 'success', {
        durationMs: hasNotableNotice ? 5000 : 2800,
      });
    } catch (err) {
      if (err instanceof SyncPassphraseRequiredError) {
        setWorkspacePassHint(err.hint ?? '');
        setWorkspacePassError('');
        setWorkspacePassphrase('');
        setWorkspacePassOpen(true);
        return;
      }
      if (err instanceof SyncConflictError) {
        setWorkspacePassOpen(false);
        setConflictPassphrase(passphrase);
        setPendingConflicts(err.conflicts);
        if (resolutions && Object.keys(resolutions).length > 0) {
          showToast('远端在确认期间有新提交，已刷新最新冲突对比', 'default', { durationMs: 3600 });
        }
        return;
      }
      // Partial mutations or tombstones may have already committed to IndexedDB before throwing;
      // always re-hydrate in-memory state so UI cannot split-brain or resurrect deleted trips.
      await reloadFromStorage().catch(() => {});
      setWorkspaceMeta(loadWorkspaceMeta());
      refreshUnsyncedCount();
      const msg = err instanceof Error ? err.message : '整库同步失败';
      if (workspacePassOpen && msg.includes('口令')) {
        setWorkspacePassError(msg);
      } else {
        setSyncStatusMsg(msg);
        showToast(msg, 'error');
      }
    } finally {
      setSyncBusy(null);
      setWorkspaceProgress('');
    }
  };

  // --- GitHub Sync handlers ---
  const updateSyncField = <K extends keyof GitHubSyncConfig>(key: K, val: GitHubSyncConfig[K]) => {
    const next = { ...syncConfig, [key]: val };
    setSyncConfig(next);
    saveGitHubSyncConfig(next);
    refreshUnsyncedCount();
  };

  const handleTestSync = async () => {
    setSyncBusy('test');
    setSyncStatusMsg('');
    try {
      const res = await testGitHubConnection(syncConfig);
      const msg = `连接成功：${res.repoName}（${res.isPrivate ? '私有仓库 ✓' : '⚠️ 公开仓库，请务必开启加密'}）`;
      setSyncStatusMsg(msg);
      showToast('GitHub 连接正常', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连接失败';
      setSyncStatusMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSyncBusy(null);
    }
  };

  const singleFileShaMapRef = useRef<Record<string, string>>({});

  const executeGitHubPush = async (passphrase?: string) => {
    setSyncBusy('push');
    setSyncStatusMsg('');
    try {
      let payloadText: string;
      if (syncConfig.encryptBeforePush) {
        if (!passphrase || passphrase.length < 4) {
          throw new Error('加密口令至少需要 4 个字符');
        }
        const env = await encryptTrip(activeTrip, passphrase);
        payloadText = JSON.stringify(env, null, 2);
      } else {
        payloadText = JSON.stringify(activeTrip, null, 2);
      }
      const normalizedPath = syncConfig.filePath.trim();
      const expectedSha = singleFileShaMapRef.current[normalizedPath];
      const res = await pushToGitHub(
        syncConfig,
        payloadText,
        `sync: export single trip ${activeTrip.id} (${new Date().toISOString().slice(0, 16)}) [skip ci]`,
        expectedSha
      );
      if (res.sha && normalizedPath) {
        singleFileShaMapRef.current[normalizedPath] = res.sha;
      }
      setSyncStatusMsg(`单文件推送成功（SHA: ${res.sha.slice(0, 7)}，不影响整库同步基线）`);
      showToast('已推送单文件快照至私有仓库', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '推送失败';
      setSyncStatusMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSyncBusy(null);
      setPushPassOpen(false);
      setPushPassphrase('');
    }
  };

  const handlePushClick = () => {
    if (syncConfig.encryptBeforePush) {
      setPushPassphrase('');
      setPushPassOpen(true);
    } else {
      void executeGitHubPush();
    }
  };

  const handlePullClick = async (overridePath?: string) => {
    setSyncBusy('pull');
    if (overridePath) setPullingPath(overridePath);
    setSyncStatusMsg('');
    try {
      const targetLabel = (overridePath ?? syncConfig.filePath).trim();
      const { text, sha } = await pullFromGitHub(syncConfig, overridePath);
      if (sha && targetLabel) {
        singleFileShaMapRef.current[targetLabel] = sha;
      }
      setSyncStatusMsg(`已拉取 ${targetLabel}，正在校验/导入…`);
      processIncomingJsonText(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '拉取失败';
      setSyncStatusMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSyncBusy(null);
      setPullingPath(null);
    }
  };

  const handleListRemoteFiles = async () => {
    setSyncBusy('list');
    setSyncStatusMsg('');
    try {
      const files = await listGitHubTripFiles(syncConfig);
      setRemoteFiles(files);
      setRemoteFilesLoaded(true);
      setSyncStatusMsg(
        files.length > 0
          ? `已在私有库中找到 ${files.length} 个行程备份文件`
          : '私有库 trips/ 目录中暂无行程备份文件'
      );
      showToast(`已加载 ${files.length} 个远端行程文件`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '获取行程列表失败';
      setSyncStatusMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSyncBusy(null);
    }
  };

  const handleCopyAllJournal = async () => {
    if (activeTrip.journal.length === 0) return;
    const lines = [
      `# ${activeTrip.title} · 随手记汇总`,
      '',
      ...activeTrip.journal.flatMap((j) => [
        `## ${j.date}${j.dayNumber ? ` (Day ${j.dayNumber})` : ''} ${j.title ?? ''}`.trim(),
        j.content,
        '',
      ]),
    ];
    await copyWithFeedback('journal-all', lines.join('\n'), '全部随手记');
  };

  const handleDeleteJournal = (id: string) => {
    const targetTripId = activeTrip.id;
    const removedIdx = activeTrip.journal.findIndex((j) => j.id === id);
    if (removedIdx < 0) return;
    const removed = activeTrip.journal[removedIdx];
    updateTripById(targetTripId, (prev) => ({
      ...prev,
      journal: prev.journal.filter((j) => j.id !== id),
    }));
    showToast('已删除随手记', 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => {
            if (prev.journal.some((j) => j.id === removed.id)) return prev;
            const next = [...prev.journal];
            const insertAt = Math.min(removedIdx, next.length);
            next.splice(insertAt, 0, removed);
            return { ...prev, journal: next };
          });
        },
      },
    });
  };

  const renderTripCard = (trip: Trip) => {
    const isCurrent = trip.id === activeTrip.id;
    const tripTokens = deriveThemeTokens(trip.accentColor, 'trip', resolvedDark);
    return (
      <article
        key={trip.id}
        className={`surface-card rounded-2xl overflow-hidden transition-all ${
          isCurrent
            ? isVibrant
              ? 'ring-1.5 ring-[var(--accent-btn)] shadow-[0_6px_20px_-10px_var(--accent)]'
              : 'ring-1.5 ring-[var(--accent-btn)]'
            : ''
        }`}
      >
        {isVibrant && (
          <div
            aria-hidden="true"
            className="vibrant-only h-1.5 w-full"
            style={{
              background: `linear-gradient(90deg, ${tripTokens.heroFrom} 0%, ${tripTokens.heroTo} 100%)`,
            }}
          />
        )}
        <div
          className="p-4 space-y-3"
          style={
            isVibrant && isCurrent
              ? {
                  backgroundImage: `linear-gradient(135deg, ${tripTokens.accentTint} 0%, transparent 72%)`,
                }
              : undefined
          }
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                {isCurrent && (
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/30">
                    当前行程
                  </span>
                )}
                {trip.isDemo && (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1] text-[#5B6472] dark:text-[#D1D5DB]">
                    内置示例
                  </span>
                )}
                {trip.status === 'archived' && (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-stone-500/15 text-stone-600 dark:text-stone-300">
                    已归档
                  </span>
                )}
              </div>
              <h3 className="text-[15px] font-bold text-[#14181F] dark:text-[#F3F4F6] mt-1 leading-snug line-clamp-2">
                {trip.title}
              </h3>
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums mt-0.5 leading-snug">
                {trip.destination} · {trip.startDate} ~ {trip.endDate}（{trip.days.length} 天）
              </p>
            </div>
            {!isCurrent && (
              <button
                type="button"
                onClick={() => {
                  selectTrip(trip.id);
                  showToast(`已切换至「${trip.title}」`, 'success');
                }}
                className="shrink-0 min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold"
              >
                切换
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() =>
                void toggleArchiveTrip(trip.id).then(() =>
                  showToast(trip.status === 'archived' ? '已取消归档' : '已归档行程')
                )
              }
              className="min-h-[44px] px-3.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] flex items-center gap-1.5"
            >
              <Archive className="w-3.5 h-3.5" />
              {trip.status === 'archived' ? '恢复进行中' : '归档'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteTrip(trip)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-xs font-semibold flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              删除
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="w-full">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-30 top-header-bar border-b border-black/[0.06] dark:border-white/[0.07] safe-top">
        <div className="px-4 pb-3">
          <h1 className="text-[20px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6] leading-snug">
            行程库与设置
          </h1>
          <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-snug mt-0.5">
            数据只存在本机 · 支持密码加密备份与云端多设备同步
          </p>
        </div>
      </header>

      <div className="px-4 pt-4 space-y-5">
        {/* 1. Multi-Trip Library (with Sanitized Share) */}
        <section aria-label="我的行程" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5">
              <FolderCheck className="w-4 h-4 text-[var(--accent-text)]" />
              我的行程（{activeTrips.length}）
            </h2>
            <button
              type="button"
              onClick={() =>
                void resetDemoTrip().then(() => showToast('已重置京都秋日示例行程', 'success'))
              }
              className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#5B6472] dark:text-[#D1D5DB] flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              重置示例
            </button>
          </div>

          <div className="space-y-2.5">{activeTrips.map(renderTripCard)}</div>

          <button
            id="btn-share-sanitized"
            type="button"
            onClick={() => setShareSheetOpen(true)}
            className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl surface-card flex items-center justify-between gap-2 text-left transition-transform active:scale-[0.99]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                <Share2 className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-bold text-[#14181F] dark:text-[#F3F4F6]">
                  脱敏分享当前行程给好友
                </p>
                <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                  自动隐藏确认码、账单与本地凭证图
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#5B6472] shrink-0" />
          </button>

          {archivedTrips.length > 0 && (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setArchivedOpen((v) => !v)}
                aria-expanded={archivedOpen}
                className="w-full min-h-[44px] -my-1.5 px-1 flex items-center justify-between text-xs font-bold text-[#5B6472] dark:text-[#9CA3AF]"
              >
                <span className="flex items-center gap-1.5">
                  <Archive className="w-3.5 h-3.5" />
                  已归档行程（{archivedTrips.length}）
                </span>
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform ${
                    archivedOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {archivedOpen && (
                <div className="space-y-2.5">{archivedTrips.map(renderTripCard)}</div>
              )}
            </div>
          )}
        </section>

        {/* 2. Cloud Multi-Device Sync (Primary Page CTA) */}
        <section aria-label="云端多设备同步" className="surface-card rounded-2xl overflow-hidden">
          <div className="px-4 pt-3.5 pb-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Github className="w-5 h-5 text-[#14181F] dark:text-[#F3F4F6] shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                    云端多设备同步
                  </h2>
                  <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                    {syncConfig.owner && syncConfig.repo
                      ? `${syncConfig.owner}/${syncConfig.repo} (${syncConfig.branch || 'main'})`
                      : '跨设备双向同步，访问令牌仅存本机'}
                  </p>
                </div>
              </div>
              <button
                id="btn-toggle-github-config"
                type="button"
                onClick={() => setSyncOpen((v) => !v)}
                aria-expanded={syncOpen}
                className="shrink-0 min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-semibold text-[var(--accent-text)] flex items-center gap-1"
              >
                <span>{syncOpen ? '收起' : '配置'}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${syncOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </div>

            {/* Unsynced status pill */}
            {Boolean(syncConfig.owner.trim() && syncConfig.repo.trim() && syncConfig.token.trim()) &&
              (unsyncedCount > 0 ? (
                <div
                  id="sync-pending-pill"
                  role="status"
                  className="px-3 py-2 rounded-xl bg-amber-500/12 border border-amber-500/25 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-2"
                >
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                  />
                  <span className="tabular-nums">
                    本机有 {unsyncedCount} 项修改尚未同步到云端
                  </span>
                </div>
              ) : workspaceMeta.lastSyncedAt ? (
                <div
                  id="sync-clean-pill"
                  role="status"
                  className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>已全部同步</span>
                </div>
              ) : null)}

            {/* Primary Full-Workspace Sync CTA (Single solid --accent-btn on TripsTab) */}
            <div className="space-y-2">
              <button
                id="btn-workspace-sync"
                type="button"
                disabled={syncBusy !== null || isSyncing}
                onClick={() => void executeWorkspaceSync()}
                className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-60 ${
                  isVibrant ? 'shadow-[0_6px_18px_-8px_var(--accent)]' : ''
                }`}
              >
                <RefreshCw
                  className={`w-4 h-4 shrink-0 ${syncBusy === 'workspace' || isSyncing ? 'animate-spin' : ''}`}
                />
                <span>
                  {syncBusy === 'workspace' || isSyncing ? '正在同步云端数据…' : '一键同步全部行程'}
                </span>
              </button>
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] text-center leading-relaxed">
                同步全部行程、离线凭证图片与主题偏好
              </p>

              {workspaceProgress && (
                <div
                  role="status"
                  className="px-3 py-2 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-medium flex items-center gap-2"
                >
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate">{workspaceProgress}</span>
                </div>
              )}

              {!workspaceProgress && (workspaceMeta.lastSyncedAt || workspaceMeta.lastSyncSummary) && (
                <div className="px-3 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07] space-y-0.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      上次同步
                    </span>
                    {workspaceMeta.lastSyncedAt && (
                      <span className="text-[#5B6472] dark:text-[#9CA3AF] tabular-nums shrink-0">
                        {formatSyncTimestamp(workspaceMeta.lastSyncedAt)}
                      </span>
                    )}
                  </div>
                  {workspaceMeta.lastSyncSummary && (
                    <p className="text-xs text-[#5B6472] dark:text-[#D1D5DB] leading-relaxed">
                      {workspaceMeta.lastSyncSummary}
                    </p>
                  )}
                </div>
              )}

              {/* Git History Plaintext Residue Warning */}
              {((workspaceMeta.lastMigratedPlaintextCount ?? 0) > 0 ||
                (syncConfig.encryptBeforePush &&
                  Boolean(workspaceMeta.lastSyncedAt || workspaceMeta.hasEverSyncedPlaintext))) && (
                <div
                  id="git-history-plaintext-warning"
                  role="note"
                  className="px-3 py-2.5 rounded-xl bg-amber-500/12 border border-amber-500/25 text-amber-900 dark:text-amber-200 space-y-1"
                >
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    {(workspaceMeta.lastMigratedPlaintextCount ?? 0) > 0
                      ? `已将 ${workspaceMeta.lastMigratedPlaintextCount} 个云端文件切换为加密存储`
                      : '加密同步提示：云端历史记录可能保留旧版明文'}
                  </p>
                  <p className="text-xs leading-relaxed opacity-90">
                    {(workspaceMeta.lastMigratedPlaintextCount ?? 0) > 0
                      ? '当前分支的明文文件已全部替换为密码加密版并删除了明文文件，但仓库历史提交记录中仍可能保留旧明文。如需彻底抹除，请新建私有仓库重新同步。'
                      : '同步时会自动将明文文件替换为密码加密版并删除明文文件；若此前曾明文同步过，仓库历史记录中仍可能保留旧明文，如需彻底抹除请重建私有仓库。'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {syncOpen && (
            <div className="px-4 pb-4 pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-3">
              <div className="space-y-1.5">
                <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-relaxed">
                  使用你的 GitHub 私有仓库同步数据，访问令牌仅保存在本机，不会随备份文件导出。
                </p>
                <button
                  type="button"
                  onClick={() => setTokenHelpOpen((v) => !v)}
                  aria-expanded={tokenHelpOpen}
                  className="min-h-[44px] -my-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)]"
                >
                  <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>如何获取令牌？</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${tokenHelpOpen ? 'rotate-180' : ''}`}
                  />
                </button>
                {tokenHelpOpen && (
                  <ul className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] text-xs text-[#5B6472] dark:text-[#D1D5DB] space-y-1 list-disc pl-6 leading-relaxed">
                    <li>先在 GitHub 创建一个私有仓库（Private Repository）用于存放个人行程。</li>
                    <li>在 GitHub 设置 → Developer settings 中新建令牌，仅勾选该私有仓库的 Contents 读写权限，复制后粘贴到下方即可。</li>
                  </ul>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                    GitHub 用户名
                  </label>
                  <input
                    type="text"
                    value={syncConfig.owner}
                    onChange={(e) => updateSyncField('owner', e.target.value)}
                    placeholder="your-username"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                    私有仓库名
                  </label>
                  <input
                    type="text"
                    value={syncConfig.repo}
                    onChange={(e) => updateSyncField('repo', e.target.value)}
                    placeholder="my-private-trips"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-[100px_1fr] gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                    分支
                  </label>
                  <input
                    type="text"
                    value={syncConfig.branch}
                    onChange={(e) => updateSyncField('branch', e.target.value)}
                    placeholder="main"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                    访问令牌（仅存本机）
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={syncConfig.token}
                      onChange={(e) => updateSyncField('token', e.target.value)}
                      placeholder="粘贴访问令牌…"
                      className="w-full min-h-[44px] pl-3 pr-11 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      aria-label={showToken ? '隐藏访问令牌' : '显示访问令牌'}
                      className="absolute right-0 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#5B6472]"
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="flex items-center gap-2 min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncConfig.encryptBeforePush}
                    onChange={(e) => updateSyncField('encryptBeforePush', e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-btn)] shrink-0"
                  />
                  <span className="text-[13px] font-medium text-[#14181F] dark:text-[#E5E7EB]">
                    同步前使用密码加密保护（私人私有库可关闭）
                  </span>
                </label>
                <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-relaxed pl-6">
                  关闭后直接以明文同步行程与压缩凭证图；若目标仓库为公开库，请务必保持勾选。
                </p>
              </div>

              {syncStatusMsg && (
                <p className="text-xs px-3 py-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] text-[#14181F] dark:text-[#E5E7EB]">
                  {syncStatusMsg}
                </p>
              )}

              <button
                id="btn-test-github-sync"
                type="button"
                disabled={syncBusy !== null}
                onClick={handleTestSync}
                className="w-full min-h-[44px] rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] disabled:opacity-50"
              >
                {syncBusy === 'test' ? '正在测试连接…' : '测试云端连接'}
              </button>

              {/* Advanced / Single-Trip Tools Accordion */}
              <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
                <button
                  id="btn-toggle-advanced-sync"
                  type="button"
                  onClick={() => setAdvancedSyncOpen((v) => !v)}
                  aria-expanded={advancedSyncOpen}
                  className="w-full min-h-[44px] px-1 flex items-center justify-between text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]"
                >
                  <span className="flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5" />
                    单行程同步与远端文件
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 transition-transform ${
                      advancedSyncOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {advancedSyncOpen && (
                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                        远端文件路径
                      </label>
                      <input
                        type="text"
                        value={syncConfig.filePath}
                        onChange={(e) => updateSyncField('filePath', e.target.value)}
                        placeholder="exports/current.enc.json"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] font-mono outline-none"
                      />
                      {syncConfig.filePath.trim().replace(/^\/+/, '').startsWith('trips/') && (
                        <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                          建议改存至 <span className="font-mono">exports/</span> 目录，避免与整库同步扫描的 <span className="font-mono">trips/</span> 目录冲突。
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={syncBusy !== null}
                        onClick={handlePushClick}
                        className="min-h-[44px] rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <CloudUpload className="w-3.5 h-3.5" />
                        {syncBusy === 'push' ? '上传中…' : '上传当前行程'}
                      </button>
                      <button
                        type="button"
                        disabled={syncBusy !== null}
                        onClick={() => void handlePullClick()}
                        className="min-h-[44px] rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        {syncBusy === 'pull' && !pullingPath ? '拉取中…' : '拉取指定文件'}
                      </button>
                    </div>

                    <button
                      id="btn-refresh-remote-trips"
                      type="button"
                      disabled={syncBusy !== null}
                      onClick={handleListRemoteFiles}
                      className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <FolderOpen className="w-4 h-4 text-[var(--accent-text)]" />
                      {syncBusy === 'list' ? '正在读取远端目录…' : '刷新远端行程列表'}
                    </button>

                    {remoteFilesLoaded && (
                      remoteFiles.length === 0 ? (
                        <p className="text-xs text-center text-[#5B6472] dark:text-[#9CA3AF] py-1">
                          私有库 trips/ 目录下暂无行程备份文件
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {remoteFiles.map((file) => {
                            const isEncrypted = file.name.endsWith('.enc.json');
                            const isPullingThis = syncBusy === 'pull' && pullingPath === file.path;
                            return (
                              <li
                                key={file.path}
                                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07]"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`shrink-0 text-xs font-semibold px-1.5 py-0.5 rounded-md ${
                                        isEncrypted
                                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      }`}
                                    >
                                      {isEncrypted ? '加密' : '明文'}
                                    </span>
                                    <p className="text-xs font-mono font-semibold text-[#14181F] dark:text-[#F3F4F6] truncate">
                                      {file.name}
                                    </p>
                                  </div>
                                  <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums mt-0.5 truncate">
                                    {file.path} · {formatFileSize(file.size)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={syncBusy !== null}
                                  onClick={() => void handlePullClick(file.path)}
                                  className="shrink-0 min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold flex items-center gap-1 disabled:opacity-50"
                                >
                                  <CloudDownload className="w-3.5 h-3.5" />
                                  {isPullingThis ? '拉取中…' : '拉取'}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 3. Data Backup & Import/Export Entry Row (Opens DataBackupSheet) */}
        <section aria-label="备份与导入导出">
          <button
            id="btn-open-data-backup"
            type="button"
            onClick={() => setDataBackupOpen(true)}
            className="w-full min-h-[60px] surface-card rounded-2xl p-4 flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                <HardDrive className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                  备份与导入导出
                </h2>
                <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] leading-snug mt-0.5">
                  数据只存在本机，可备份文件或用密码加密导出
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-[#5B6472] shrink-0" />
          </button>
        </section>

        {/* 4. Preferences (Theme, Color Style, Palette & Map App) */}
        <section aria-label="偏好设置" className="surface-card rounded-2xl p-4 space-y-4">
          <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">偏好设置</h2>

          {/* Theme Mode */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">外观主题</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: 'system' as ThemeMode, label: '跟随系统', icon: Smartphone },
                { key: 'light' as ThemeMode, label: '浅色', icon: Sun },
                { key: 'dark' as ThemeMode, label: '深色', icon: Moon },
              ].map(({ key, label, icon: Icon }) => {
                const selected = preferences.theme === key;
                return (
                  <button
                    key={key}
                    id={`theme-btn-${key}`}
                    type="button"
                    onClick={() => updatePreferences({ theme: key })}
                    className={`min-h-[44px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors ${
                      selected
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'border-black/10 dark:border-white/15 text-[#5B6472] dark:text-[#D1D5DB]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Color Style Mode */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">色彩风格</p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    key: 'vibrant' as ColorStyleMode,
                    label: '多彩（推荐）',
                    toastMsg: '已切换为多彩度假风',
                  },
                  {
                    key: 'minimal' as ColorStyleMode,
                    label: '素雅',
                    toastMsg: '已切换为素雅极简风',
                  },
                ] as const
              ).map(({ key, label, toastMsg }) => {
                const selected = preferences.colorStyle === key;
                return (
                  <button
                    key={key}
                    id={`color-style-btn-${key}`}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      updatePreferences({ colorStyle: key });
                      showToast(toastMsg, 'success');
                    }}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 border transition-all ${
                      selected
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'border-black/10 dark:border-white/15 text-[#5B6472] dark:text-[#D1D5DB]'
                    }`}
                  >
                    {key === 'vibrant' ? (
                      <Palette className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className={`w-3 h-3 rounded-full border shrink-0 ${
                          selected
                            ? 'border-current bg-current/25'
                            : 'border-[#5B6472]/50 dark:border-[#9CA3AF]/60 bg-black/[0.06] dark:bg-white/[0.1]'
                        }`}
                      />
                    )}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Travel Atmosphere Palette Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">主题氛围色盘</p>
              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                {preferences.paletteId === 'trip'
                  ? '跟随当前行程主色'
                  : THEME_PALETTES.find((p) => p.id === preferences.paletteId)?.description}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'trip' as ThemePaletteId,
                    name: '跟随行程',
                    from: tripSwatch.from,
                    to: tripSwatch.to,
                  },
                  ...THEME_PALETTES.map((p) => ({
                    id: p.id as ThemePaletteId,
                    name: p.name,
                    from: p.heroFrom,
                    to: p.heroTo,
                  })),
                ] as Array<{ id: ThemePaletteId; name: string; from: string; to: string }>
              ).map((item) => {
                const selected = preferences.paletteId === item.id;
                return (
                  <button
                    key={item.id}
                    id={`palette-btn-${item.id}`}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      updatePreferences({ paletteId: item.id });
                      showToast(
                        item.id === 'trip' ? '已切换为跟随行程主色' : `已切换氛围色盘：${item.name}`,
                        'success'
                      );
                    }}
                    className={`relative min-h-[58px] px-2 py-2 rounded-xl border flex flex-col items-center justify-center gap-1.5 text-center transition-all active:scale-[0.98] ${
                      selected
                        ? 'border-[var(--accent-btn)] bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs'
                        : 'border-black/10 dark:border-white/12 bg-black/[0.015] dark:bg-white/[0.03] text-[#14181F] dark:text-[#E5E7EB]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-6 h-6 rounded-full shadow-xs ring-2 ring-white/80 dark:ring-black/30 flex items-center justify-center"
                      style={{
                        background: `linear-gradient(135deg, ${item.from} 0%, ${item.to} 100%)`,
                      }}
                    >
                      {selected && <Check className="w-3.5 h-3.5 text-white stroke-[3]" />}
                    </span>
                    <span className="text-xs font-semibold leading-tight truncate max-w-full">
                      {item.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Default Map App */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">默认导航地图</p>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'apple' as MapAppPreference, label: 'Apple 地图' },
                { key: 'google' as MapAppPreference, label: 'Google 地图' },
              ].map(({ key, label }) => {
                const selected = preferences.mapApp === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      updatePreferences({ mapApp: key });
                      showToast(`已切换默认地图为 ${label}`);
                    }}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors ${
                      selected
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'border-black/10 dark:border-white/15 text-[#5B6472] dark:text-[#D1D5DB]'
                    }`}
                  >
                    <Map className="w-3.5 h-3.5 shrink-0" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 5. Trip Journal Summary */}
        <section aria-label="行程随手记汇总" className="surface-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5">
              <NotebookPen className="w-4 h-4 text-[var(--accent-text)]" />
              随手记汇总（{activeTrip.journal.length}）
            </h2>
            {activeTrip.journal.length > 0 && (
              <button
                type="button"
                onClick={handleCopyAllJournal}
                className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 transition-colors ${
                  isCopied('journal-all')
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                }`}
              >
                {isCopied('journal-all') ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    复制汇总
                  </>
                )}
              </button>
            )}
          </div>

          {activeTrip.journal.length === 0 ? (
            <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">
              在「行程」页底部随时记录旅途心得，这里会自动汇总。
            </p>
          ) : (
            <div className="space-y-2.5">
              {activeTrip.journal.map((entry) => (
                <div
                  key={entry.id}
                  className="p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-semibold tabular-nums text-[var(--accent-text)] shrink-0">
                        {entry.date}
                        {entry.dayNumber ? ` · D${entry.dayNumber}` : ''}
                      </span>
                      {entry.title && (
                        <span className="text-[13px] font-bold text-[#14181F] dark:text-[#F3F4F6] truncate">
                          {entry.title}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteJournal(entry.id)}
                      aria-label={`删除随手记 ${entry.title || entry.date}`}
                      className="min-w-[44px] min-h-[44px] -mr-2 -my-1.5 rounded-xl flex items-center justify-center text-[var(--danger-text)]/80 active:bg-[var(--danger-soft)] shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-[13px] leading-relaxed text-[#5B6472] dark:text-[#D1D5DB] whitespace-pre-line">
                    {entry.content}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 6. iPhone Add to Home Screen & Auto-Sync Update */}
        <section aria-label="iPhone 主屏幕与版本更新" className="surface-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-[var(--accent-text)]" />
              添加到 iPhone 主屏幕
            </h2>
            {standaloneMode && (
              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <Check className="w-3 h-3" />
                独立模式
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                当前版本：<span className="font-mono">{getCurrentBuildId()}</span>
              </p>
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5">
                {pendingUpdate
                  ? `发现新版本 ${pendingUpdate.buildId}，已准备就绪`
                  : '联网后自动获取最新版本，飞行模式也能秒开'}
              </p>
            </div>
            <button
              id="btn-check-pwa-update"
              type="button"
              disabled={checkingUpdate}
              onClick={async () => {
                if (pendingUpdate) {
                  await applyPendingUpdate();
                  return;
                }
                const outcome = await checkForUpdatesNow();
                if (outcome === 'up-to-date') {
                  showToast('当前已是最新版本', 'success');
                } else if (outcome === 'offline') {
                  showToast('当前处于离线状态，联网后将自动同步');
                } else if (outcome === 'pending') {
                  showToast('新版本已就绪，点击顶部横幅或按钮即可刷新', 'success');
                }
              }}
              className="shrink-0 min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {pendingUpdate ? '立即更新' : checkingUpdate ? '检查中…' : '检查更新'}
            </button>
          </div>

          <ol className="text-[13px] text-[#5B6472] dark:text-[#D1D5DB] space-y-1.5 list-decimal pl-4 leading-relaxed">
            <li>
              在 iPhone 上用 <strong>Safari</strong> 打开本页面。
            </li>
            <li>
              点击底部工具栏的 <strong>共享图标</strong>{' '}
              <Share className="inline w-3.5 h-3.5 text-[var(--accent-text)] -mt-0.5" />。
            </li>
            <li>
              向下滑动选择 <strong>「添加到主屏幕」</strong>，名称保留 <strong>Travel Plan</strong> 并点击添加。
            </li>
            <li>
              从桌面图标启动后，所有页面与行程均可在飞行模式下秒开；有新版本时回到前台会自动更新，无需重新添加。
            </li>
          </ol>
        </section>
      </div>

      {/* Data Backup & Import/Export Secondary Sheet */}
      <DataBackupSheet
        open={dataBackupOpen}
        onClose={() => setDataBackupOpen(false)}
        activeTripTitle={activeTrip.title}
        workspaceExportBusy={workspaceExportBusy}
        onImportFile={() => {
          fileInputRef.current?.click();
          setDataBackupOpen(false);
        }}
        onOpenPaste={() => {
          setDataBackupOpen(false);
          setPasteOpen(true);
        }}
        onExportTripPlain={() => {
          void handleExportPlain();
        }}
        onExportTripEncrypted={() => {
          setDataBackupOpen(false);
          setExportPassphrase('');
          setExportHint('');
          setEncryptExportTarget('trip');
        }}
        onExportWorkspacePlain={() => {
          void handleExportWorkspacePlain();
        }}
        onExportWorkspaceEncrypted={() => {
          setDataBackupOpen(false);
          setExportPassphrase('');
          setExportHint('');
          setEncryptExportTarget('workspace');
        }}
      />

      {/* Paste Backup Text Import Sheet */}
      <BottomSheet
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="粘贴文本导入"
        subtitle="支持行程备份、整库备份或密码加密备份的文本内容"
      >
        <form onSubmit={handlePasteSubmit} className="space-y-3">
          <textarea
            id="paste-json-textarea"
            rows={8}
            required
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="粘贴完整的行程备份或加密备份文本内容"
            className="w-full p-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] font-mono outline-none focus:border-[var(--accent-btn)]"
          />
          <button
            id="paste-json-submit"
            type="submit"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
          >
            解析并导入
          </button>
        </form>
      </BottomSheet>

      {/* Decrypt Passphrase Sheet */}
      <BottomSheet
        open={Boolean(pendingEnvelope)}
        onClose={() => setPendingEnvelope(null)}
        title="输入密码解锁备份"
        subtitle={pendingEnvelope?.hint ? `密码提示：${pendingEnvelope.hint}` : '请输入导出时设置的加密密码'}
      >
        <form onSubmit={handleDecryptSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              解密密码
            </label>
            <input
              id="decrypt-passphrase-input"
              type="password"
              required
              autoFocus
              value={decryptPassphrase}
              onChange={(e) => setDecryptPassphrase(e.target.value)}
              placeholder="输入解密密码…"
              className="w-full min-h-[46px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none focus:border-[var(--accent-btn)]"
            />
          </div>
          {decryptError && (
            <p className="text-xs font-medium text-[var(--danger-text)]">{decryptError}</p>
          )}
          <button
            id="decrypt-submit-btn"
            type="submit"
            disabled={decryptBusy}
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <KeyRound className="w-4 h-4" />
            {decryptBusy ? '正在解锁…' : '解锁并继续'}
          </button>
        </form>
      </BottomSheet>

      {/* Encrypt Export Sheet (Single Trip or Full Workspace Backup) */}
      <BottomSheet
        open={Boolean(encryptExportTarget)}
        onClose={() => setEncryptExportTarget(null)}
        title={
          encryptExportTarget === 'workspace'
            ? '用密码加密导出整库备份'
            : '用密码加密导出行程'
        }
        subtitle={
          encryptExportTarget === 'workspace'
            ? '加密打包全部行程、离线凭证图片与偏好设置（.travel-backup.enc.json）'
            : '用密码加密保护当前行程，仅凭密码才可导入查看（.enc.json）'
        }
      >
        <form onSubmit={handleExportEncrypted} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              加密密码（至少 4 位）*
            </label>
            <input
              id="encrypt-passphrase-input"
              type="password"
              required
              minLength={4}
              value={exportPassphrase}
              onChange={(e) => setExportPassphrase(e.target.value)}
              placeholder="请输入加密密码"
              className="w-full min-h-[46px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none focus:border-[var(--accent-btn)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              密码提示（可选，明文保存在文件头）
            </label>
            <input
              type="text"
              value={exportHint}
              onChange={(e) => setExportHint(e.target.value)}
              placeholder="例如：我们的纪念日 + 城市名"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>
          <button
            id="encrypt-export-submit"
            type="submit"
            disabled={exportBusy}
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold disabled:opacity-60"
          >
            {exportBusy
              ? '正在加密打包…'
              : encryptExportTarget === 'workspace'
                ? '生成并导出加密整库备份'
                : '生成并导出加密备份'}
          </button>
        </form>
      </BottomSheet>

      {/* Workspace Sync Passphrase Sheet */}
      <BottomSheet
        open={workspacePassOpen}
        onClose={() => {
          setWorkspacePassOpen(false);
          setWorkspacePassError('');
        }}
        title="输入云端同步密码"
        subtitle={
          workspacePassHint
            ? `密码提示：${workspacePassHint}`
            : '检测到已开启加密同步或云端包含加密备份，请输入密码继续'
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeWorkspaceSync(workspacePassphrase);
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              同步加密密码（至少 4 位）*
            </label>
            <input
              id="workspace-sync-passphrase-input"
              type="password"
              required
              minLength={4}
              autoFocus
              value={workspacePassphrase}
              onChange={(e) => setWorkspacePassphrase(e.target.value)}
              placeholder="输入加密同步密码…"
              className="w-full min-h-[46px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none focus:border-[var(--accent-btn)]"
            />
          </div>
          {workspacePassError && (
            <p className="text-xs font-medium text-[var(--danger-text)]">
              {workspacePassError}
            </p>
          )}
          <button
            id="workspace-sync-passphrase-submit"
            type="submit"
            disabled={syncBusy === 'workspace'}
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <KeyRound className="w-4 h-4" />
            {syncBusy === 'workspace' ? '正在同步…' : '确认密码并继续同步'}
          </button>
        </form>
      </BottomSheet>

      {/* Workspace Backup Restore Confirmation Sheet */}
      <BottomSheet
        open={Boolean(pendingBackupBundle)}
        onClose={() => {
          if (!backupRestoreBusy) setPendingBackupBundle(null);
        }}
        title="检测到整库全量备份包"
        subtitle={
          pendingBackupBundle
            ? `${pendingBackupBundle.trips.length} 个行程 · ${pendingBackupBundle.blobs.length} 张离线凭证图`
            : ''
        }
      >
        {pendingBackupBundle && (
          <div className="space-y-3.5">
            <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07] space-y-1.5 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B6472] dark:text-[#9CA3AF]">包含行程</span>
                <span className="font-bold text-[#14181F] dark:text-[#F3F4F6] tabular-nums">
                  {pendingBackupBundle.trips.length} 个
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B6472] dark:text-[#9CA3AF]">离线凭证图</span>
                <span className="font-bold text-[#14181F] dark:text-[#F3F4F6] tabular-nums">
                  {pendingBackupBundle.blobs.length} 张
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#5B6472] dark:text-[#9CA3AF]">导出时间</span>
                <span className="font-mono text-[#14181F] dark:text-[#F3F4F6] tabular-nums">
                  {formatBackupExportTime(pendingBackupBundle.exportedAt)}
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                id="btn-restore-backup-merge"
                type="button"
                disabled={backupRestoreBusy}
                onClick={() => void handleRestoreWorkspaceBackup('merge')}
                className="w-full min-h-[52px] px-4 py-2.5 rounded-2xl bg-[var(--accent-btn)] text-white text-left space-y-0.5 disabled:opacity-60"
              >
                <p className="text-sm font-bold">
                  {backupRestoreBusy ? '正在恢复整库数据…' : '合并恢复（推荐）'}
                </p>
                <p className="text-xs text-white/85 leading-snug">
                  保留本机较新数据，合并备份中的行程、离线凭证图与主题偏好
                </p>
              </button>

              <button
                id="btn-restore-backup-replace"
                type="button"
                disabled={backupRestoreBusy}
                onClick={() => void handleRestoreWorkspaceBackup('replace')}
                className="w-full min-h-[52px] px-4 py-2.5 rounded-2xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-left space-y-0.5 disabled:opacity-60"
              >
                <p className="text-sm font-bold flex items-center gap-1.5">
                  <Trash2 className="w-4 h-4 shrink-0" />
                  清空并整库覆盖
                </p>
                <p className="text-xs opacity-90 leading-snug">
                  用备份包 1:1 完整还原（会清除本机现有行程与图片，不影响同步令牌）
                </p>
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* GitHub Push Passphrase Sheet */}
      <BottomSheet
        open={pushPassOpen}
        onClose={() => setPushPassOpen(false)}
        title="加密后上传到私有仓库"
        subtitle={`目标：${syncConfig.owner}/${syncConfig.repo}/${syncConfig.filePath}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeGitHubPush(pushPassphrase);
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              加密密码（至少 4 位）*
            </label>
            <input
              type="password"
              required
              minLength={4}
              value={pushPassphrase}
              onChange={(e) => setPushPassphrase(e.target.value)}
              placeholder="输入本次上传的加密密码"
              className="w-full min-h-[46px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={syncBusy === 'push'}
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
          >
            {syncBusy === 'push' ? '正在加密上传…' : '确认加密并上传'}
          </button>
        </form>
      </BottomSheet>

      {/* Conflict Resolution Sheet (Overwrite vs New Copy) */}
      <BottomSheet
        open={Boolean(pendingImportTrip)}
        onClose={() => setPendingImportTrip(null)}
        title="检测到同 ID 行程"
        subtitle={pendingImportTrip ? `行程：${pendingImportTrip.title}` : ''}
      >
        <div className="space-y-3">
          <p className="text-[13px] text-[#5B6472] dark:text-[#D1D5DB] leading-relaxed">
            本机已存在相同 ID 的行程，请选择直接覆盖更新原行程，还是保留原行程并另存为新副本：
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              id="import-conflict-overwrite"
              type="button"
              onClick={() => void handleResolveConflictImport('overwrite')}
              className="min-h-[46px] rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold"
            >
              覆盖更新原行程
            </button>
            <button
              id="import-conflict-new"
              type="button"
              onClick={() => void handleResolveConflictImport('create-new')}
              className="min-h-[46px] rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-xs font-semibold"
            >
              另存为新副本
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* One-Click Sanitized Share Sheet */}
      <ShareSanitizedSheet
        open={shareSheetOpen}
        onClose={() => setShareSheetOpen(false)}
        trip={activeTrip}
      />

      {/* Concurrent Sync Conflict Resolution Sheet */}
      <ConflictResolutionSheet
        open={pendingConflicts.length > 0}
        conflicts={pendingConflicts}
        busy={syncBusy === 'workspace'}
        onCancel={() => {
          setPendingConflicts([]);
          setConflictPassphrase(undefined);
        }}
        onConfirm={(resolutions) => {
          const expectedShas: Record<string, string> = {};
          for (const item of pendingConflicts) {
            if (item.remoteSha) {
              expectedShas[item.tripId] = item.remoteSha;
            }
          }
          void executeWorkspaceSync(conflictPassphrase, resolutions, expectedShas);
        }}
      />

      {/* Confirm Delete Trip Sheet */}
      <BottomSheet
        open={Boolean(confirmDeleteTrip)}
        onClose={() => setConfirmDeleteTrip(null)}
        title="确认删除行程？"
        subtitle={confirmDeleteTrip?.title}
      >
        <div className="space-y-3">
          <p className="text-[13px] text-[#5B6472] dark:text-[#D1D5DB] leading-relaxed">
            删除后将从本机离线存储中移除此行程数据（若这是最后一个行程，系统会自动恢复内置京都示例行程）。建议先导出备份。
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmDeleteTrip(null)}
              className="min-h-[46px] rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                if (!confirmDeleteTrip) return;
                const title = confirmDeleteTrip.title;
                void deleteTripById(confirmDeleteTrip.id).then(() => {
                  setConfirmDeleteTrip(null);
                  showToast(`已删除「${title}」`);
                });
              }}
              className="min-h-[46px] rounded-xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              确认删除
            </button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
};
