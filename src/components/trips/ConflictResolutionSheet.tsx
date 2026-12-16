import React, { useEffect, useState } from 'react';
import {
  Cloud,
  GitMerge,
  RefreshCw,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { ConflictResolutionChoice, TripConflictItem } from '../../types/trip';
import { BottomSheet } from '../ui/BottomSheet';

interface ConflictResolutionSheetProps {
  open: boolean;
  conflicts: TripConflictItem[];
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (resolutions: Record<string, ConflictResolutionChoice>) => void;
}

function formatConflictTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso || '未知时间';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

const CHOICE_OPTIONS: Array<{
  value: ConflictResolutionChoice;
  label: string;
}> = [
  { value: 'merge', label: '智能合并' },
  { value: 'local', label: '留本机' },
  { value: 'remote', label: '用远端' },
];

export const ConflictResolutionSheet: React.FC<ConflictResolutionSheetProps> = ({
  open,
  conflicts,
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const [choices, setChoices] = useState<Record<string, ConflictResolutionChoice>>({});

  useEffect(() => {
    if (!open || conflicts.length === 0) return;
    const initial: Record<string, ConflictResolutionChoice> = {};
    for (const item of conflicts) {
      initial[item.tripId] = 'merge';
    }
    setChoices(initial);
  }, [open, conflicts]);

  const handleConfirm = () => {
    const resolved: Record<string, ConflictResolutionChoice> = {};
    for (const item of conflicts) {
      resolved[item.tripId] = choices[item.tripId] ?? 'merge';
    }
    onConfirm(resolved);
  };

  return (
    <BottomSheet
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title="检测到双端并发修改"
      subtitle={`共 ${conflicts.length} 个行程同时在本机与远端有改动，请确认处理方式`}
    >
      <div className="space-y-4">
        <div className="space-y-3">
          {conflicts.map((item) => {
            const selected = choices[item.tripId] ?? 'merge';
            return (
              <div
                key={item.tripId}
                className="p-3.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.09] space-y-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <GitMerge className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                    <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] truncate">
                      {item.title}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Smartphone className="w-3.5 h-3.5 shrink-0" />
                      本机：{formatConflictTime(item.localUpdatedAt)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Cloud className="w-3.5 h-3.5 shrink-0" />
                      远端：{formatConflictTime(item.remoteUpdatedAt)}
                    </span>
                  </div>
                </div>

                {/* Local vs Remote Compact Comparison */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-white/80 dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07] space-y-1">
                    <p className="text-xs font-bold text-[#14181F] dark:text-[#F3F4F6]">
                      本机改动
                    </p>
                    <ul className="space-y-0.5 text-xs text-[#5B6472] dark:text-[#D1D5DB] leading-snug">
                      {item.localSummary.map((line, i) => (
                        <li key={i}>• {line}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white/80 dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07] space-y-1">
                    <p className="text-xs font-bold text-[#14181F] dark:text-[#F3F4F6]">
                      远端改动
                    </p>
                    <ul className="space-y-0.5 text-xs text-[#5B6472] dark:text-[#D1D5DB] leading-snug">
                      {item.remoteSummary.map((line, i) => (
                        <li key={i}>• {line}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Smart Merge Preview */}
                <div className="p-2.5 rounded-xl bg-[var(--accent-soft)] space-y-1">
                  <p className="text-xs font-bold text-[var(--accent-text)] flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    智能合并预览
                  </p>
                  <ul className="space-y-0.5 text-xs text-[#14181F] dark:text-[#E5E7EB] leading-snug">
                    {item.mergePreviewSummary.map((line, i) => (
                      <li key={i}>• {line}</li>
                    ))}
                  </ul>
                </div>

                {/* 3 Mutually Exclusive Strategy Buttons */}
                <div
                  role="radiogroup"
                  aria-label={`${item.title} 冲突处理方案`}
                  className="grid grid-cols-3 gap-1.5"
                >
                  {CHOICE_OPTIONS.map(({ value, label }) => {
                    const active = selected === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={busy}
                        onClick={() =>
                          setChoices((prev) => ({
                            ...prev,
                            [item.tripId]: value,
                          }))
                        }
                        className={`min-h-[44px] px-1.5 rounded-xl text-xs font-semibold border transition-all disabled:opacity-60 ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100 shadow-xs'
                            : 'bg-white/70 dark:bg-white/[0.05] border-black/10 dark:border-white/12 text-[#5B6472] dark:text-[#D1D5DB]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Sticky Bottom Confirm / Cancel Bar */}
        <div className="sticky bottom-0 -mx-5 px-5 pt-3 pb-1 bg-[#FFFFFF]/95 dark:bg-[#161A22]/95 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
          <button
            id="btn-confirm-sync-conflicts"
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {busy && <RefreshCw className="w-4 h-4 animate-spin shrink-0" />}
            {busy ? '正在按所选方案同步…' : '按所选方案继续同步'}
          </button>
          <button
            id="btn-cancel-sync-conflicts"
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="w-full min-h-[44px] px-4 rounded-2xl bg-black/[0.05] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB] text-xs font-semibold disabled:opacity-50"
          >
            取消
          </button>
        </div>
      </div>
    </BottomSheet>
  );
};
