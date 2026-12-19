import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BookmarkPlus,
  ChevronDown,
  GitBranch,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  Activity,
  ActivityAlternative,
  ActivityCategory,
  BookingStatus,
  TransportMode,
} from '../../types/trip';
import { generateId } from '../../lib/ios';
import { promoteAlternativeToPrimary } from '../../lib/itinerary';
import { BottomSheet } from '../ui/BottomSheet';

export interface ActivityEditSheetProps {
  open: boolean;
  onClose: () => void;
  dayNumber: number;
  dayDate: string;
  days: Array<{ dayNumber: number; date: string; weekday: string; title: string }>;
  activity: Activity | null;
  activityIndex: number;
  totalActivities: number;
  onSave: (activity: Activity, isNew: boolean, targetDayNumber: number) => void;
  onMove?: (direction: 'up' | 'down') => void;
  onMoveToWishlist?: (activity: Activity) => void;
  onDelete?: (activityId: string) => void;
  onNotify?: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

interface AlternativeDraft {
  id: string;
  label: string;
  title: string;
  location: string;
  originalLocation: string;
  originalMapQuery?: string;
  category: ActivityCategory | '';
  transportMode?: TransportMode;
  bookingStatus: BookingStatus | '';
  confirmationCode: string;
  costNote: string;
  summary: string;
  detailsText: string;
  links?: Array<{ label: string; url: string }>;
}

interface ActivityDraft {
  id: string;
  time: string;
  endTime: string;
  planLabel: string;
  title: string;
  location: string;
  originalLocation: string;
  originalMapQuery?: string;
  category: ActivityCategory;
  transportMode?: TransportMode;
  bookingStatus: BookingStatus | '';
  confirmationCode: string;
  costNote: string;
  summary: string;
  detailsText: string;
  links?: Array<{ label: string; url: string }>;
  completed?: boolean;
  activeAlternativeId?: string;
  alternatives: AlternativeDraft[];
}

const CATEGORY_OPTIONS: Array<{ value: ActivityCategory; label: string }> = [
  { value: 'sightseeing', label: '观光' },
  { value: 'activity', label: '体验' },
  { value: 'transport', label: '交通' },
  { value: 'meal', label: '餐饮' },
  { value: 'hotel', label: '住宿' },
  { value: 'shopping', label: '购物' },
  { value: 'free', label: '自由' },
  { value: 'tip', label: '贴士' },
];

const BOOKING_STATUS_OPTIONS: Array<{ value: BookingStatus | ''; label: string }> = [
  { value: '', label: '不显示状态' },
  { value: 'planned', label: '计划中' },
  { value: 'confirmed', label: '已确认' },
  { value: 'pending', label: '待确认' },
  { value: 'optional', label: '可选' },
  { value: 'info', label: '提示' },
];

const INPUT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] transition-colors';

const SELECT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-[#F4F3EF] dark:bg-[#1E2430] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] outline-none focus:border-[var(--accent)] transition-colors';

const TEXTAREA_CLS =
  'w-full p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] resize-y transition-colors';

const LABEL_CLS = 'block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1';

function parseDetailsText(text: string): string[] | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : undefined;
}

function resolveNextMapQuery(
  location: string,
  originalLocation: string,
  originalMapQuery?: string
): string | undefined {
  const nextLoc = location.trim();
  const origLoc = originalLocation.trim();
  const origMap = originalMapQuery?.trim() || undefined;
  if (nextLoc === origLoc) {
    return origMap;
  }
  const hadCustomMapQuery = Boolean(origMap && (!origLoc || origMap !== origLoc));
  if (hadCustomMapQuery) {
    return origMap;
  }
  return nextLoc || undefined;
}

function altToDraft(alt: ActivityAlternative): AlternativeDraft {
  return {
    id: alt.id,
    label: alt.label,
    title: alt.title,
    location: alt.location ?? '',
    originalLocation: alt.location ?? '',
    originalMapQuery: alt.mapQuery,
    category: alt.category ?? '',
    transportMode: alt.transportMode,
    bookingStatus: alt.bookingStatus ?? '',
    confirmationCode: alt.confirmationCode ?? '',
    costNote: alt.costNote ?? '',
    summary: alt.summary ?? '',
    detailsText: (alt.details ?? []).join('\n'),
    links: alt.links ? alt.links.map((lk) => ({ ...lk })) : undefined,
  };
}

