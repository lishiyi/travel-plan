import React from 'react';
import {
  Download,
  FileText,
  HardDrive,
  Lock,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { BottomSheet } from '../ui/BottomSheet';

export interface DataBackupSheetProps {
  open: boolean;
  onClose: () => void;
  activeTripTitle: string;
  workspaceExportBusy: boolean;
  onImportFile: () => void;
  onOpenPaste: () => void;
  onExportTripPlain: () => void;
  onExportTripEncrypted: () => void;
  onExportWorkspacePlain: () => void;
  onExportWorkspaceEncrypted: () => void;
}

export const DataBackupSheet: React.FC<DataBackupSheetProps> = ({
  open,
  onClose,
  activeTripTitle,
  workspaceExportBusy,
  onImportFile,
  onOpenPaste,
  onExportTripPlain,
  onExportTripEncrypted,
  onExportWorkspacePlain,
  onExportWorkspaceEncrypted,
}) => {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="备份与导入导出"
      subtitle="数据只存在本机，可备份文件或用密码加密导出"
    >
      <div className="space-y-4">
        {/* Import Section */}
        <section className="space-y-2.5">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">导入行程或备份</h3>
          </div>
          <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] leading-relaxed">
            支持导入单行程备份、加密备份或整库备份文件，导入时自动识别并引导解密。
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              id="btn-import-file"
              type="button"
              onClick={onImportFile}
              className="min-h-[48px] px-3 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
            >
              <Download className="w-4 h-4 shrink-0" />
              选择文件导入
            </button>
            <button
              id="btn-import-paste"
              type="button"
              onClick={onOpenPaste}
              className="min-h-[48px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
            >
              <FileText className="w-4 h-4 shrink-0" />
              粘贴文本导入
            </button>
          </div>
          <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-snug">
            支持格式：.trip.json / .enc.json / .travel-backup.json
          </p>
        </section>

        {/* Export Current Trip Section */}
        <section className="pt-3.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
          <div>
            <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
              导出当前行程备份
            </h3>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5 truncate">
              当前行程：{activeTripTitle}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              id="btn-export-plain"
              type="button"
              onClick={onExportTripPlain}
              className="min-h-[48px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
            >
              <Upload className="w-4 h-4 shrink-0" />
              导出行程备份
            </button>
            <button
              id="btn-export-encrypted"
              type="button"
              onClick={onExportTripEncrypted}
              className="min-h-[48px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
            >
              <Lock className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              用密码加密导出
            </button>
          </div>
        </section>

        {/* Full Workspace Backup Section */}
        <section className="pt-3.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
          <div className="flex items-start gap-2">
            <HardDrive className="w-4 h-4 text-[var(--accent-text)] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                整库全量备份（换机 / 存云盘）
              </h3>
              <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] leading-relaxed mt-0.5">
                打包本机全部行程、离线凭证图片与偏好设置，可通过系统分享存到 iCloud Drive / Google Drive / 文件 App（不含同步访问令牌）。
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              id="btn-export-workspace-plain"
              type="button"
              disabled={workspaceExportBusy}
              onClick={onExportWorkspacePlain}
              className="min-h-[48px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 active:scale-[0.98] transition-transform"
            >
              <Upload className="w-4 h-4 shrink-0" />
              {workspaceExportBusy ? '打包中…' : '导出整库备份'}
            </button>
            <button
              id="btn-export-workspace-encrypted"
              type="button"
              disabled={workspaceExportBusy}
              onClick={onExportWorkspaceEncrypted}
              className="min-h-[48px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center justify-center gap-1.5 disabled:opacity-60 active:scale-[0.98] transition-transform"
            >
              <Lock className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              加密导出整库
            </button>
          </div>
        </section>
      </div>
    </BottomSheet>
  );
};
