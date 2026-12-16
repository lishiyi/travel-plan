import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  EyeOff,
  FolderPlus,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { ChecklistItem } from '../../types/trip';
import { generateId } from '../../lib/ios';
import { useCopyFeedback } from '../../lib/useCopyFeedback';
import { BottomSheet } from '../ui/BottomSheet';

export const ChecklistsTab: React.FC = () => {
  const {
    activeTrip,
    updateActiveTrip,
    updateTripById,
    checklistMode,
    setChecklistMode,
    pendingNavTarget,
    clearPendingNavTarget,
    preferences,
    showToast,
  } = useApp();
  const { isCopied, copyWithFeedback } = useCopyFeedback();
  const isVibrant = preferences.colorStyle === 'vibrant';

  const [onlyUnchecked, setOnlyUnchecked] = useState(false);
  const [highlightedSearchId, setHighlightedSearchId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // Add / Edit item modal state
  const [sheetOpen, setSheetOpen] = useState(false);
  const [targetSectionId, setTargetSectionId] = useState<string>('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemText, setItemText] = useState('');
  const [itemNote, setItemNote] = useState('');
  const [itemTag, setItemTag] = useState('');
  const [itemPriority, setItemPriority] = useState<'critical' | 'normal'>('normal');

  // Add new section state
  const [sectionSheetOpen, setSectionSheetOpen] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState('');
  const [newSectionSubtitle, setNewSectionSubtitle] = useState('');

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Consume cross-tab search navigation targeting ChecklistsTab
  useEffect(() => {
    if (!pendingNavTarget || pendingNavTarget.tab !== 'checklists' || !activeTrip) return;

    const target = pendingNavTarget;
    setChecklistMode(target.subTab);

    if (target.itemId && onlyUnchecked) {
      const targetSections = activeTrip.checklists[target.subTab];
      const matchedItem = targetSections
        .flatMap((s) => s.items)
        .find((i) => i.id === target.itemId);
      if (matchedItem?.checked) {
        setOnlyUnchecked(false);
      }
    }

    const searchId = target.itemId ? `checklist-item-${target.itemId}` : null;
    const timer = window.setTimeout(() => {
      if (searchId) {
        const el = document.querySelector(`[data-search-id="${searchId}"]`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setHighlightedSearchId(searchId);
        if (highlightTimerRef.current) {
          window.clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = window.setTimeout(() => {
          setHighlightedSearchId(null);
          highlightTimerRef.current = null;
        }, 1500);
      }
      clearPendingNavTarget();
    }, 120);

    return () => window.clearTimeout(timer);
  }, [pendingNavTarget, activeTrip, onlyUnchecked, setChecklistMode, clearPendingNavTarget]);

  if (!activeTrip) return null;

  const sections = activeTrip.checklists[checklistMode];

  const { totalCount, checkedCount } = useMemo(() => {
    let total = 0;
    let checked = 0;
    for (const sec of sections) {
      for (const item of sec.items) {
        total += 1;
        if (item.checked) checked += 1;
      }
    }
    return { totalCount: total, checkedCount: checked };
  }, [sections]);

  const progressPct = totalCount === 0 ? 0 : Math.round((checkedCount / totalCount) * 100);
  const allDone = totalCount > 0 && progressPct === 100;

  const toggleItem = (sectionId: string, itemId: string) => {
    updateActiveTrip((prev) => ({
      ...prev,
      checklists: {
        ...prev.checklists,
        [checklistMode]: prev.checklists[checklistMode].map((sec) =>
          sec.id !== sectionId
            ? sec
            : {
                ...sec,
                items: sec.items.map((it) =>
                  it.id === itemId ? { ...it, checked: !it.checked } : it
                ),
              }
        ),
      },
    }));
  };

  const openAddItem = (sectionId?: string) => {
    const resolvedSectionId = sectionId || sections[0]?.id || '';
    setTargetSectionId(resolvedSectionId);
    setEditingItemId(null);
    setItemText('');
    setItemNote('');
    setItemTag('');
    setItemPriority('normal');
    setSheetOpen(true);
  };

  const openEditItem = (sectionId: string, item: ChecklistItem) => {
    setTargetSectionId(sectionId);
    setEditingItemId(item.id);
    setItemText(item.text);
    setItemNote(item.note ?? '');
    setItemTag(item.tag ?? '');
    setItemPriority(item.priority ?? 'normal');
    setSheetOpen(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = itemText.trim();
    if (!trimmed) return;

    updateActiveTrip((prev) => {
      const list = prev.checklists[checklistMode];
      let nextList = list;

      // Ensure at least one section exists
      let secId = targetSectionId;
      if (!secId || !list.some((s) => s.id === secId)) {
        const defaultSec = {
          id: generateId('sec'),
          title: checklistMode === 'preTrip' ? '自定义行前待办' : '自定义行李分组',
          items: [],
        };
        nextList = [...list, defaultSec];
        secId = defaultSec.id;
      }

      nextList = nextList.map((sec) => {
        if (sec.id !== secId) return sec;
        if (editingItemId) {
          return {
            ...sec,
            items: sec.items.map((it) =>
              it.id === editingItemId
                ? {
                    ...it,
                    text: trimmed,
                    note: itemNote.trim() || undefined,
                    tag: itemTag.trim() || undefined,
                    priority: itemPriority,
                  }
                : it
            ),
          };
        }
        return {
          ...sec,
          items: [
            ...sec.items,
            {
              id: generateId('chk'),
              text: trimmed,
              note: itemNote.trim() || undefined,
              tag: itemTag.trim() || undefined,
              priority: itemPriority,
              checked: false,
            },
          ],
        };
      });

      return {
        ...prev,
        checklists: {
          ...prev.checklists,
          [checklistMode]: nextList,
        },
      };
    });

    setSheetOpen(false);
    showToast(editingItemId ? '已更新清单条目' : '已新增清单条目', 'success');
  };

  const handleDeleteItem = (sectionId: string, itemId: string) => {
    const targetTripId = activeTrip.id;
    const mode = checklistMode;
    const section = activeTrip.checklists[mode].find((s) => s.id === sectionId);
    const removedIndex = section ? section.items.findIndex((it) => it.id === itemId) : -1;
    const removedItem = removedIndex >= 0 && section ? section.items[removedIndex] : null;
    if (!removedItem) return;

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      checklists: {
        ...prev.checklists,
        [mode]: prev.checklists[mode].map((sec) =>
          sec.id !== sectionId
            ? sec
            : { ...sec, items: sec.items.filter((it) => it.id !== itemId) }
        ),
      },
    }));

    showToast(`已删除「${removedItem.text}」`, 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            checklists: {
              ...prev.checklists,
              [mode]: prev.checklists[mode].map((sec) => {
                if (sec.id !== sectionId) return sec;
                if (sec.items.some((it) => it.id === removedItem.id)) return sec;
                const nextItems = [...sec.items];
                const insertAt = Math.min(Math.max(0, removedIndex), nextItems.length);
                nextItems.splice(insertAt, 0, removedItem);
                return { ...sec, items: nextItems };
              }),
            },
          }));
          showToast('已恢复清单条目', 'success');
        },
      },
    });
  };

  const handleCreateSection = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newSectionTitle.trim();
    if (!title) return;
    updateActiveTrip((prev) => ({
      ...prev,
      checklists: {
        ...prev.checklists,
        [checklistMode]: [
          ...prev.checklists[checklistMode],
          {
            id: generateId('sec'),
            title,
            subtitle: newSectionSubtitle.trim() || undefined,
            items: [],
          },
        ],
      },
    }));
    setNewSectionTitle('');
    setNewSectionSubtitle('');
    setSectionSheetOpen(false);
    showToast('已新建分组', 'success');
  };

  const handleCopyPackingTemplate = async () => {
    const lines: string[] = [`# ${activeTrip.title} · 行李清单模板`, ''];
    for (const sec of activeTrip.checklists.packing) {
      lines.push(`## ${sec.title}`);
      for (const item of sec.items) {
        const prefix = item.priority === 'critical' ? '[重要] ' : '';
        const note = item.note ? `（${item.note}）` : '';
        lines.push(`- [ ] ${prefix}${item.text}${note}`);
      }
      lines.push('');
    }
    await copyWithFeedback('packing-template', lines.join('\n'), '行李清单模板');
  };

  const handleResetChecks = () => {
    updateActiveTrip((prev) => ({
      ...prev,
      checklists: {
        ...prev.checklists,
        [checklistMode]: prev.checklists[checklistMode].map((sec) => ({
          ...sec,
          items: sec.items.map((it) => ({ ...it, checked: false })),
        })),
      },
    }));
    showToast('已清空本页勾选状态');
  };

  return (
    <div className="w-full">
      {/* Sticky Header + Segmented Control */}
      <header className="sticky top-0 z-30 top-header-bar border-b border-black/[0.06] dark:border-white/[0.07] safe-top">
        <div className="px-4 pb-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h1 className="text-[20px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6] leading-snug">
                行前与行李清单
              </h1>
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-snug line-clamp-1">{activeTrip.title}</p>
            </div>
            <div className="shrink-0 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSectionSheetOpen(true)}
                aria-label="新建分组"
                className="min-w-[44px] min-h-[44px] rounded-xl bg-black/[0.04] dark:bg-white/[0.08] flex items-center justify-center text-[#14181F] dark:text-[#F3F4F6]"
              >
                <FolderPlus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => openAddItem()}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold flex items-center gap-1"
              >
                <Plus className="w-4 h-4" />
                新增
              </button>
            </div>
          </div>

          {/* iOS Segmented Control */}
          <div className="grid grid-cols-2 p-1 rounded-2xl bg-black/[0.05] dark:bg-white/[0.07]">
            <button
              type="button"
              onClick={() => setChecklistMode('preTrip')}
              className={`relative min-h-[44px] rounded-xl text-xs font-semibold transition-all ${
                checklistMode === 'preTrip'
                  ? isVibrant
                    ? 'bg-white dark:bg-[#1E2430] text-[var(--accent-text)] shadow-sm'
                    : 'bg-white dark:bg-[#1E2430] text-[#14181F] dark:text-[#F3F4F6] shadow-sm'
                  : 'text-[#5B6472] dark:text-[#9CA3AF]'
              }`}
            >
              行前待办
              {checklistMode === 'preTrip' && isVibrant && (
                <span
                  aria-hidden="true"
                  className="vibrant-only absolute bottom-1 left-1/2 -translate-x-1/2 w-5 h-[2.5px] rounded-full bg-[var(--accent-btn)]"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => setChecklistMode('packing')}
              className={`relative min-h-[44px] rounded-xl text-xs font-semibold transition-all ${
                checklistMode === 'packing'
                  ? isVibrant
                    ? 'bg-white dark:bg-[#1E2430] text-[var(--accent-text)] shadow-sm'
                    : 'bg-white dark:bg-[#1E2430] text-[#14181F] dark:text-[#F3F4F6] shadow-sm'
                  : 'text-[#5B6472] dark:text-[#9CA3AF]'
              }`}
            >
              总行李清单
              {checklistMode === 'packing' && isVibrant && (
                <span
                  aria-hidden="true"
                  className="vibrant-only absolute bottom-1 left-1/2 -translate-x-1/2 w-5 h-[2.5px] rounded-full bg-[var(--accent-btn)]"
                />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="px-4 pt-4 space-y-4">
        {/* Progress & Filter Card */}
        <section
          className={`relative overflow-hidden surface-card rounded-2xl p-4 space-y-3 transition-all ${
            isVibrant && allDone ? 'ring-1 ring-emerald-500/40' : ''
          }`}
          style={
            isVibrant
              ? allDone
                ? {
                    backgroundImage:
                      'linear-gradient(135deg, rgba(16, 185, 129, 0.14) 0%, rgba(13, 148, 136, 0.06) 60%, transparent 100%)',
                  }
                : {
                    backgroundImage:
                      'linear-gradient(135deg, var(--accent-tint) 0%, transparent 72%)',
                  }
              : undefined
          }
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                {checklistMode === 'preTrip' ? '行前待办完成度' : '行李打包进度'}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-lg font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                  {checkedCount} / {totalCount}
                  <span
                    className={`text-xs font-semibold ml-2 ${
                      isVibrant && allDone
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-[var(--accent-text)]'
                    }`}
                  >
                    {progressPct}%
                  </span>
                </p>
                {isVibrant && allDone && (
                  <span className="vibrant-only inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    <Check className="w-3 h-3" />
                    全部完成，准备出发
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOnlyUnchecked((v) => !v)}
              aria-pressed={onlyUnchecked}
              className={`shrink-0 whitespace-nowrap min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                onlyUnchecked
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                  : 'bg-transparent border-black/10 dark:border-white/15 text-[#14181F] dark:text-[#E5E7EB]'
              }`}
            >
              <EyeOff className="w-3.5 h-3.5" />
              只看未完成
            </button>
          </div>

          <div className="w-full h-2 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                allDone ? 'bg-emerald-500' : 'bg-sky-600 dark:bg-sky-400'
              }`}
              style={{
                width: `${progressPct}%`,
                background:
                  isVibrant && allDone
                    ? 'linear-gradient(90deg, #10B981, #0D9488)'
                    : isVibrant
                      ? 'linear-gradient(90deg, #0284C7, #0EA5E9)'
                      : undefined,
              }}
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-0.5">
            {checklistMode === 'packing' && (
              <button
                type="button"
                onClick={handleCopyPackingTemplate}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  isCopied('packing-template')
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                }`}
              >
                {isCopied('packing-template') ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    已复制模板
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    复制行李清单作为模板
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={handleResetChecks}
              className="min-h-[44px] px-3.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] text-xs font-medium text-[#5B6472] dark:text-[#D1D5DB] flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              全部重置未勾
            </button>
          </div>
        </section>

        {/* Checklist Sections */}
        {sections.length === 0 ? (
          <div className="surface-card rounded-2xl p-8 text-center space-y-2">
            <p className="text-sm font-medium text-[#14181F] dark:text-[#F3F4F6]">当前清单为空</p>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">点击右上角「新增」添加你的第一条事项</p>
          </div>
        ) : (
          sections.map((section) => {
            const visibleItems = onlyUnchecked
              ? section.items.filter((i) => !i.checked)
              : section.items;
            const secDone = section.items.filter((i) => i.checked).length;
            const secComplete = section.items.length > 0 && secDone === section.items.length;

            return (
              <section key={section.id} className="surface-card rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-black/[0.05] dark:border-white/[0.07] flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-start gap-2.5">
                    {isVibrant && (
                      <span
                        aria-hidden="true"
                        className={`vibrant-only w-1 h-4 rounded-full shrink-0 mt-0.5 transition-colors ${
                          secComplete ? 'bg-emerald-500' : 'bg-sky-500/80'
                        }`}
                      />
                    )}
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] truncate">
                        {section.title}
                      </h2>
                      {section.subtitle && (
                        <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5">
                          {section.subtitle}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-xs tabular-nums ${
                        isVibrant && secComplete
                          ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                          : 'text-[#5B6472] dark:text-[#9CA3AF]'
                      }`}
                    >
                      {secDone}/{section.items.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => openAddItem(section.id)}
                      aria-label={`在 ${section.title} 中新增条目`}
                      className="min-w-[44px] min-h-[44px] -mr-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] flex items-center justify-center text-[var(--accent-text)]"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {visibleItems.length === 0 ? (
                  <p className="px-4 py-4 text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">
                    {onlyUnchecked && section.items.length > 0 ? '本组已全部完成 🎉' : '暂无条目'}
                  </p>
                ) : (
                  <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {visibleItems.map((item) => {
                      const itemSearchId = `checklist-item-${item.id}`;
                      return (
                      <div
                        key={item.id}
                        data-search-id={itemSearchId}
                        className={`px-3 py-2 flex items-start gap-2 transition-all ${
                          highlightedSearchId === itemSearchId
                            ? 'ring-2 ring-inset ring-[var(--accent)] bg-[var(--accent-soft)]/50 search-highlight-ring'
                            : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleItem(section.id, item.id)}
                          aria-label={item.checked ? `取消勾选 ${item.text}` : `勾选 ${item.text}`}
                          className="min-w-[44px] min-h-[44px] -ml-1 flex items-center justify-center shrink-0"
                        >
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
                              item.checked
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-black/20 dark:border-white/25'
                            }`}
                          >
                            {item.checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </span>
                        </button>

                        <div
                          className="min-w-0 flex-1 py-2 cursor-pointer"
                          onClick={() => toggleItem(section.id, item.id)}
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {item.priority === 'critical' && (
                              <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-[var(--danger-soft)] text-[var(--danger-text)]">
                                重要
                              </span>
                            )}
                            {item.tag && (
                              <span className="text-xs font-medium px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB]">
                                {item.tag}
                              </span>
                            )}
                          </div>
                          <p
                            className={`text-[14px] leading-snug mt-0.5 ${
                              item.checked
                                ? 'line-through text-[#5B6472] dark:text-[#9CA3AF]'
                                : 'text-[#14181F] dark:text-[#F3F4F6]'
                            }`}
                          >
                            {item.text}
                          </p>
                          {item.note && (
                            <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] mt-0.5 leading-relaxed">
                              {item.note}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 pl-1">
                          <button
                            type="button"
                            onClick={() => openEditItem(section.id, item)}
                            aria-label={`编辑 ${item.text}`}
                            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#5B6472] dark:text-[#9CA3AF] active:bg-black/5 dark:active:bg-white/10"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(section.id, item.id)}
                            aria-label={`删除 ${item.text}`}
                            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--danger-text)]/80 active:bg-[var(--danger-soft)]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>

      {/* Add/Edit Item Sheet */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingItemId ? '编辑清单条目' : '新增清单条目'}
      >
        <form onSubmit={handleSaveItem} className="space-y-3.5">
          {sections.length > 0 && !editingItemId && (
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                所属分组
              </label>
              <select
                value={targetSectionId}
                onChange={(e) => setTargetSectionId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-base outline-none"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              事项内容 *
            </label>
            <input
              type="text"
              required
              value={itemText}
              onChange={(e) => setItemText(e.target.value)}
              placeholder="例如：打印酒店确认单、带转换插头"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              备注（可选）
            </label>
            <input
              type="text"
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              placeholder="补充说明、数量或注意事项"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                标签（可选）
              </label>
              <input
                type="text"
                value={itemTag}
                onChange={(e) => setItemTag(e.target.value)}
                placeholder="如：证件 / 数码"
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                优先级
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setItemPriority('normal')}
                  className={`min-h-[44px] rounded-xl text-xs font-semibold border ${
                    itemPriority === 'normal'
                      ? 'bg-[#14181F] text-white border-[#14181F] dark:bg-white dark:text-[#14181F]'
                      : 'border-black/10 dark:border-white/15 text-[#5B6472] dark:text-[#9CA3AF]'
                  }`}
                >
                  普通
                </button>
                <button
                  type="button"
                  onClick={() => setItemPriority('critical')}
                  className={`min-h-[44px] rounded-xl text-xs font-semibold border ${
                    itemPriority === 'critical'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'border-black/10 dark:border-white/15 text-[#5B6472] dark:text-[#9CA3AF]'
                  }`}
                >
                  重要
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <button
              type="submit"
              className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
            >
              {editingItemId ? '保存修改' : '确认添加'}
            </button>
            {editingItemId && (
              <button
                type="button"
                onClick={() => {
                  const secId = targetSectionId;
                  const id = editingItemId;
                  setSheetOpen(false);
                  handleDeleteItem(secId, id);
                }}
                className="w-full min-h-[44px] rounded-2xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                删除此条目
              </button>
            )}
          </div>
        </form>
      </BottomSheet>

      {/* New Section Sheet */}
      <BottomSheet
        open={sectionSheetOpen}
        onClose={() => setSectionSheetOpen(false)}
        title="新建清单分组"
      >
        <form onSubmit={handleCreateSection} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              分组名称 *
            </label>
            <input
              type="text"
              required
              value={newSectionTitle}
              onChange={(e) => setNewSectionTitle(e.target.value)}
              placeholder="例如：相机与摄影器材"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              分组说明（可选）
            </label>
            <input
              type="text"
              value={newSectionSubtitle}
              onChange={(e) => setNewSectionSubtitle(e.target.value)}
              placeholder="例如：登机箱随身携带"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button
            type="submit"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
          >
            创建分组
          </button>
        </form>
      </BottomSheet>
    </div>
  );
};
