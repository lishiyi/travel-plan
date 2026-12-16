import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronRight,
  Copy,
  KeyRound,
  Languages,
  ListChecks,
  Maximize2,
  NotebookPen,
  QrCode,
  Search,
  Sparkles,
  Ticket,
  Utensils,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  searchTrip,
  type SearchCategory,
  type SearchQuickFilter,
  type SearchResultItem,
} from '../../lib/search';
import { useCopyFeedback } from '../../lib/useCopyFeedback';
import { BottomSheet } from '../ui/BottomSheet';

const QUICK_FILTERS: Array<{ key: SearchQuickFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'codes', label: '确认码' },
  { key: 'vault', label: '凭证与票夹' },
  { key: 'itinerary', label: '行程与备选' },
  { key: 'checklist', label: '清单必带' },
  { key: 'guide', label: '大字卡与锦囊' },
];

const SHORTCUT_CARDS: Array<{
  filter: SearchQuickFilter;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  toneCls: string;
}> = [
  {
    filter: 'codes',
    title: '查全部确认码',
    desc: '航班 / 酒店 / 预订 / 餐饮',
    icon: KeyRound,
    toneCls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  {
    filter: 'vault',
    title: '亮离线凭证码',
    desc: '离线原图二维码与核心票卡',
    icon: QrCode,
    toneCls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  {
    filter: 'itinerary',
    title: '看行程备选项',
    desc: '雨天备选与未完成预订',
    icon: Sparkles,
    toneCls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  {
    filter: 'checklist',
    title: '查行前重要待办',
    desc: '未勾重要事项与核销必带',
    icon: ListChecks,
    toneCls: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
];

function getCategoryVisual(
  category: SearchCategory,
  hasBlobImage?: boolean,
  isWishlist?: boolean
): {
  icon: React.ComponentType<{ className?: string }>;
  cls: string;
} {
  if (isWishlist) {
    return { icon: Bookmark, cls: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' };
  }
  if (category === 'vault' && hasBlobImage) {
    return { icon: QrCode, cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' };
  }
  switch (category) {
    case 'vault':
      return { icon: Ticket, cls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' };
    case 'itinerary':
      return { icon: CalendarDays, cls: 'bg-[var(--accent-soft)] text-[var(--accent-text)]' };
    case 'meal':
      return { icon: Utensils, cls: 'bg-orange-500/12 text-orange-700 dark:text-orange-300' };
    case 'checklist':
      return { icon: CheckSquare, cls: 'bg-violet-500/12 text-violet-700 dark:text-violet-300' };
    case 'phrase':
      return { icon: Languages, cls: 'bg-rose-500/12 text-rose-700 dark:text-rose-300' };
    case 'guide':
      return { icon: BookOpen, cls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300' };
    case 'journal':
      return { icon: NotebookPen, cls: 'bg-teal-500/12 text-teal-700 dark:text-teal-300' };
  }
}

export const GlobalSearchSheet: React.FC = () => {
  const { activeTrip, isSearchOpen, closeSearch, navigateToSearchTarget } = useApp();
  const { isCopied, copyWithFeedback } = useCopyFeedback();

  const [query, setQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<SearchQuickFilter>('all');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isSearchOpen) {
      setQuery('');
      setQuickFilter('all');
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [isSearchOpen]);

  const results = useMemo(() => {
    if (!activeTrip || !isSearchOpen) return [];
    return searchTrip(activeTrip, query, quickFilter);
  }, [activeTrip, isSearchOpen, query, quickFilter]);

  const groupedResults = useMemo(() => {
    const groups: Array<{ label: string; items: SearchResultItem[] }> = [];
    const indexMap = new Map<string, number>();
    for (const item of results) {
      const existingIdx = indexMap.get(item.groupLabel);
      if (existingIdx === undefined) {
        indexMap.set(item.groupLabel, groups.length);
        groups.push({ label: item.groupLabel, items: [item] });
      } else {
        groups[existingIdx].items.push(item);
      }
    }
    return groups;
  }, [results]);

  if (!activeTrip) return null;

  const isEmptyGuidance = query.trim() === '' && quickFilter === 'all';

  const handleSelectItem = (item: SearchResultItem) => {
    closeSearch();
    navigateToSearchTarget(item.target);
  };

  const handleOpenBlobViewer = (e: React.MouseEvent, item: SearchResultItem) => {
    e.stopPropagation();
    closeSearch();
    if (item.target.tab === 'vault') {
      navigateToSearchTarget({ ...item.target, openViewer: true });
    } else {
      navigateToSearchTarget(item.target);
    }
  };

  const handleCopyCode = (e: React.MouseEvent, item: SearchResultItem) => {
    e.stopPropagation();
    if (!item.confirmationCode) return;
    void copyWithFeedback(`search-code-${item.id}`, item.confirmationCode, '确认码');
  };

  return (
    <BottomSheet
      open={isSearchOpen}
      onClose={closeSearch}
      title="全局离线搜索"
      subtitle={`${activeTrip.title} · 确认码、凭证、备选与大字卡秒直达`}
    >
      <div className="space-y-3.5 pb-2">
        {/* Search Input Bar (>= 16px text-base to prevent iOS auto-zoom) */}
        <div className="relative flex items-center">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 w-4 h-4 text-[#5B6472] dark:text-[#9CA3AF]"
          />
          <input
            ref={inputRef}
            id="global-search-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜确认码、地点、雨天备选、大字卡…"
            aria-label="搜索行程全部内容"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="w-full min-h-[46px] pl-10 pr-12 rounded-2xl bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.07] dark:border-white/[0.1] text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/80 dark:placeholder:text-[#9CA3AF]/80 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="清空搜索词"
              className="absolute right-1 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-[#5B6472] dark:text-[#9CA3AF] active:bg-black/5 dark:active:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Horizontal Quick Filter Pills */}
        <div
          role="tablist"
          aria-label="快捷检索分类"
          className="-mx-5 px-5 flex items-center gap-2 overflow-x-auto no-scrollbar"
        >
          {QUICK_FILTERS.map((f) => {
            const active = quickFilter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setQuickFilter(f.key)}
                className={`shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                    : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#E5E7EB]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* Empty Guidance Mode vs Result List */}
        {isEmptyGuidance ? (
          <div className="space-y-3 pt-1">
            <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">
              排队零打字 · 一键直达
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {SHORTCUT_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.filter}
                    type="button"
                    onClick={() => setQuickFilter(card.filter)}
                    className="min-h-[80px] p-3 rounded-2xl surface-card text-left flex flex-col justify-between gap-2 active:scale-[0.98] transition-transform"
                  >
                    <span
                      className={`w-8 h-8 rounded-xl inline-flex items-center justify-center ${card.toneCls}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-bold text-[#14181F] dark:text-[#F3F4F6] truncate">
                        {card.title}
                      </p>
                      <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate mt-0.5">
                        {card.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] text-center pt-1">
              纯离线检索 · 支持空格多词组合，如「雨天 博物馆」或确认码片段
            </p>
          </div>
        ) : groupedResults.length === 0 ? (
          <div className="surface-card rounded-2xl p-6 text-center space-y-2.5">
            <p className="text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6]">
              没有找到匹配结果
            </p>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              {quickFilter !== 'all'
                ? '可以切换回「全部」分类扩大检索范围，或精简关键词。'
                : '试试输入确认码片段、地名、餐厅名或「雨天」等关键词。'}
            </p>
            {quickFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setQuickFilter('all')}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-semibold"
              >
                切回全部范围
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              <span>
                共命中 <strong className="tabular-nums text-[#14181F] dark:text-[#F3F4F6]">{results.length}</strong> 条
              </span>
              {results.length >= 60 && <span>仅显示前 60 条最相关结果</span>}
            </div>

            {groupedResults.map((group) => (
              <section key={group.label} className="space-y-2">
                <div className="flex items-center justify-between px-0.5">
                  <h3 className="text-xs font-bold text-[#5B6472] dark:text-[#9CA3AF]">
                    {group.label}
                  </h3>
                  <span className="text-xs tabular-nums text-[#5B6472]/80 dark:text-[#9CA3AF]/80">
                    {group.items.length}
                  </span>
                </div>

                <div className="space-y-2">
                  {group.items.map((item) => {
                    const isWishlist =
                      item.target.tab === 'itinerary' && item.target.section === 'wishlist';
                    const visual = getCategoryVisual(item.category, item.hasBlobImage, isWishlist);
                    const Icon = visual.icon;
                    const copyKey = `search-code-${item.id}`;
                    const copied = isCopied(copyKey);

                    return (
                      <div
                        key={item.id}
                        className="surface-card rounded-2xl p-2 flex items-center gap-2 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectItem(item)}
                          className="min-w-0 flex-1 min-h-[48px] px-1.5 py-1 text-left flex items-start gap-2.5 rounded-xl active:bg-black/[0.03] dark:active:bg-white/[0.04]"
                        >
                          <span
                            className={`mt-0.5 w-8 h-8 rounded-xl shrink-0 inline-flex items-center justify-center ${visual.cls}`}
                          >
                            <Icon className="w-4 h-4" />
                          </span>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13.5px] font-bold text-[#14181F] dark:text-[#F3F4F6] leading-snug break-words">
                                {item.title}
                              </span>
                              {item.badge && (
                                <span className="shrink-0 text-xs font-semibold px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]">
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            {item.subtitle && (
                              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                                {item.subtitle}
                              </p>
                            )}
                            {item.snippet && (
                              <p className="text-xs text-[#5B6472]/90 dark:text-[#9CA3AF]/90 line-clamp-2 leading-relaxed">
                                {item.snippet}
                              </p>
                            )}
                            {item.confirmationCode && (
                              <p className="pt-0.5 text-xs font-mono font-semibold text-[var(--accent-text)] truncate">
                                确认码：{item.confirmationCode}
                              </p>
                            )}
                          </div>
                        </button>

                        {/* Inline Quick Action (No Jump Needed or Direct Fullscreen) */}
                        <div className="shrink-0 flex items-center gap-1">
                          {item.confirmationCode ? (
                            <button
                              type="button"
                              onClick={(e) => handleCopyCode(e, item)}
                              aria-label={`复制确认码 ${item.confirmationCode}`}
                              className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                                copied
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-[var(--accent-soft)] text-[var(--accent-text)] active:opacity-80'
                              }`}
                            >
                              {copied ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  已复制
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  复制
                                </>
                              )}
                            </button>
                          ) : item.hasBlobImage ? (
                            <button
                              type="button"
                              onClick={(e) => handleOpenBlobViewer(e, item)}
                              aria-label={`全屏亮码 ${item.title}`}
                              className="min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold inline-flex items-center gap-1 active:opacity-85"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              亮码
                            </button>
                          ) : item.category === 'phrase' ? (
                            <button
                              type="button"
                              onClick={() => handleSelectItem(item)}
                              aria-label={`全屏打开大字沟通卡 ${item.title}`}
                              className="min-h-[44px] px-2.5 rounded-xl bg-rose-500/12 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 active:opacity-80"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                              大字
                            </button>
                          ) : (
                            <ChevronRight
                              aria-hidden="true"
                              className="w-4 h-4 mr-1 text-[#5B6472]/70 dark:text-[#9CA3AF]/70"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
