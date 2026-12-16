import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CalendarPlus,
  Check,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { ActivityCategory, MapAppPreference, WishlistItem } from '../../types/trip';
import { buildMapUrl, generateId } from '../../lib/ios';
import { resolveActivityVisual } from '../../lib/icons';
import { BottomSheet } from '../ui/BottomSheet';

export interface WishlistSheetProps {
  open: boolean;
  onClose: () => void;
  items: WishlistItem[];
  days: Array<{ dayNumber: number; date: string; weekday: string; title: string }>;
  currentDayNumber: number;
  mapApp: MapAppPreference;
  highlightedItemId?: string | null;
  onSaveItem: (item: WishlistItem, isNew: boolean) => void;
  onDeleteItem: (itemId: string) => void;
  onScheduleItem: (
    item: WishlistItem,
    targetDayNumber: number,
    time: string,
    removeFromWishlist: boolean
  ) => void;
}

interface WishlistDraft {
  id: string;
  title: string;
  category: ActivityCategory;
  area: string;
  location: string;
  originalLocation: string;
  originalMapQuery?: string;
  costNote: string;
  noteText: string;
  links?: Array<{ label: string; url: string }>;
  createdAt?: string;
}

const CATEGORY_OPTIONS: Array<{ value: ActivityCategory; label: string }> = [
  { value: 'sightseeing', label: '观光' },
  { value: 'meal', label: '餐饮' },
  { value: 'shopping', label: '购物' },
  { value: 'activity', label: '体验' },
  { value: 'free', label: '自由' },
  { value: 'transport', label: '交通' },
  { value: 'hotel', label: '住宿' },
  { value: 'tip', label: '贴士' },
];

const CATEGORY_LABELS: Record<ActivityCategory, string> = {
  sightseeing: '观光',
  meal: '餐饮',
  shopping: '购物',
  activity: '体验',
  free: '自由',
  transport: '交通',
  hotel: '住宿',
  tip: '贴士',
};

const INPUT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] transition-colors';