function activityToDraft(act: Activity): ActivityDraft {
  return {
    id: act.id,
    time: act.time ?? '',
    endTime: act.endTime ?? '',
    planLabel: act.planLabel ?? '',
    title: act.title ?? '',
    location: act.location ?? '',
    originalLocation: act.location ?? '',
    originalMapQuery: act.mapQuery,
    category: act.category ?? 'sightseeing',
    transportMode: act.transportMode,
    bookingStatus: act.bookingStatus ?? '',
    confirmationCode: act.confirmationCode ?? '',
    costNote: act.costNote ?? '',
    summary: act.summary ?? '',
    detailsText: (act.details ?? []).join('\n'),
    links: act.links ? act.links.map((lk) => ({ ...lk })) : undefined,
    completed: act.completed,
    activeAlternativeId: act.activeAlternativeId,
    alternatives: (act.alternatives ?? []).map(altToDraft),
  };
}

function createEmptyDraft(): ActivityDraft {
  return {
    id: generateId('act'),
    time: '09:00',
    endTime: '',
    planLabel: '',
    title: '',
    location: '',
    originalLocation: '',
    originalMapQuery: undefined,
    category: 'sightseeing',
    transportMode: undefined,
    bookingStatus: 'planned',
    confirmationCode: '',
    costNote: '',
    summary: '',
    detailsText: '',
    links: undefined,
    completed: false,
    activeAlternativeId: undefined,
    alternatives: [],
  };
}

function draftToActivity(draft: ActivityDraft): Activity {
  const alternatives: ActivityAlternative[] = draft.alternatives.map((alt) => {
    const location = alt.location.trim() || undefined;
    const details = parseDetailsText(alt.detailsText);
    const title = alt.title.trim();
    const summary = alt.summary.trim() || details?.[0] || location || title;
    return {
      id: alt.id,
      label: alt.label.trim(),
      title,
      location,
      mapQuery: resolveNextMapQuery(alt.location, alt.originalLocation, alt.originalMapQuery),
      category: alt.category || undefined,
      transportMode: alt.transportMode,
      bookingStatus: alt.bookingStatus || undefined,
      confirmationCode: alt.confirmationCode.trim() || undefined,
      costNote: alt.costNote.trim() || undefined,
      summary,
      details,
      links: alt.links && alt.links.length > 0 ? alt.links : undefined,
    };
  });

  const hasAlts = alternatives.length > 0;
  const activeAlternativeId =
    hasAlts && draft.activeAlternativeId && alternatives.some((a) => a.id === draft.activeAlternativeId)
      ? draft.activeAlternativeId
      : undefined;

  const location = draft.location.trim() || undefined;
  const details = parseDetailsText(draft.detailsText);
  const title = draft.title.trim();
  const summary = draft.summary.trim() || details?.[0] || location || title;

  return {
    id: draft.id,
    time: draft.time.trim(),
    endTime: draft.endTime.trim() || undefined,
    title,
    location,
    mapQuery: resolveNextMapQuery(draft.location, draft.originalLocation, draft.originalMapQuery),
    category: draft.category,
    transportMode: draft.transportMode,
    bookingStatus: draft.bookingStatus || undefined,
    confirmationCode: draft.confirmationCode.trim() || undefined,
    costNote: draft.costNote.trim() || undefined,
    summary,
    details,
    links: draft.links && draft.links.length > 0 ? draft.links : undefined,
    completed: draft.completed ?? false,
    planLabel: hasAlts ? draft.planLabel.trim() || undefined : undefined,
    alternatives: hasAlts ? alternatives : undefined,
    activeAlternativeId,
  };
}

