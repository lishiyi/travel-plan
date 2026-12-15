import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { Trip } from '../../types/trip';
import { useApp } from '../../context/AppContext';
import { exportJsonFile } from '../../lib/ios';
import {
  DEFAULT_SANITIZE_OPTIONS,
  buildSharedTripSlug,
  formatSanitizedItineraryText,
  sanitizeTripForSharing,
  type SanitizeOptions,
} from '../../lib/sanitizeTrip';
import { useCopyFeedback } from '../../lib/useCopyFeedback';
import { BottomSheet } from '../ui/BottomSheet';

interface ShareSanitizedSheetProps {
  open: boolean;
  onClose: () => void;
  trip: Trip;
}

const OPTION_ITEMS: Array<{
  key: keyof SanitizeOptions;
  label: string;
  desc: string;
}> = [
  {
    key: 'stripCodesAndIdentity',
    label: '清除确认码、姓名与私人联系信息',
    desc: '清除机酒/预订/活动及备选确认码、预订人、会籍号、保单号、预订联系方式、链接查询参数、酒店邮件模板与非报警电话，并扫描清理笔记中的隐私文本',
  },
  {
    key: 'stripFinanceAndJournal',
    label: '清除账单、预算与随手记',
    desc: '清空全部支出记录、预算设置、旅途随手记与每日私人笔记',
  },
  {
    key: 'stripVoucherBlobsAndPolicy',
    label: '清除本地凭证图关联与保单号',
    desc: '移除二维码/票据离线图片绑定与保险单号信息',
  },
  {
    key: 'resetChecks',
    label: '重置所有完成与勾选状态',
    desc: '将行程完成勾、每日随身与行前/打包清单全部重置为未勾选',
  },
];