const SELECT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-[#F4F3EF] dark:bg-[#1E2430] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] outline-none focus:border-[var(--accent)] transition-colors';

const TEXTAREA_CLS =
  'w-full p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] resize-y transition-colors';

const LABEL_CLS = 'block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1';

function createEmptyDraft(): WishlistDraft {
  return {
    id: generateId('wish'),
    title: '',
    category: 'sightseeing',
    area: '',
    location: '',
    originalLocation: '',
    originalMapQuery: undefined,
    costNote: '',
    noteText: '',
    links: undefined,
    createdAt: new Date().toISOString(),
  };
}

function itemToDraft(item: WishlistItem): WishlistDraft {
  const combinedNote = [item.summary?.trim(), item.note?.trim()].filter(Boolean).join('\n');
  return {
    id: item.id,
    title: item.title ?? '',
    category: item.category ?? 'sightseeing',
    area: item.area ?? '',
    location: item.location ?? item.mapQuery ?? '',
    originalLocation: item.location ?? item.mapQuery ?? '',
    originalMapQuery: item.mapQuery,
    costNote: item.costNote ?? '',
    noteText: combinedNote,
    links: item.links ? item.links.map((lk) => ({ ...lk })) : undefined,
    createdAt: item.createdAt,
  };
}

function draftToItem(draft: WishlistDraft): WishlistItem {
  const lines = draft.noteText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const summary = lines[0] || undefined;
  const note = lines.length > 1 ? lines.slice(1).join('\n') : undefined;

  const nextLoc = draft.location.trim();
  const origLoc = draft.originalLocation.trim();
  const origMap = draft.originalMapQuery?.trim() || undefined;
  const hadCustomMapQuery = Boolean(origMap && (!origLoc || origMap !== origLoc));
  const mapQuery =
    nextLoc === origLoc
      ? origMap ?? (nextLoc || undefined)
      : hadCustomMapQuery
        ? origMap
        : nextLoc || undefined;

  return {
    id: draft.id,
    title: draft.title.trim(),
    category: draft.category,
    area: draft.area.trim() || undefined,
    location: nextLoc || undefined,
    mapQuery,
    costNote: draft.costNote.trim() || undefined,
    summary,
    note,
    links: draft.links && draft.links.length > 0 ? draft.links : undefined,
    createdAt: draft.createdAt || new Date().toISOString(),
  };
}

export const WishlistSheet: React.FC<WishlistSheetProps> = ({
  open,
  onClose,
  items,
  days,
  currentDayNumber,
  mapApp,
  highlightedItemId,
  onSaveItem,
  onDeleteItem,
  onScheduleItem,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<ActivityCategory | 'all'>('all');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<WishlistDraft>(() => createEmptyDraft());
  const [formError, setFormError] = useState<string | null>(null);

  // Inline quick-schedule state
  const [schedulingId, setSchedulingId] = useState<string | null>(null);
  const [scheduleDay, setScheduleDay] = useState<number>(currentDayNumber);
  const [scheduleTime, setScheduleTime] = useState<string>('14:00');
  const [removeAfterSchedule, setRemoveAfterSchedule] = useState<boolean>(true);

  useEffect(() => {
    if (!open) {
      setShowForm(false);
      setEditingId(null);
      setFormError(null);
      setSchedulingId(null);
    }
  }, [open]);

  // Ensure highlighted item from global search is visible and scrolled into view
  useEffect(() => {
    if (!open || !highlightedItemId) return;
    setCategoryFilter('all');
    const timer = window.setTimeout(() => {
      const el = document.querySelector(`[data-wishlist-id="${highlightedItemId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, highlightedItemId]);

  const presentCategories = useMemo(() => {
    const presentSet = new Set<ActivityCategory>(items.map((it) => it.category));
    return CATEGORY_OPTIONS.filter((opt) => presentSet.has(opt.value));
  }, [items]);

  // Reset filter if current filtered category becomes empty
  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      !presentCategories.some((c) => c.value === categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [categoryFilter, presentCategories]);

  const visibleItems = useMemo(() => {
    if (categoryFilter === 'all') return items;
    return items.filter((it) => it.category === categoryFilter);
  }, [items, categoryFilter]);

  const openCreateForm = () => {
    setSchedulingId(null);
    setEditingId(null);
    setDraft(createEmptyDraft());
    setFormError(null);
    setShowForm(true);
  };

  const openEditForm = (item: WishlistItem) => {
    setSchedulingId(null);
    setEditingId(item.id);
    setDraft(itemToDraft(item));
    setFormError(null);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setFormError(null);
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) {
      setFormError('请填写灵感标题');
      return;
    }
    const nextItem = draftToItem(draft);
    onSaveItem(nextItem, editingId === null);
    closeForm();
  };

  const toggleSchedulePanel = (item: WishlistItem) => {
    if (schedulingId === item.id) {
      setSchedulingId(null);
      return;
    }
    setShowForm(false);
    setSchedulingId(item.id);
    setScheduleDay(currentDayNumber);
    setScheduleTime('14:00');
    setRemoveAfterSchedule(true);
  };

  const handleConfirmSchedule = (item: WishlistItem) => {
    const cleanTime = scheduleTime.trim() || '14:00';
    onScheduleItem(item, scheduleDay, cleanTime, removeAfterSchedule);
    setSchedulingId(null);
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="待定灵感池"
      subtitle="收藏想去但未定日期的店与景点，有空随时排入行程"
    >
      <div className="space-y-3.5">
        {/* Top Action Bar */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
            共 {items.length} 条待定灵感
          </span>
          <button
            type="button"
            id="wishlist-add-btn"
            onClick={showForm ? closeForm : openCreateForm}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
          >
            {showForm ? (
              <>
                <X className="w-3.5 h-3.5" />
                收起表单
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                新增灵感
              </>
            )}
          </button>
        </div>

        {/* Create / Edit Form */}
        {showForm && (
          <form
            onSubmit={handleSubmitForm}
            className="p-3.5 rounded-2xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.09] space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                {editingId ? '编辑灵感' : '新增待定灵感'}
              </h3>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-border)] text-xs font-medium text-[var(--danger-text)]"
              >
                {formError}
              </div>
            )}

            <div>
              <label htmlFor="wish-title" className={LABEL_CLS}>
                标题 *
              </label>
              <input
                id="wish-title"
                type="text"
                value={draft.title}
                onChange={(e) => {
                  setFormError(null);
                  setDraft((prev) => ({ ...prev, title: e.target.value }));
                }}
                placeholder="如：% Arabica 岚山店"
                className={INPUT_CLS}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="wish-category" className={LABEL_CLS}>
                  分类
                </label>
                <select
                  id="wish-category"
                  value={draft.category}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      category: e.target.value as ActivityCategory,
                    }))
                  }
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
                <label htmlFor="wish-area" className={LABEL_CLS}>
                  片区 / 商圈
                </label>
                <input
                  id="wish-area"
                  type="text"
                  value={draft.area}
                  onChange={(e) => setDraft((prev) => ({ ...prev, area: e.target.value }))}
                  placeholder="如：岚山 / 祇园"
                  className={INPUT_CLS}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="wish-location" className={LABEL_CLS}>
                  地点 / 导航词
                </label>
                <input
                  id="wish-location"
                  type="text"
                  value={draft.location}
                  onChange={(e) => setDraft((prev) => ({ ...prev, location: e.target.value }))}
                  placeholder="用于一键导航"
                  className={INPUT_CLS}
                />
              </div>
              <div>
                <label htmlFor="wish-cost" className={LABEL_CLS}>
                  费用参考
                </label>
                <input
                  id="wish-cost"
                  type="text"
                  value={draft.costNote}
                  onChange={(e) => setDraft((prev) => ({ ...prev, costNote: e.target.value }))}
                  placeholder="如：¥650 / 杯"
                  className={INPUT_CLS}
                />
              </div>
            </div>

            <div>
              <label htmlFor="wish-note" className={LABEL_CLS}>
                简短备注（营业时间 / 招牌菜）
              </label>
              <textarea
                id="wish-note"
                rows={2}
                value={draft.noteText}
                onChange={(e) => setDraft((prev) => ({ ...prev, noteText: e.target.value }))}
                placeholder="例如：08:00 开门，推荐清晨顺路打卡…"
                className={TEXTAREA_CLS}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={closeForm}
                className="min-h-[44px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6]"
              >
                取消
              </button>
              <button
                type="submit"
                className="col-span-2 min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold shadow-sm active:scale-[0.98] transition-transform"
              >
                {editingId ? '保存修改' : '保存到灵感池'}
              </button>
            </div>
          </form>
        )}

        {/* Horizontal Category Filter Pills (shown when > 2 items) */}
        {items.length > 2 && presentCategories.length > 1 && (
          <div
            role="tablist"
            aria-label="按分类筛选灵感"
            className="-mx-5 px-5 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            <button
              type="button"
              role="tab"
              aria-selected={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                  : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#E5E7EB]'
              }`}
            >
              全部 {items.length}
            </button>
            {presentCategories.map((cat) => {
              const active = categoryFilter === cat.value;
              const count = items.filter((it) => it.category === cat.value).length;
              return (
                <button
                  key={cat.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategoryFilter(cat.value)}
                  className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors tabular-nums ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                      : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#E5E7EB]'
                  }`}
                >
                  {cat.label} {count}
                </button>
              );
            })}
          </div>
        )}

        {/* Wishlist Cards */}
        {visibleItems.length === 0 ? (
          <div className="surface-card rounded-2xl p-6 text-center space-y-3">
            <Bookmark className="w-6 h-6 mx-auto text-[var(--accent-text)] opacity-80" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                {items.length === 0 ? '灵感池还是空的' : '该分类下暂无灵感'}
              </p>
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                {items.length === 0
                  ? '刷到想去的咖啡馆、书店或小众景点，先收进这里，旅途中随时排入某一天。'
                  : '切换回「全部」查看其他灵感，或新增一条。'}
              </p>
            </div>
            {items.length === 0 && !showForm && (
              <button
                type="button"
                onClick={openCreateForm}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                收藏第一条灵感
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {visibleItems.map((item) => {
              const visual = resolveActivityVisual({
                category: item.category,
                title: item.title,
                location: item.location,
                summary: item.summary || item.note || '',
              });
              const ItemIcon = visual.icon;
              const mapTarget = (item.mapQuery || item.location || '').trim();
              const isScheduling = schedulingId === item.id;
              const isHighlighted = highlightedItemId === item.id;

              return (
                <article
                  key={item.id}
                  data-wishlist-id={item.id}
                  className={`surface-card rounded-2xl p-3.5 space-y-2.5 transition-all ${
                    isHighlighted ? 'ring-2 ring-[var(--accent)] search-highlight-ring' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${visual.pillCls}`}
                        >
                          <ItemIcon className="w-3 h-3 shrink-0" />
                          {CATEGORY_LABELS[item.category] ?? visual.label}
                        </span>
                        {item.area && (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-[#14181F] dark:text-[#E5E7EB]">
                            {item.area}
                          </span>
                        )}
                      </div>
                      <h4 className="text-[15px] font-semibold leading-snug text-[#14181F] dark:text-[#F3F4F6]">
                        {item.title}
                      </h4>
                    </div>
                    <span
                      aria-hidden="true"
                      className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center ${visual.badgeCls}`}
                    >
                      <ItemIcon className="w-4 h-4" />
                    </span>
                  </div>

                  {item.location && (
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1 truncate">
                      <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                      <span className="truncate">{item.location}</span>
                    </p>
                  )}

                  {item.summary && (
                    <p className="text-[13px] leading-relaxed text-[#5B6472] dark:text-[#D1D5DB]">
                      {item.summary}
                    </p>
                  )}

                  {item.note && (
                    <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#9CA3AF] whitespace-pre-line">
                      {item.note}
                    </p>
                  )}

                  {item.costNote && (
                    <p className="text-xs font-medium text-[#14181F]/80 dark:text-[#E5E7EB]/85">
                      费用参考：{item.costNote}
                    </p>
                  )}

                  {/* Card Action Bar (>= 44px touch targets) */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => toggleSchedulePanel(item)}
                      className="min-h-[44px] px-3 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                    >
                      <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                      {isScheduling ? '收起排期' : '排入行程'}
                    </button>
                    {mapTarget && (
                      <a
                        href={buildMapUrl(mapTarget, mapApp)}
                        target={mapApp === 'google' ? '_blank' : undefined}
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] inline-flex items-center gap-1 active:scale-[0.98]"
                      >
                        <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                        导航
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditForm(item)}
                      className="min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] inline-flex items-center gap-1 active:scale-[0.98]"
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      className="min-h-[44px] px-3 rounded-xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-xs font-semibold inline-flex items-center gap-1 ml-auto active:scale-[0.98]"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      删除
                    </button>
                  </div>

                  {/* Inline Quick-Schedule Panel */}
                  {isScheduling && (
                    <div className="mt-1 p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.07] dark:border-white/[0.09] space-y-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2">
                          <label htmlFor={`wish-day-${item.id}`} className={LABEL_CLS}>
                            排入日期
                          </label>
                          <select
                            id={`wish-day-${item.id}`}
                            value={scheduleDay}
                            onChange={(e) => setScheduleDay(Number(e.target.value))}
                            className={SELECT_CLS}
                          >
                            {days.map((d) => {
                              const shortTitle =
                                d.title.length > 10 ? `${d.title.slice(0, 10)}…` : d.title;
                              return (
                                <option key={d.dayNumber} value={d.dayNumber}>
                                  Day {d.dayNumber} · {d.date.slice(5)} {d.weekday} · {shortTitle}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div>
                          <label htmlFor={`wish-time-${item.id}`} className={LABEL_CLS}>
                            时间
                          </label>
                          <input
                            id={`wish-time-${item.id}`}
                            type="text"
                            value={scheduleTime}
                            onChange={(e) => setScheduleTime(e.target.value)}
                            placeholder="14:00"
                            className={`${INPUT_CLS} tabular-nums`}
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={removeAfterSchedule}
                        onClick={() => setRemoveAfterSchedule((prev) => !prev)}
                        className="w-full min-h-[44px] px-1 flex items-center gap-2.5 text-left"
                      >
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            removeAfterSchedule
                              ? 'bg-[var(--accent-btn)] border-[var(--accent-btn)] text-white'
                              : 'border-black/25 dark:border-white/25'
                          }`}
                        >
                          {removeAfterSchedule && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <span className="text-xs font-medium text-[#14181F] dark:text-[#E5E7EB]">
                          排入后从灵感池移除
                        </span>
                      </button>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setSchedulingId(null)}
                          className="min-h-[44px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirmSchedule(item)}
                          className="col-span-2 min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold shadow-sm active:scale-[0.98] transition-transform"
                        >
                          确认排入 Day {scheduleDay}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