export const ActivityEditSheet: React.FC<ActivityEditSheetProps> = ({
  open,
  onClose,
  dayNumber,
  dayDate,
  days,
  activity,
  activityIndex,
  totalActivities,
  onSave,
  onMove,
  onMoveToWishlist,
  onDelete,
  onNotify,
}) => {
  const isEditMode = activity !== null;
  const [draft, setDraft] = useState<ActivityDraft>(() =>
    activity ? activityToDraft(activity) : createEmptyDraft()
  );
  const [selectedDayNumber, setSelectedDayNumber] = useState<number>(dayNumber);
  const [expandedAltIds, setExpandedAltIds] = useState<Record<string, boolean>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const prevOpenRef = useRef(false);
  const prevActivityIdRef = useRef<string | null>(null);

  useEffect(() => {
    const currentId = activity?.id ?? null;
    const justOpened = open && !prevOpenRef.current;
    const switchedTarget = open && currentId !== prevActivityIdRef.current;

    if (justOpened || switchedTarget) {
      setDraft(activity ? activityToDraft(activity) : createEmptyDraft());
      setSelectedDayNumber(dayNumber);
      setExpandedAltIds({});
      setFormError(null);
    }

    prevOpenRef.current = open;
    prevActivityIdRef.current = currentId;
  }, [open, activity, dayNumber]);

  const updateField = <K extends keyof ActivityDraft>(key: K, value: ActivityDraft[K]) => {
    setFormError(null);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const updateAlternative = <K extends keyof AlternativeDraft>(
    altId: string,
    key: K,
    value: AlternativeDraft[K]
  ) => {
    setFormError(null);
    setDraft((prev) => ({
      ...prev,
      alternatives: prev.alternatives.map((alt) =>
        alt.id === altId ? { ...alt, [key]: value } : alt
      ),
    }));
  };

  const handleAddAlternative = () => {
    const newId = generateId('alt');
    const blankAlt: AlternativeDraft = {
      id: newId,
      label: '',
      title: '',
      location: '',
      originalLocation: '',
      originalMapQuery: undefined,
      category: '',
      transportMode: undefined,
      bookingStatus: 'optional',
      confirmationCode: '',
      costNote: '',
      summary: '',
      detailsText: '',
      links: undefined,
    };
    setDraft((prev) => ({
      ...prev,
      alternatives: [...prev.alternatives, blankAlt],
    }));
    setExpandedAltIds((prev) => ({ ...prev, [newId]: true }));
    setFormError(null);
  };

  const handleRemoveAlternative = (altId: string) => {
    setDraft((prev) => ({
      ...prev,
      activeAlternativeId: prev.activeAlternativeId === altId ? undefined : prev.activeAlternativeId,
      alternatives: prev.alternatives.filter((alt) => alt.id !== altId),
    }));
    setExpandedAltIds((prev) => {
      const next = { ...prev };
      delete next[altId];
      return next;
    });
  };

  const handlePromoteAlternative = (altId: string) => {
    const target = draft.alternatives.find((a) => a.id === altId);
    if (!target) return;
    if (!target.title.trim()) {
      setFormError('请先填写该备选方案的标题，再设为主方案');
      onNotify?.('请先填写备选方案标题', 'error');
      return;
    }

    const currentAsActivity = draftToActivity(draft);
    const promoted = promoteAlternativeToPrimary(currentAsActivity, altId);
    setDraft(activityToDraft(promoted));
    setFormError(null);
    onNotify?.('已互换为主方案，点击保存生效', 'success');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.time.trim()) {
      setFormError('请填写开始时间（例如 09:00）');
      return;
    }
    if (!draft.title.trim()) {
      setFormError('请填写活动标题');
      return;
    }

    for (let i = 0; i < draft.alternatives.length; i += 1) {
      const alt = draft.alternatives[i];
      if (!alt.label.trim() || !alt.title.trim()) {
        setExpandedAltIds((prev) => ({ ...prev, [alt.id]: true }));
        setFormError(`请完善第 ${i + 1} 条备选方案的「标签」和「标题」，或删除空白备选`);
        return;
      }
    }

    const finalActivity = draftToActivity(draft);
    onSave(finalActivity, !isEditMode, selectedDayNumber);
  };

  const isMovingAcrossDays = isEditMode && selectedDayNumber !== dayNumber;
  const canMoveUp = isEditMode && Boolean(onMove) && activityIndex > 0 && !isMovingAcrossDays;
  const canMoveDown =
    isEditMode &&
    Boolean(onMove) &&
    activityIndex >= 0 &&
    activityIndex < totalActivities - 1 &&
    !isMovingAcrossDays;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={isEditMode ? '编辑行程活动' : '添加行程活动'}
      subtitle={`Day ${dayNumber} · ${dayDate}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Edit-Mode Quick Reorder Bar */}
        {isEditMode && onMove && totalActivities > 1 && (
          <div className="p-2.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.07] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] pl-1 tabular-nums">
                当日顺序 · 第 {activityIndex + 1}/{totalActivities} 项
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!canMoveUp}
                  onClick={() => onMove('up')}
                  className="min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-[#14181F] dark:text-[#F3F4F6] disabled:opacity-40 active:scale-[0.98] transition-all"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  上移
                </button>
                <button
                  type="button"
                  disabled={!canMoveDown}
                  onClick={() => onMove('down')}
                  className="min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-[#14181F] dark:text-[#F3F4F6] disabled:opacity-40 active:scale-[0.98] transition-all"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  下移
                </button>
              </div>
            </div>
            {isMovingAcrossDays && (
              <p className="text-xs text-[var(--accent-text)] pl-1">
                保存后将按时间插入 Day {selectedDayNumber}
              </p>
            )}
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-xs font-medium text-[var(--danger-text)]"
          >
            {formError}
          </div>
        )}

        {/* Core Fields */}
        <div className="space-y-3">
          {days.length > 1 && (
            <div>
              <label htmlFor="act-target-day" className={LABEL_CLS}>
                所属日期
              </label>
              <select
                id="act-target-day"
                value={selectedDayNumber}
                onChange={(e) => setSelectedDayNumber(Number(e.target.value))}
                className={SELECT_CLS}
              >
                {days.map((d) => {
                  const shortTitle =
                    d.title.length > 12 ? `${d.title.slice(0, 12)}…` : d.title;
                  return (
                    <option key={d.dayNumber} value={d.dayNumber}>
                      Day {d.dayNumber} · {d.date.slice(5)} {d.weekday} · {shortTitle}
                    </option>
                  );
                })}
              </select>
              {isMovingAcrossDays && totalActivities <= 1 && (
                <p className="mt-1 text-xs text-[var(--accent-text)]">
                  保存后将按时间插入 Day {selectedDayNumber}
                </p>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="act-time" className={LABEL_CLS}>
                开始时间 *
              </label>
              <input
                id="act-time"
                type="text"
                value={draft.time}
                onChange={(e) => updateField('time', e.target.value)}
                placeholder="14:00"
                className={`${INPUT_CLS} tabular-nums`}
                required
              />
            </div>
            <div>
              <label htmlFor="act-end-time" className={LABEL_CLS}>
                结束时间（可选）
              </label>
              <input
                id="act-end-time"
                type="text"
                value={draft.endTime}
                onChange={(e) => updateField('endTime', e.target.value)}
                placeholder="16:00"
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
          </div>

          <div>
            <label htmlFor="act-title" className={LABEL_CLS}>
              活动标题 *
            </label>
            <input
              id="act-title"
              type="text"
              value={draft.title}
              onChange={(e) => updateField('title', e.target.value)}
              placeholder="例如：清水寺清晨参拜"
              className={INPUT_CLS}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="act-category" className={LABEL_CLS}>
                分类
              </label>
              <select
                id="act-category"
                value={draft.category}
                onChange={(e) => updateField('category', e.target.value as ActivityCategory)}
                className={SELECT_CLS}
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="act-booking-status" className={LABEL_CLS}>
                预订状态
              </label>
              <select
                id="act-booking-status"
                value={draft.bookingStatus}
                onChange={(e) =>
                  updateField('bookingStatus', e.target.value as BookingStatus | '')
                }
                className={SELECT_CLS}
              >
                {BOOKING_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value || 'none'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="act-location" className={LABEL_CLS}>
              地点（用于一键导航）
            </label>
            <input
              id="act-location"
              type="text"
              value={draft.location}
              onChange={(e) => updateField('location', e.target.value)}
              placeholder="例如：Kiyomizu-dera, Kyoto"
              className={INPUT_CLS}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="act-code" className={LABEL_CLS}>
                确认码
              </label>
              <input
                id="act-code"
                type="text"
                value={draft.confirmationCode}
                onChange={(e) => updateField('confirmationCode', e.target.value)}
                placeholder="可选"
                className={`${INPUT_CLS} font-mono`}
              />
            </div>
            <div>
              <label htmlFor="act-cost" className={LABEL_CLS}>
                费用说明
              </label>
              <input
                id="act-cost"
                type="text"
                value={draft.costNote}
                onChange={(e) => updateField('costNote', e.target.value)}
                placeholder="如：¥500 门票"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label htmlFor="act-summary" className={LABEL_CLS}>
              简介
            </label>
            <textarea
              id="act-summary"
              rows={2}
              value={draft.summary}
              onChange={(e) => updateField('summary', e.target.value)}
              placeholder="简短说明看点、动线或注意事项…"
              className={TEXTAREA_CLS}
            />
          </div>

          <div>
            <label htmlFor="act-details" className={LABEL_CLS}>
              实操细节（每行一条）
            </label>
            <textarea
              id="act-details"
              rows={3}
              value={draft.detailsText}
              onChange={(e) => updateField('detailsText', e.target.value)}
              placeholder="每行输入一条实用细节，留空行自动忽略"
              className={TEXTAREA_CLS}
            />
          </div>
        </div>

        {/* Slot-Level Alternatives Management */}
        <div className="pt-3 border-t border-black/[0.07] dark:border-white/[0.09] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <GitBranch className="w-4 h-4 text-[var(--accent-text)]" />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                备选方案（Plan B / 雨天）
              </h3>
            </div>
            {draft.alternatives.length > 0 && (
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] tabular-nums">
                {draft.alternatives.length} 个备选
              </span>
            )}
          </div>

          {draft.alternatives.length > 0 && (
            <div>
              <label htmlFor="act-plan-label" className={LABEL_CLS}>
                主方案标签（胶囊名称）
              </label>
              <input
                id="act-plan-label"
                type="text"
                value={draft.planLabel}
                onChange={(e) => updateField('planLabel', e.target.value)}
                placeholder="如：晴天首选（留空默认显示“主方案”）"
                className={INPUT_CLS}
              />
            </div>
          )}

          {draft.alternatives.length > 0 && (
            <div className="space-y-2.5">
              {draft.alternatives.map((alt, idx) => {
                const isAltExpanded = Boolean(expandedAltIds[alt.id]);
                return (
                  <div
                    key={alt.id}
                    className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.03] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedAltIds((prev) => ({ ...prev, [alt.id]: !prev[alt.id] }))
                      }
                      aria-expanded={isAltExpanded}
                      className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]">
                            {alt.label.trim() || `备选 ${idx + 1}`}
                          </span>
                          <span className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] truncate">
                            {alt.title.trim() || '点击展开填写备选内容'}
                          </span>
                        </div>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 text-[#5B6472] dark:text-[#9CA3AF] transition-transform ${
                          isAltExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isAltExpanded && (
                      <div className="px-3.5 pb-3.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handlePromoteAlternative(alt.id)}
                            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            设为主方案
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveAlternative(alt.id)}
                            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] flex items-center gap-1.5 ml-auto active:scale-[0.98] transition-transform"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            删除备选
                          </button>
                        </div>

                        <div>
                          <label htmlFor={`alt-label-${alt.id}`} className={LABEL_CLS}>
                            方案标签 *
                          </label>
                          <input
                            id={`alt-label-${alt.id}`}
                            type="text"
                            value={alt.label}
                            onChange={(e) => updateAlternative(alt.id, 'label', e.target.value)}
                            placeholder="如：雨天备选 / 备选 · 美术馆"
                            className={INPUT_CLS}
                          />
                        </div>

                        <div>
                          <label htmlFor={`alt-title-${alt.id}`} className={LABEL_CLS}>
                            备选标题 *
                          </label>
                          <input
                            id={`alt-title-${alt.id}`}
                            type="text"
                            value={alt.title}
                            onChange={(e) => updateAlternative(alt.id, 'title', e.target.value)}
                            placeholder="例如：京都文化博物馆"
                            className={INPUT_CLS}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label htmlFor={`alt-cat-${alt.id}`} className={LABEL_CLS}>
                              分类
                            </label>
                            <select
                              id={`alt-cat-${alt.id}`}
                              value={alt.category}
                              onChange={(e) =>
                                updateAlternative(
                                  alt.id,
                                  'category',
                                  e.target.value as ActivityCategory | ''
                                )
                              }
                              className={SELECT_CLS}
                            >
                              <option value="">继承主方案</option>
                              {CATEGORY_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`alt-status-${alt.id}`} className={LABEL_CLS}>
                              预订状态
                            </label>
                            <select
                              id={`alt-status-${alt.id}`}
                              value={alt.bookingStatus}
                              onChange={(e) =>
                                updateAlternative(
                                  alt.id,
                                  'bookingStatus',
                                  e.target.value as BookingStatus | ''
                                )
                              }
                              className={SELECT_CLS}
                            >
                              {BOOKING_STATUS_OPTIONS.map((opt) => (
                                <option key={opt.value || 'none'} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label htmlFor={`alt-loc-${alt.id}`} className={LABEL_CLS}>
                            地点
                          </label>
                          <input
                            id={`alt-loc-${alt.id}`}
                            type="text"
                            value={alt.location}
                            onChange={(e) => updateAlternative(alt.id, 'location', e.target.value)}
                            placeholder="备选地点（独立导航，不继承主方案）"
                            className={INPUT_CLS}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label htmlFor={`alt-code-${alt.id}`} className={LABEL_CLS}>
                              确认码
                            </label>
                            <input
                              id={`alt-code-${alt.id}`}
                              type="text"
                              value={alt.confirmationCode}
                              onChange={(e) =>
                                updateAlternative(alt.id, 'confirmationCode', e.target.value)
                              }
                              placeholder="可选"
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </div>
                          <div>
                            <label htmlFor={`alt-cost-${alt.id}`} className={LABEL_CLS}>
                              费用说明
                            </label>
                            <input
                              id={`alt-cost-${alt.id}`}
                              type="text"
                              value={alt.costNote}
                              onChange={(e) =>
                                updateAlternative(alt.id, 'costNote', e.target.value)
                              }
                              placeholder="如：¥500"
                              className={INPUT_CLS}
                            />
                          </div>
                        </div>

                        <div>
                          <label htmlFor={`alt-summary-${alt.id}`} className={LABEL_CLS}>
                            简介
                          </label>
                          <textarea
                            id={`alt-summary-${alt.id}`}
                            rows={2}
                            value={alt.summary}
                            onChange={(e) => updateAlternative(alt.id, 'summary', e.target.value)}
                            placeholder="备选方案简介…"
                            className={TEXTAREA_CLS}
                          />
                        </div>

                        <div>
                          <label htmlFor={`alt-details-${alt.id}`} className={LABEL_CLS}>
                            实操细节（每行一条）
                          </label>
                          <textarea
                            id={`alt-details-${alt.id}`}
                            rows={2}
                            value={alt.detailsText}
                            onChange={(e) =>
                              updateAlternative(alt.id, 'detailsText', e.target.value)
                            }
                            placeholder="备选实操细节，每行一条"
                            className={TEXTAREA_CLS}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={handleAddAlternative}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-dashed border-black/20 dark:border-white/20 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)]/50 flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
          >
            <Plus className="w-4 h-4" />
            添加备选方案
          </button>
        </div>

        {/* Footer Submit / Cancel / Delete */}
        <div className="pt-2 space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6] active:scale-[0.98] transition-transform"
            >
              取消
            </button>
            <button
              type="submit"
              className="col-span-2 min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold shadow-sm active:scale-[0.98] transition-transform"
            >
              {isEditMode
                ? isMovingAcrossDays
                  ? `保存并移至 Day ${selectedDayNumber}`
                  : '保存修改'
                : selectedDayNumber !== dayNumber
                  ? `添加到 Day ${selectedDayNumber}`
                  : '添加到当日时间轴'}
            </button>
          </div>

          {isEditMode && activity && (onMoveToWishlist || onDelete) && (
            <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
              {onMoveToWishlist && (
                <button
                  type="button"
                  onClick={() => onMoveToWishlist(activity)}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-sm font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  移入灵感池（暂不排期）
                </button>
              )}
              {onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(activity.id)}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-sm font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
                >
                  <Trash2 className="w-4 h-4" />
                  删除此活动
                </button>
              )}
            </div>
          )}
        </div>
      </form>
    </BottomSheet>
  );
};