export const ShareSanitizedSheet: React.FC<ShareSanitizedSheetProps> = ({
  open,
  onClose,
  trip,
}) => {
  const { showToast } = useApp();
  const { isCopied, copyWithFeedback } = useCopyFeedback();
  const [options, setOptions] = useState<SanitizeOptions>(() => ({ ...DEFAULT_SANITIZE_OPTIONS }));
  const [previewExpanded, setPreviewExpanded] = useState(true);
  const [exporting, setExporting] = useState(false);

  const { sanitizedTrip, stats } = useMemo(
    () => sanitizeTripForSharing(trip, options),
    [trip, options]
  );

  const plainTextGuide = useMemo(
    () => formatSanitizedItineraryText(sanitizedTrip),
    [sanitizedTrip]
  );

  const canSystemShareText =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const toggleOption = (key: keyof SanitizeOptions) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportSanitizedJson = async () => {
    setExporting(true);
    try {
      const slug = buildSharedTripSlug(trip);
      const filename = `${slug}-shared.trip.json`;
      const jsonText = JSON.stringify(sanitizedTrip, null, 2);
      const res = await exportJsonFile(filename, jsonText, `${trip.title}（脱敏分享）`);
      showToast(
        res === 'shared' ? '已调起系统分享脱敏行程文件' : `已导出脱敏文件 ${filename}`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '脱敏导出失败', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleCopyPlainText = async () => {
    await copyWithFeedback('sanitized-guide', plainTextGuide, '脱敏纯文本攻略');
  };

  const handleSystemShareText = async () => {
    if (!canSystemShareText) return;
    try {
      await navigator.share({
        title: `${sanitizedTrip.title} · 行程攻略`,
        text: plainTextGuide,
      });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        showToast('系统分享失败，可改用一键复制', 'error');
      }
    }
  };

  const auditBadges = [
    `已清除 ${stats.removedCodes} 个确认码`,
    `${stats.removedExpenses} 笔账单`,
    `${stats.removedBlobs} 张本地图`,
    ...(stats.removedJournals > 0 ? [`${stats.removedJournals} 条随手记`] : []),
    ...(stats.removedIdentityFields + stats.removedTemplates > 0
      ? [`${stats.removedIdentityFields + stats.removedTemplates} 项隐私字段`]
      : []),
    options.resetChecks
      ? stats.resetCheckCount > 0
        ? `已重置 ${stats.resetCheckCount} 项勾选`
        : '已重置勾选'
      : '保留勾选状态',
  ];

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="一键脱敏分享给好友"
      subtitle={`当前行程：${trip.title}（不修改原行程数据）`}
    >
      <div className="space-y-4">
        {/* Real-time Privacy Sanitization Audit Banner */}
        <div
          id="sanitize-audit-banner"
          className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 space-y-1.5"
        >
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>脱敏审计摘要（实时刷新）</span>
          </div>
          <p className="text-[11px] leading-relaxed text-emerald-800 dark:text-emerald-200 tabular-nums">
            {auditBadges.join(' · ')}
          </p>
        </div>

        {/* 4 Toggleable Sanitization Switches */}
        <div className="space-y-2">
          {OPTION_ITEMS.map(({ key, label, desc }) => {
            const checked = options[key];
            return (
              <button
                key={key}
                id={`sanitize-opt-${key}`}
                type="button"
                role="switch"
                aria-checked={checked}
                onClick={() => toggleOption(key)}
                className="w-full min-h-[52px] px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 text-left transition-colors active:scale-[0.995]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                    {label}
                  </p>
                  <p className="text-[11px] text-[#5B6472] dark:text-[#9CA3AF] leading-snug mt-0.5">
                    {desc}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`shrink-0 w-10 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                    checked
                      ? 'bg-[var(--accent-btn)] justify-end'
                      : 'bg-black/20 dark:bg-white/20 justify-start'
                  }`}
                >
                  <span className="w-5 h-5 rounded-full bg-white shadow-xs block" />
                </span>
              </button>
            );
          })}
        </div>

        {/* Collapsible Plain-Text Guide Preview */}
        <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] overflow-hidden">
          <button
            id="btn-toggle-sanitize-preview"
            type="button"
            onClick={() => setPreviewExpanded((v) => !v)}
            aria-expanded={previewExpanded}
            className="w-full min-h-[44px] px-3.5 py-2 bg-black/[0.03] dark:bg-white/[0.05] flex items-center justify-between gap-2 text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]"
          >
            <span className="flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
              纯文本攻略预览（发送前可核对零隐私）
            </span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 text-[#5B6472] transition-transform ${
                previewExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>
          {previewExpanded && (
            <pre
              id="sanitize-preview-text"
              className="max-h-[180px] overflow-y-auto p-3 text-[11px] leading-relaxed font-mono whitespace-pre-wrap break-words text-[#14181F] dark:text-[#E5E7EB] bg-[var(--surface-canvas)]"
            >
              {plainTextGuide}
            </pre>
          )}
        </div>

        {/* Primary Action Buttons */}
        <div className="space-y-2.5 pt-1">
          <button
            id="btn-export-sanitized-json"
            type="button"
            disabled={exporting}
            onClick={() => void handleExportSanitizedJson()}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-bold flex items-center justify-center gap-2 transition-transform active:scale-[0.99] disabled:opacity-60"
          >
            <Upload className="w-4 h-4 shrink-0" />
            {exporting ? '正在生成脱敏文件…' : '导出脱敏 .trip.json'}
          </button>

          <div className={canSystemShareText ? 'grid grid-cols-[1fr_auto] gap-2' : ''}>
            <button
              id="btn-copy-sanitized-text"
              type="button"
              onClick={() => void handleCopyPlainText()}
              className={`w-full min-h-[48px] px-4 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition-colors ${
                isCopied('sanitized-guide')
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                  : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
              }`}
            >
              {isCopied('sanitized-guide') ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  ✓ 已复制
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 shrink-0" />
                  复制纯文本攻略
                </>
              )}
            </button>

            {canSystemShareText && (
              <button
                id="btn-share-sanitized-text"
                type="button"
                onClick={() => void handleSystemShareText()}
                aria-label="通过系统分享纯文本攻略"
                className="min-w-[48px] min-h-[48px] px-3.5 rounded-2xl bg-black/[0.05] dark:bg-white/[0.09] text-[#14181F] dark:text-[#F3F4F6] text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                分享
              </button>
            )}
          </div>
        </div>
      </div>
    </BottomSheet>
  );
};
