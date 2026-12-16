import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  ArrowUp,
  Backpack,
  BedDouble,
  Bookmark,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Info,
  MapPin,
  NotebookPen,
  Pencil,
  Phone,
  Plus,
  Route,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  Utensils,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  Activity,
  BookingStatus,
  DailyCarryGroup,
  DayPace,
  TripMeal,
  WishlistItem,
} from '../../types/trip';
import {
  buildMapUrl,
  buildTelUrl,
  computeTripPhase,
  generateId,
} from '../../lib/ios';
import {
  activityToWishlistItem,
  buildDayTimelineItems,
  collectDayRouteStops,
  insertActivityByTime,
  resolveActivityView,
  wishlistItemToActivity,
} from '../../lib/itinerary';
import {
  resolveActivityVisual,
  resolveCarryGroupVisual,
  resolveMealVisual,
  resolvePaceVisual,
} from '../../lib/icons';
import { useCopyFeedback } from '../../lib/useCopyFeedback';
import {
  findNextUpActivityId,
  getDualTimezoneSnapshot,
  getNextActivityCountdown,
  type CountdownTone,
} from '../../lib/time';
import { ActivityEditSheet } from '../itinerary/ActivityEditSheet';
import { DayRouteSheet } from '../itinerary/DayRouteSheet';
import { MealEditSheet } from '../itinerary/MealEditSheet';
import { WeatherStrip, type RainyAlternativeMatch } from '../itinerary/WeatherStrip';
import { WishlistSheet } from '../itinerary/WishlistSheet';

const PACE_STYLE: Record<DayPace, { dot: string; activeBg: string; vibrantActiveBg: string }> = {
  early: {
    dot: 'bg-amber-500',
    activeBg: 'bg-amber-600 text-white border-amber-600',
    vibrantActiveBg: 'bg-gradient-to-br from-amber-600 to-orange-600 text-white border-amber-500/80',
  },
  relaxed: {
    dot: 'bg-emerald-500',
    activeBg: 'bg-emerald-600 text-white border-emerald-600',
    vibrantActiveBg: 'bg-gradient-to-br from-emerald-600 to-teal-600 text-white border-emerald-500/80',
  },
  transit: {
    dot: 'bg-sky-500',
    activeBg: 'bg-sky-600 text-white border-sky-600',
    vibrantActiveBg: 'bg-gradient-to-br from-sky-600 to-indigo-600 text-white border-sky-500/80',
  },
};

const BOOKING_STATUS_META: Record<BookingStatus, { label: string; cls: string }> = {
  confirmed: { label: '已确认', cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' },
  pending: { label: '待确认', cls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300' },
  planned: { label: '计划中', cls: 'bg-slate-500/12 text-slate-600 dark:text-slate-300' },
  optional: { label: '可选', cls: 'bg-stone-500/12 text-stone-600 dark:text-stone-300' },
  info: { label: '提示', cls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' },
};

const CARRY_GROUP_KEYS: DailyCarryGroup[] = ['verify', 'wear', 'bag', 'optional'];

const COUNTDOWN_TONE_CLS: Record<CountdownTone, string> = {
  soon: 'bg-amber-600 text-white dark:bg-amber-400 dark:text-[#14181F] shadow-xs',
  live: 'bg-emerald-600 text-white dark:bg-emerald-400 dark:text-[#0D131A] shadow-xs',
  normal: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
  passed: 'bg-black/[0.06] dark:bg-white/[0.1] text-[#5B6472] dark:text-[#D1D5DB]',
};

export const ItineraryTab: React.FC = () => {
  const {
    activeTrip,
    updateActiveTrip,
    updateTripById,
    preferences,
    showToast,
    jumpToHotelInVault,
    jumpToPreTripChecklist,
    pendingNavTarget,
    clearPendingNavTarget,
    openSearch,
  } = useApp();
  const { isCopied, copyWithFeedback } = useCopyFeedback();

  const phase = useMemo(() => (activeTrip ? computeTripPhase(activeTrip) : null), [activeTrip]);

  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const [selectedDayNum, setSelectedDayNum] = useState<number>(1);
  const [highlightedSearchId, setHighlightedSearchId] = useState<string | null>(null);
  const [expandedActivities, setExpandedActivities] = useState<Record<string, boolean>>({});
  const [expandedAltMeals, setExpandedAltMeals] = useState<Record<string, boolean>>({});
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [showOverview, setShowOverview] = useState(false);
  const [showCompactTitle, setShowCompactTitle] = useState(false);
  const [activitySheetOpen, setActivitySheetOpen] = useState(false);
  const [editingActivityId, setEditingActivityId] = useState<string | null>(null);
  const [mealSheetOpen, setMealSheetOpen] = useState(false);
  const [editingMealId, setEditingMealId] = useState<string | null>(null);
  const [routeSheetOpen, setRouteSheetOpen] = useState(false);
  const [wishlistSheetOpen, setWishlistSheetOpen] = useState(false);
  const [highlightedWishlistId, setHighlightedWishlistId] = useState<string | null>(null);

  const titleSentinelRef = useRef<HTMLDivElement | null>(null);
  const stickyBarRef = useRef<HTMLDivElement | null>(null);
  const dayContentTopRef = useRef<HTMLDivElement | null>(null);
  const dayPillRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const highlightTimerRef = useRef<number | null>(null);
  const wishlistHighlightTimerRef = useRef<number | null>(null);

  // Quick carry add state
  const [addingCarry, setAddingCarry] = useState(false);
  const [carryGroup, setCarryGroup] = useState<DailyCarryGroup>('bag');
  const [carryText, setCarryText] = useState('');

  // Quick journal add state
  const [journalTitle, setJournalTitle] = useState('');
  const [journalContent, setJournalContent] = useState('');
  const [journalRating, setJournalRating] = useState<number>(5);
  const [showJournalForm, setShowJournalForm] = useState(false);

  const isVibrant = preferences.colorStyle === 'vibrant';

  // Refresh local clock every 30s and immediately when returning to foreground
  useEffect(() => {
    const tick = () => setNowTick(new Date());
    const intervalId = window.setInterval(tick, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const dualClock = useMemo(
    () =>
      activeTrip
        ? getDualTimezoneSnapshot(activeTrip.timezone, activeTrip.homeTimezone, nowTick)
        : null,
    [activeTrip?.timezone, activeTrip?.homeTimezone, nowTick]
  );

  // Auto-select appropriate day when trip changes
  useEffect(() => {
    setActivitySheetOpen(false);
    setEditingActivityId(null);
    setMealSheetOpen(false);
    setEditingMealId(null);
    setRouteSheetOpen(false);
    setWishlistSheetOpen(false);
    setHighlightedWishlistId(null);
    if (!activeTrip) return;
    const p = computeTripPhase(activeTrip);
    if (p.kind === 'during') {
      setSelectedDayNum(p.dayNumber);
    } else {
      setSelectedDayNum(activeTrip.days[0]?.dayNumber ?? 1);
    }
  }, [activeTrip?.id]);

  // Show compact header title once the hero title scrolls out of viewport
  useEffect(() => {
    const sentinel = titleSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setShowCompactTitle(!entry.isIntersecting);
      },
      { threshold: 0 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeTrip?.id, isVibrant]);

  // Keep active day pill centered horizontally when selection changes
  useEffect(() => {
    setAlertsExpanded(false);
    const pill = dayPillRefs.current[selectedDayNum];
    if (pill) {
      pill.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [selectedDayNum, activeTrip?.id]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (wishlistHighlightTimerRef.current) {
        window.clearTimeout(wishlistHighlightTimerRef.current);
      }
    };
  }, []);

  // Consume cross-tab search navigation targeting ItineraryTab
  useEffect(() => {
    if (!pendingNavTarget || pendingNavTarget.tab !== 'itinerary' || !activeTrip) return;

    const target = pendingNavTarget;
    if (target.section === 'wishlist') {
      setWishlistSheetOpen(true);
      if (target.itemId) {
        setHighlightedWishlistId(target.itemId);
        if (wishlistHighlightTimerRef.current) {
          window.clearTimeout(wishlistHighlightTimerRef.current);
        }
        wishlistHighlightTimerRef.current = window.setTimeout(() => {
          setHighlightedWishlistId(null);
          wishlistHighlightTimerRef.current = null;
        }, 1800);
      }
      clearPendingNavTarget();
      return;
    }

    setSelectedDayNum(target.dayNumber);

    const searchId = target.itemId
      ? target.section === 'activities'
        ? `itinerary-activity-${target.itemId}`
        : target.section === 'carry'
          ? `itinerary-carry-${target.itemId}`
          : target.section === 'meals'
            ? `itinerary-meal-${target.itemId}`
            : `itinerary-journal-${target.itemId}`
      : null;

    if (target.section === 'activities' && target.itemId && target.alternativeId) {
      const day = activeTrip.days.find((d) => d.dayNumber === target.dayNumber);
      const act = day?.activities.find((a) => a.id === target.itemId);
      const alt = act?.alternatives?.find((a) => a.id === target.alternativeId);
      if (alt && act?.activeAlternativeId !== target.alternativeId) {
        showToast(`已定位至备选「${alt.label}」，可在卡片内一键切换`);
      }
    }

    const scrollTimer = window.setTimeout(() => {
      const targetEl = searchId
        ? document.querySelector(`[data-search-id="${searchId}"]`)
        : document.getElementById(`itinerary-sec-${target.section}`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      if (searchId) {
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

    return () => window.clearTimeout(scrollTimer);
  }, [pendingNavTarget, activeTrip, clearPendingNavTarget, showToast]);

  if (!activeTrip || !phase) return null;

  const currentDay =
    activeTrip.days.find((d) => d.dayNumber === selectedDayNum) ?? activeTrip.days[0];

  if (!currentDay) return null;

  const dayHotel = currentDay.hotelId
    ? activeTrip.vault.hotels.find((h) => h.id === currentDay.hotelId)
    : undefined;

  const dayJournals = activeTrip.journal.filter(
    (j) => j.dayNumber === currentDay.dayNumber || j.date === currentDay.date
  );

  const handleSelectDay = (dayNumber: number) => {
    setActivitySheetOpen(false);
    setEditingActivityId(null);
    setMealSheetOpen(false);
    setEditingMealId(null);
    setRouteSheetOpen(false);
    setAlertsExpanded(false);
    setSelectedDayNum(dayNumber);
    dayPillRefs.current[dayNumber]?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
    if (dayContentTopRef.current) {
      const stickyBottom = stickyBarRef.current?.getBoundingClientRect().bottom ?? 0;
      const contentTop = dayContentTopRef.current.getBoundingClientRect().top;
      if (contentTop < stickyBottom) {
        dayContentTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const scrollToSection = (sectionId: string) => {
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToActivityCard = (actId: string) => {
    const searchId = `itinerary-activity-${actId}`;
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
  };

  const scrollToMealCard = (mealId: string) => {
    const searchId = `itinerary-meal-${mealId}`;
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
  };

  const toggleActivityDone = (actId: string) => {
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== currentDay.dayNumber
          ? d
          : {
              ...d,
              activities: d.activities.map((a) =>
                a.id === actId ? { ...a, completed: !a.completed } : a
              ),
            }
      ),
    }));
  };

  const selectActivityAlternative = (actId: string, optionId: string | null) => {
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== currentDay.dayNumber
          ? d
          : {
              ...d,
              activities: d.activities.map((a) =>
                a.id === actId
                  ? { ...a, activeAlternativeId: optionId ?? undefined }
                  : a
              ),
            }
      ),
    }));
  };

  const handleSwitchRainyAlternatives = (matches: RainyAlternativeMatch[]) => {
    if (matches.length === 0) return;
    const targetTripId = activeTrip.id;
    const targetDayNumber = currentDay.dayNumber;
    const matchMap = new Map(matches.map((m) => [m.activityId, m.altId]));
    const previousStates = new Map<string, string | undefined>();
    for (const act of currentDay.activities) {
      if (matchMap.has(act.id)) {
        previousStates.set(act.id, act.activeAlternativeId);
      }
    }

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== targetDayNumber
          ? d
          : {
              ...d,
              activities: d.activities.map((a) => {
                const nextAltId = matchMap.get(a.id);
                return nextAltId ? { ...a, activeAlternativeId: nextAltId } : a;
              }),
            }
      ),
    }));

    showToast(`已将 ${matches.length} 个活动切至雨天备选`, 'success', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            days: prev.days.map((d) =>
              d.dayNumber !== targetDayNumber
                ? d
                : {
                    ...d,
                    activities: d.activities.map((a) =>
                      previousStates.has(a.id)
                        ? { ...a, activeAlternativeId: previousStates.get(a.id) }
                        : a
                    ),
                  }
            ),
          }));
          showToast('已撤回雨天备选切换', 'success');
        },
      },
    });
  };

  const openCreateActivity = () => {
    setEditingActivityId(null);
    setActivitySheetOpen(true);
  };

  const openEditActivity = (actId: string) => {
    setEditingActivityId(actId);
    setActivitySheetOpen(true);
  };

  const closeActivitySheet = () => {
    setActivitySheetOpen(false);
    setEditingActivityId(null);
  };

  const handleSaveActivity = (
    savedActivity: Activity,
    isNew: boolean,
    targetDayNumber: number
  ) => {
    const targetTripId = activeTrip.id;
    const sourceDayNumber = currentDay.dayNumber;

    if (isNew) {
      updateTripById(targetTripId, (prev) => ({
        ...prev,
        days: prev.days.map((d) =>
          d.dayNumber !== targetDayNumber
            ? d
            : { ...d, activities: insertActivityByTime(d.activities, savedActivity) }
        ),
      }));
      closeActivitySheet();
      if (targetDayNumber !== sourceDayNumber) {
        setSelectedDayNum(targetDayNumber);
        showToast(`已添加到 Day ${targetDayNumber}`, 'success');
      } else {
        showToast('已添加行程活动', 'success');
      }
      return;
    }

    if (targetDayNumber === sourceDayNumber) {
      updateTripById(targetTripId, (prev) => ({
        ...prev,
        days: prev.days.map((d) =>
          d.dayNumber !== sourceDayNumber
            ? d
            : {
                ...d,
                activities: d.activities.map((a) =>
                  a.id === savedActivity.id ? savedActivity : a
                ),
              }
        ),
      }));
      closeActivitySheet();
      showToast('已保存活动修改', 'success');
      return;
    }

    // Cross-day move with atomic updateTripById + 4.5s Undo Toast
    const originalIndex = currentDay.activities.findIndex((a) => a.id === savedActivity.id);
    const originalActivity =
      originalIndex >= 0 ? currentDay.activities[originalIndex] : savedActivity;

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) => {
        if (d.dayNumber === sourceDayNumber) {
          return {
            ...d,
            activities: d.activities.filter((a) => a.id !== savedActivity.id),
          };
        }
        if (d.dayNumber === targetDayNumber) {
          return {
            ...d,
            activities: insertActivityByTime(
              d.activities.filter((a) => a.id !== savedActivity.id),
              savedActivity
            ),
          };
        }
        return d;
      }),
    }));

    closeActivitySheet();
    setSelectedDayNum(targetDayNumber);
    showToast(`已将「${savedActivity.title}」移至 Day ${targetDayNumber}`, 'success', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            days: prev.days.map((d) => {
              if (d.dayNumber === targetDayNumber) {
                return {
                  ...d,
                  activities: d.activities.filter((a) => a.id !== savedActivity.id),
                };
              }
              if (d.dayNumber === sourceDayNumber) {
                if (d.activities.some((a) => a.id === originalActivity.id)) return d;
                const restoreAt = Math.min(Math.max(0, originalIndex), d.activities.length);
                return {
                  ...d,
                  activities: [
                    ...d.activities.slice(0, restoreAt),
                    originalActivity,
                    ...d.activities.slice(restoreAt),
                  ],
                };
              }
              return d;
            }),
          }));
          setSelectedDayNum(sourceDayNumber);
          showToast(`已撤回至 Day ${sourceDayNumber}`, 'success');
        },
      },
    });
  };

  const handleMoveActivityToWishlist = (act: Activity) => {
    const targetTripId = activeTrip.id;
    const sourceDayNumber = currentDay.dayNumber;
    const originalIndex = currentDay.activities.findIndex((a) => a.id === act.id);
    if (originalIndex === -1) return;
    const originalActivity = currentDay.activities[originalIndex];
    const nextWishlistItem = activityToWishlistItem(originalActivity);

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== sourceDayNumber
          ? d
          : {
              ...d,
              activities: d.activities.filter((a) => a.id !== originalActivity.id),
            }
      ),
      wishlist: [nextWishlistItem, ...(prev.wishlist ?? [])],
    }));

    closeActivitySheet();
    showToast(`已将「${nextWishlistItem.title}」移入灵感池`, 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            wishlist: (prev.wishlist ?? []).filter((w) => w.id !== nextWishlistItem.id),
            days: prev.days.map((d) => {
              if (d.dayNumber !== sourceDayNumber) return d;
              if (d.activities.some((a) => a.id === originalActivity.id)) return d;
              const restoreAt = Math.min(originalIndex, d.activities.length);
              return {
                ...d,
                activities: [
                  ...d.activities.slice(0, restoreAt),
                  originalActivity,
                  ...d.activities.slice(restoreAt),
                ],
              };
            }),
          }));
          showToast(`已恢复至 Day ${sourceDayNumber}`, 'success');
        },
      },
    });
  };

  const handleSaveWishlistItem = (item: WishlistItem, isNew: boolean) => {
    const targetTripId = activeTrip.id;
    updateTripById(targetTripId, (prev) => ({
      ...prev,
      wishlist: isNew
        ? [item, ...(prev.wishlist ?? [])]
        : (prev.wishlist ?? []).map((w) => (w.id === item.id ? item : w)),
    }));
    showToast(isNew ? '已加入待定灵感池' : '已保存灵感修改', 'success');
  };

  const handleDeleteWishlistItem = (itemId: string) => {
    const targetTripId = activeTrip.id;
    const prevWishlist = activeTrip.wishlist ?? [];
    const deletedIndex = prevWishlist.findIndex((w) => w.id === itemId);
    if (deletedIndex === -1) return;
    const deletedItem = prevWishlist[deletedIndex];

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      wishlist: (prev.wishlist ?? []).filter((w) => w.id !== itemId),
    }));

    showToast(`已删除「${deletedItem.title}」`, 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => {
            const currentList = prev.wishlist ?? [];
            if (currentList.some((w) => w.id === deletedItem.id)) return prev;
            const restoreAt = Math.min(deletedIndex, currentList.length);
            return {
              ...prev,
              wishlist: [
                ...currentList.slice(0, restoreAt),
                deletedItem,
                ...currentList.slice(restoreAt),
              ],
            };
          });
          showToast('已恢复该灵感', 'success');
        },
      },
    });
  };

  const handleScheduleWishlistItem = (
    item: WishlistItem,
    targetDayNumber: number,
    time: string,
    removeFromWishlist: boolean
  ) => {
    const targetTripId = activeTrip.id;
    const prevWishlist = activeTrip.wishlist ?? [];
    const removedIndex = prevWishlist.findIndex((w) => w.id === item.id);
    const createdActivity = wishlistItemToActivity(item, time);

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== targetDayNumber
          ? d
          : {
              ...d,
              activities: insertActivityByTime(d.activities, createdActivity),
            }
      ),
      wishlist: removeFromWishlist
        ? (prev.wishlist ?? []).filter((w) => w.id !== item.id)
        : prev.wishlist,
    }));

    setSelectedDayNum(targetDayNumber);
    setWishlistSheetOpen(false);
    showToast(`已排入 Day ${targetDayNumber}`, 'success', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => {
            const nextDays = prev.days.map((d) =>
              d.dayNumber !== targetDayNumber
                ? d
                : {
                    ...d,
                    activities: d.activities.filter((a) => a.id !== createdActivity.id),
                  }
            );
            let nextWishlist = prev.wishlist ?? [];
            if (
              removeFromWishlist &&
              removedIndex >= 0 &&
              !nextWishlist.some((w) => w.id === item.id)
            ) {
              const restoreAt = Math.min(removedIndex, nextWishlist.length);
              nextWishlist = [
                ...nextWishlist.slice(0, restoreAt),
                item,
                ...nextWishlist.slice(restoreAt),
              ];
            }
            return {
              ...prev,
              days: nextDays,
              wishlist: nextWishlist,
            };
          });
          showToast('已撤销排入', 'success');
        },
      },
    });
  };

  const handleMoveActivity = (direction: 'up' | 'down') => {
    if (!editingActivityId) return;
    const targetDayNumber = currentDay.dayNumber;
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) => {
        if (d.dayNumber !== targetDayNumber) return d;
        const idx = d.activities.findIndex((a) => a.id === editingActivityId);
        if (idx === -1) return d;
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= d.activities.length) return d;
        const nextActivities = [...d.activities];
        [nextActivities[idx], nextActivities[swapIdx]] = [
          nextActivities[swapIdx],
          nextActivities[idx],
        ];
        return { ...d, activities: nextActivities };
      }),
    }));
  };

  const handleDeleteActivity = (actId: string) => {
    const targetTripId = activeTrip.id;
    const targetDayNumber = currentDay.dayNumber;
    const deletedIndex = currentDay.activities.findIndex((a) => a.id === actId);
    if (deletedIndex === -1) return;
    const deletedActivity = currentDay.activities[deletedIndex];

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== targetDayNumber
          ? d
          : {
              ...d,
              activities: d.activities.filter((a) => a.id !== actId),
            }
      ),
    }));

    closeActivitySheet();
    showToast(`已删除「${deletedActivity.title}」`, 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            days: prev.days.map((d) => {
              if (d.dayNumber !== targetDayNumber) return d;
              if (d.activities.some((a) => a.id === deletedActivity.id)) return d;
              const restoreAt = Math.min(deletedIndex, d.activities.length);
              return {
                ...d,
                activities: [
                  ...d.activities.slice(0, restoreAt),
                  deletedActivity,
                  ...d.activities.slice(restoreAt),
                ],
              };
            }),
          }));
          showToast('已恢复该活动', 'success');
        },
      },
    });
  };

  const toggleCarryItem = (itemId: string) => {
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== currentDay.dayNumber
          ? d
          : {
              ...d,
              dailyCarry: d.dailyCarry.map((c) =>
                c.id === itemId ? { ...c, checked: !c.checked } : c
              ),
            }
      ),
    }));
  };

  const handleAddCarry = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = carryText.trim();
    if (!trimmed) return;
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== currentDay.dayNumber
          ? d
          : {
              ...d,
              dailyCarry: [
                ...d.dailyCarry,
                { id: generateId('carry'), group: carryGroup, text: trimmed, checked: false },
              ],
            }
      ),
    }));
    setCarryText('');
    setAddingCarry(false);
    showToast('已加入今日随身包', 'success');
  };

  const handleAddJournal = (e: React.FormEvent) => {
    e.preventDefault();
    const content = journalContent.trim();
    if (!content) return;
    updateActiveTrip((prev) => ({
      ...prev,
      journal: [
        {
          id: generateId('jrn'),
          date: currentDay.date,
          dayNumber: currentDay.dayNumber,
          title: journalTitle.trim() || undefined,
          content,
          rating: journalRating,
          createdAt: new Date().toISOString(),
        },
        ...prev.journal,
      ],
    }));
    setJournalTitle('');
    setJournalContent('');
    setJournalRating(5);
    setShowJournalForm(false);
    showToast('已保存今日随手记', 'success');
  };

  const openCreateMeal = () => {
    setEditingMealId(null);
    setMealSheetOpen(true);
  };

  const openEditMeal = (mealId: string) => {
    setEditingMealId(mealId);
    setMealSheetOpen(true);
  };

  const closeMealSheet = () => {
    setMealSheetOpen(false);
    setEditingMealId(null);
  };

  const handleSaveMeal = (savedMeal: TripMeal, isNew: boolean) => {
    const targetDayNumber = currentDay.dayNumber;
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) => {
        if (d.dayNumber !== targetDayNumber) return d;
        return {
          ...d,
          meals: isNew
            ? [...d.meals, savedMeal]
            : d.meals.map((m) => (m.id === savedMeal.id ? savedMeal : m)),
        };
      }),
    }));
    closeMealSheet();
    showToast(isNew ? '已添加到今日餐饮' : '已保存餐饮修改', 'success');
  };

  const handleDeleteMeal = (mealId: string) => {
    const targetTripId = activeTrip.id;
    const targetDayNumber = currentDay.dayNumber;
    const deletedIndex = currentDay.meals.findIndex((m) => m.id === mealId);
    if (deletedIndex === -1) return;
    const deletedMeal = currentDay.meals[deletedIndex];

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== targetDayNumber
          ? d
          : {
              ...d,
              meals: d.meals.filter((m) => m.id !== mealId),
            }
      ),
    }));

    closeMealSheet();
    showToast(`已删除「${deletedMeal.title}」`, 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            days: prev.days.map((d) => {
              if (d.dayNumber !== targetDayNumber) return d;
              if (d.meals.some((m) => m.id === deletedMeal.id)) return d;
              const restoreAt = Math.min(deletedIndex, d.meals.length);
              return {
                ...d,
                meals: [
                  ...d.meals.slice(0, restoreAt),
                  deletedMeal,
                  ...d.meals.slice(restoreAt),
                ],
              };
            }),
          }));
          showToast('已恢复该餐饮', 'success');
        },
      },
    });
  };

  const handlePromoteMealOption = (mealId: string, optionIdx: number) => {
    const targetTripId = activeTrip.id;
    const targetDayNumber = currentDay.dayNumber;
    const prevMeal = currentDay.meals.find((m) => m.id === mealId);
    if (!prevMeal || !prevMeal.options || !prevMeal.options[optionIdx]) return;

    const chosenOpt = prevMeal.options[optionIdx];
    const baseDemotedDesc =
      prevMeal.notes?.trim() || prevMeal.address?.trim() || '原主选餐厅';
    const prevCode = prevMeal.confirmationCode?.trim();
    const demotedDesc =
      prevMeal.status === 'confirmed' && prevCode
        ? baseDemotedDesc.includes(prevCode)
          ? baseDemotedDesc
          : `${baseDemotedDesc}（原确认号：${prevCode}）`
        : baseDemotedDesc;

    const demotedOption = {
      name: prevMeal.title,
      description: demotedDesc,
      mapQuery: prevMeal.mapQuery,
      priceRange: prevMeal.priceRange,
    };

    const nextOptions = prevMeal.options.map((opt, idx) =>
      idx === optionIdx ? demotedOption : opt
    );

    const nextStatus =
      prevMeal.status === 'alternative' || prevMeal.status === 'confirmed'
        ? 'recommended'
        : prevMeal.status;

    const nextMeal: TripMeal = {
      ...prevMeal,
      title: chosenOpt.name,
      status: nextStatus,
      confirmationCode:
        prevMeal.status === 'confirmed' ? undefined : prevMeal.confirmationCode,
      notes: chosenOpt.description?.trim() || undefined,
      mapQuery: chosenOpt.mapQuery?.trim() || chosenOpt.name,
      priceRange: chosenOpt.priceRange?.trim() || undefined,
      options: nextOptions,
    };

    updateTripById(targetTripId, (prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.dayNumber !== targetDayNumber
          ? d
          : {
              ...d,
              meals: d.meals.map((m) => (m.id === mealId ? nextMeal : m)),
            }
      ),
    }));

    showToast(`已将「${chosenOpt.name}」设为正餐`, 'success', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => ({
            ...prev,
            days: prev.days.map((d) =>
              d.dayNumber !== targetDayNumber
                ? d
                : {
                    ...d,
                    meals: d.meals.map((m) => (m.id === mealId ? prevMeal : m)),
                  }
            ),
          }));
          showToast('已恢复原主选餐厅', 'success');
        },
      },
    });
  };

  const carryCheckedCount = currentDay.dailyCarry.filter((c) => c.checked).length;
  const completedActsCount = currentDay.activities.filter((a) => a.completed).length;
  const timelineItems = buildDayTimelineItems(currentDay);
  const projectedMealsCount = timelineItems.filter((item) => item.kind === 'meal').length;
  const isTripActiveForNextUp = phase.kind !== 'archived' && phase.kind !== 'after';
  const nextUpCandidates = timelineItems.map((item) =>
    item.kind === 'activity'
      ? {
          id: `act:${item.activity.id}`,
          time: item.activity.time,
          endTime: item.activity.endTime,
          completed: item.activity.completed,
        }
      : {
          id: `meal:${item.meal.id}`,
          time: item.meal.time ?? '',
          endTime: undefined,
          completed: false,
        }
  );
  const nextUpKey = isTripActiveForNextUp
    ? findNextUpActivityId(
        currentDay.date,
        nextUpCandidates,
        activeTrip.timezone,
        nowTick
      )
    : null;
  const nextUpActivityId =
    nextUpKey && nextUpKey.startsWith('act:') ? nextUpKey.slice(4) : null;
  const nextUpMealId =
    nextUpKey && nextUpKey.startsWith('meal:') ? nextUpKey.slice(5) : null;
  const nextUpActivity = nextUpActivityId
    ? currentDay.activities.find((a) => a.id === nextUpActivityId) ?? null
    : null;
  const nextUpView = nextUpActivity ? resolveActivityView(nextUpActivity) : null;
  const nextUpMeal = nextUpMealId
    ? currentDay.meals.find((m) => m.id === nextUpMealId) ?? null
    : null;
  const nextUpMealVisual = nextUpMeal ? resolveMealVisual(nextUpMeal.type) : null;
  const nextUpCardCountdown = nextUpActivity
    ? getNextActivityCountdown(
        currentDay.date,
        nextUpActivity.time,
        nextUpActivity.endTime,
        activeTrip.timezone,
        nowTick
      )
    : nextUpMeal && nextUpMeal.time
      ? getNextActivityCountdown(
          currentDay.date,
          nextUpMeal.time,
          undefined,
          activeTrip.timezone,
          nowTick
        )
      : null;
  const nextUpMapTarget = nextUpView
    ? nextUpView.mapQuery || nextUpView.location
    : nextUpMeal
      ? (nextUpMeal.mapQuery || nextUpMeal.address)?.trim() || undefined
      : undefined;
  const nextUpCopyKey =
    nextUpActivity && nextUpView
      ? `nextup-code-${nextUpActivity.id}-${nextUpView.activeOptionId ?? 'primary'}`
      : nextUpMeal
        ? `nextup-meal-code-${nextUpMeal.id}`
        : '';
  const nextUpCopied = nextUpCopyKey ? isCopied(nextUpCopyKey) : false;
  const editingActivityIndex = editingActivityId
    ? currentDay.activities.findIndex((a) => a.id === editingActivityId)
    : -1;
  const editingActivity =
    editingActivityIndex >= 0 ? currentDay.activities[editingActivityIndex] : null;
  const editingMeal = editingMealId
    ? currentDay.meals.find((m) => m.id === editingMealId) ?? null
    : null;
  const wishlistItems = activeTrip.wishlist ?? [];
  const daySummaries = activeTrip.days.map((d) => ({
    dayNumber: d.dayNumber,
    date: d.date,
    weekday: d.weekday,
    title: d.title,
  }));
  const dayRouteStops = collectDayRouteStops(currentDay, dayHotel, false);

  const quickAnchors: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'itinerary-sec-timeline',
      label: `时间轴 ${completedActsCount}/${currentDay.activities.length}`,
      icon: Clock,
    },
    {
      id: 'itinerary-sec-carry',
      label: `随身包 ${carryCheckedCount}/${currentDay.dailyCarry.length}`,
      icon: Backpack,
    },
    { id: 'itinerary-sec-meals', label: `餐饮 ${currentDay.meals.length}`, icon: Utensils },
    ...(dayHotel ? [{ id: 'itinerary-sec-hotel', label: '当晚酒店', icon: BedDouble }] : []),
    { id: 'itinerary-sec-journal', label: `随手记 ${dayJournals.length}`, icon: NotebookPen },
  ];

  const currentPaceVisual = resolvePaceVisual(currentDay.pace);
  const CurrentPaceIcon = currentPaceVisual.icon;

  return (
    <div className="w-full">
      {/* Normal-Flow Top Hero Header (Scrolls away to free vertical viewport) */}
      <header className="safe-top px-4 pb-2">
        {isVibrant ? (
          <div className="relative overflow-hidden rounded-3xl hero-gradient text-white p-3.5 shadow-md">
            {/* Offline decorative topographic / wave SVG */}
            <svg
              aria-hidden="true"
              viewBox="0 0 360 170"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.14]"
            >
              <path
                d="M-20 128 C 52 94, 118 148, 198 110 C 266 78, 316 116, 382 88"
                fill="none"
                stroke="white"
                strokeWidth="1.6"
              />
              <path
                d="M-20 152 C 62 120, 128 164, 214 130 C 280 102, 326 138, 384 114"
                fill="none"
                stroke="white"
                strokeWidth="1.3"
              />
              <path
                d="M-16 42 C 74 14, 152 68, 246 30 C 296 10, 336 32, 380 18"
                fill="none"
                stroke="white"
                strokeWidth="1.2"
              />
              <circle cx="314" cy="34" r="46" fill="none" stroke="white" strokeWidth="1.2" />
              <circle cx="314" cy="34" r="24" fill="none" stroke="white" strokeWidth="1" />
            </svg>

            {/* Trip title & compact icon buttons (observed sentinel for compact sticky title) */}
            <div ref={titleSentinelRef} className="relative z-10 flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h1 className="text-[19px] font-bold tracking-tight text-white leading-snug line-clamp-2">
                  {activeTrip.title}
                  {activeTrip.isDemo && (
                    <span className="inline-flex align-middle ml-1.5 text-xs font-semibold px-2 py-0.5 rounded-full bg-white/20 text-white border border-white/25 leading-none">
                      示例
                    </span>
                  )}
                </h1>
                <p className="text-xs text-white/90 mt-1 leading-snug tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>{activeTrip.destination}</span>
                  <span aria-hidden="true" className="opacity-65">·</span>
                  <span className="whitespace-nowrap">
                    {activeTrip.startDate} 至 {activeTrip.endDate}
                  </span>
                </p>
              </div>
              <div className="shrink-0 flex items-center gap-1.5">
                <button
                  type="button"
                  id="itinerary-hero-search-btn"
                  onClick={openSearch}
                  aria-label="全局搜索"
                  title="全局搜索"
                  className="shrink-0 min-w-[44px] min-h-[44px] rounded-2xl bg-white/18 hover:bg-white/25 text-white border border-white/25 flex items-center justify-center transition-colors active:scale-[0.98]"
                >
                  <Search className="w-4 h-4 text-white" />
                </button>
                {activeTrip.overview && (
                  <button
                    type="button"
                    id="itinerary-hero-overview-btn"
                    onClick={() => setShowOverview((v) => !v)}
                    aria-expanded={showOverview}
                    aria-label={showOverview ? '收起行程总览' : '查看行程总览'}
                    title="行程总览"
                    className={`shrink-0 min-w-[44px] min-h-[44px] rounded-2xl border flex items-center justify-center transition-colors active:scale-[0.98] ${
                      showOverview
                        ? 'bg-white text-[#14181F] border-white'
                        : 'bg-white/18 hover:bg-white/25 text-white border-white/25'
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Dual Timezone Clock Capsule */}
            {dualClock && (
              <div className="relative z-10 mt-2 flex">
                <div
                  className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2.5 py-0.5 rounded-full bg-white/16 border border-white/22 text-xs font-medium text-white tabular-nums"
                  aria-label="目的地与家乡实时时钟"
                >
                  <Clock className="w-3.5 h-3.5 shrink-0 text-white/90" />
                  {dualClock.hasDiff && dualClock.home ? (
                    <>
                      <span>当地 {dualClock.dest.timeStr}</span>
                      <span className="text-white/60">·</span>
                      <span>
                        家乡 {dualClock.home.timeStr} ({dualClock.diffHoursLabel}
                        {dualClock.homeDayDeltaLabel ? ` ${dualClock.homeDayDeltaLabel}` : ''})
                      </span>
                    </>
                  ) : (
                    <span>当地时间 {dualClock.dest.timeStr}</span>
                  )}
                </div>
              </div>
            )}

            {/* Trip Phase Status Banner (Frosted White Capsule) */}
            <div className="relative z-10 mt-2">
              {phase.kind === 'before' && (
                <button
                  type="button"
                  onClick={jumpToPreTripChecklist}
                  className="w-full min-h-[44px] px-3 py-2 rounded-2xl bg-white/18 text-white border border-white/25 flex items-center justify-between gap-2 text-left active:bg-white/25 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Clock className="w-4 h-4 shrink-0 text-white" />
                    <span className="text-xs font-semibold truncate tabular-nums">
                      距离出发还有 {phase.daysUntil} 天 · 点击核对行前待办
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0 text-white/90" />
                </button>
              )}
              {phase.kind === 'during' && (
                <div className="w-full px-3 py-2 rounded-2xl bg-white/18 text-white border border-white/25 flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-300 ring-2 ring-white/35 shrink-0" />
                    <span className="truncate">旅途进行中 · 当前为 Day {phase.dayNumber}</span>
                  </span>
                  <span className="tabular-nums text-white/85 shrink-0">{activeTrip.timezone}</span>
                </div>
              )}
              {(phase.kind === 'after' || phase.kind === 'archived') && (
                <div className="w-full px-3 py-2 rounded-2xl bg-white/15 text-white/95 border border-white/20 flex items-center justify-between text-xs font-medium">
                  <span className="flex items-center gap-1.5">
                    <Archive className="w-3.5 h-3.5 shrink-0" />
                    {phase.kind === 'archived' ? '已归档行程 · 随时回看回忆与票据' : '行程已圆满结束 · 可在行程库归档'}
                  </span>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Minimal Mode Clean Header */}
            <div ref={titleSentinelRef} className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h1 className="text-[19px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6] leading-snug line-clamp-2">
                  {activeTrip.title}
                  {activeTrip.isDemo && (
                    <span className="inline-flex align-middle ml-1.5 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] leading-none">
                      示例
                    </span>
                  )}
                </h1>
                <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-1 leading-snug tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>{activeTrip.destination}</span>
                  <span aria-hidden="true">·</span>
                  <span className="whitespace-nowrap">
                    {activeTrip.startDate} 至 {activeTrip.endDate}
                  </span>
                </p>
              </div>
              <div className="shrink-0 flex items-center gap-1.5">
                <button
                  type="button"
                  id="itinerary-hero-search-btn"
                  onClick={openSearch}
                  aria-label="全局搜索"
                  title="全局搜索"
                  className="shrink-0 min-w-[44px] min-h-[44px] rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6] flex items-center justify-center active:opacity-75"
                >
                  <Search className="w-4 h-4 text-[var(--accent-text)]" />
                </button>
                {activeTrip.overview && (
                  <button
                    type="button"
                    id="itinerary-hero-overview-btn"
                    onClick={() => setShowOverview((v) => !v)}
                    aria-expanded={showOverview}
                    aria-label={showOverview ? '收起行程总览' : '查看行程总览'}
                    title="行程总览"
                    className={`shrink-0 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors ${
                      showOverview
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-black/[0.045] dark:bg-white/[0.08] text-[var(--accent-text)]'
                    }`}
                  >
                    <Sparkles className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Dual Timezone Clock Capsule (Minimal Mode) */}
            {dualClock && (
              <div className="mt-1.5 flex">
                <div
                  className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2.5 py-0.5 rounded-full bg-black/[0.045] dark:bg-white/[0.07] border border-black/[0.06] dark:border-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] tabular-nums"
                  aria-label="目的地与家乡实时时钟"
                >
                  <Clock className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                  {dualClock.hasDiff && dualClock.home ? (
                    <>
                      <span>当地 {dualClock.dest.timeStr}</span>
                      <span className="text-[#5B6472] dark:text-[#9CA3AF]">·</span>
                      <span>
                        家乡 {dualClock.home.timeStr} ({dualClock.diffHoursLabel}
                        {dualClock.homeDayDeltaLabel ? ` ${dualClock.homeDayDeltaLabel}` : ''})
                      </span>
                    </>
                  ) : (
                    <span>当地时间 {dualClock.dest.timeStr}</span>
                  )}
                </div>
              </div>
            )}

            {/* Trip Phase Status Banner */}
            <div className="mt-2">
              {phase.kind === 'before' && (
                <button
                  type="button"
                  onClick={jumpToPreTripChecklist}
                  className="w-full min-h-[44px] px-3 py-2 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-between gap-2 text-left active:opacity-80"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span className="text-xs font-semibold truncate tabular-nums">
                      距离出发还有 {phase.daysUntil} 天 · 点击核对行前待办
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              )}
              {phase.kind === 'during' && (
                <div className="w-full px-3 py-2 rounded-2xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    <span className="truncate">旅途进行中 · 当前为 Day {phase.dayNumber}</span>
                  </span>
                  <span className="tabular-nums opacity-80 shrink-0">{activeTrip.timezone}</span>
                </div>
              )}
              {(phase.kind === 'after' || phase.kind === 'archived') && (
                <div className="w-full px-3 py-2 rounded-2xl bg-stone-500/12 text-stone-700 dark:text-stone-300 flex items-center justify-between text-xs font-medium">
                  <span className="flex items-center gap-1.5">
                    <Archive className="w-3.5 h-3.5 shrink-0" />
                    {phase.kind === 'archived' ? '已归档行程 · 随时回看回忆与票据' : '行程已圆满结束 · 可在行程库归档'}
                  </span>
                </div>
              )}
            </div>
          </>
        )}

        {/* Collapsible Overview */}
        {showOverview && activeTrip.overview && (
          <div className="mt-2 p-3 rounded-2xl surface-card text-[13px] space-y-1.5 leading-relaxed">
            {activeTrip.overview.strategy && (
              <p className="text-[#14181F] dark:text-[#F3F4F6]">
                <span className="font-semibold text-[var(--accent-text)]">核心策略：</span>
                {activeTrip.overview.strategy}
              </p>
            )}
            {activeTrip.overview.pacingNote && (
              <p className="text-[#5B6472] dark:text-[#9CA3AF]">
                <span className="font-semibold text-[#14181F] dark:text-[#F3F4F6]">节奏安排：</span>
                {activeTrip.overview.pacingNote}
              </p>
            )}
            {activeTrip.overview.highlights && activeTrip.overview.highlights.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {activeTrip.overview.highlights.map((h) => (
                  <span
                    key={h}
                    className="px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-xs text-[#14181F] dark:text-[#E5E7EB]"
                  >
                    {h}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </header>

      {/* Slim Sticky Day Capsule Bar (Opaque canvas below standalone-top-shield) */}
      <div
        ref={stickyBarRef}
        className="sticky sticky-below-shield z-30 top-header-bar border-b border-black/[0.06] dark:border-white/[0.07]"
      >
        {showCompactTitle && (
          <div className="w-full min-h-[44px] pl-4 pr-2 py-0.5 flex items-center justify-between gap-1 border-b border-black/[0.04] dark:border-white/[0.06]">
            <button
              type="button"
              onClick={scrollToTop}
              aria-label="回到行程顶部"
              className="min-w-0 flex-1 min-h-[44px] flex items-center justify-between gap-2 text-left active:opacity-75"
            >
              <span className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] truncate">
                {activeTrip.title}
              </span>
              <span className="shrink-0 inline-flex items-center gap-1.5">
                <span className="text-xs font-bold tabular-nums px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  Day {currentDay.dayNumber}
                </span>
                <ArrowUp className="w-3.5 h-3.5 text-[#5B6472] dark:text-[#9CA3AF]" />
              </span>
            </button>
            <button
              type="button"
              id="itinerary-sticky-search-btn"
              onClick={openSearch}
              aria-label="全局搜索"
              className="shrink-0 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--accent-text)] active:bg-black/5 dark:active:bg-white/10"
            >
              <Search className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Horizontal Scrollable Day Capsules */}
        <div className="px-4 py-1.5 flex gap-1.5 overflow-x-auto no-scrollbar">
          {activeTrip.days.map((day) => {
            const isSelected = day.dayNumber === currentDay.dayNumber;
            const paceStyle = PACE_STYLE[day.pace];
            const paceVisual = resolvePaceVisual(day.pace);
            const PaceIcon = paceVisual.icon;
            return (
              <button
                key={day.dayNumber}
                ref={(el) => {
                  dayPillRefs.current[day.dayNumber] = el;
                }}
                id={`day-pill-${day.dayNumber}`}
                type="button"
                onClick={() => handleSelectDay(day.dayNumber)}
                className={`shrink-0 min-h-[46px] px-3 py-1.5 rounded-2xl border text-left transition-all ${
                  isSelected
                    ? `${isVibrant ? paceStyle.vibrantActiveBg : paceStyle.activeBg} shadow-sm`
                    : 'bg-white/90 dark:bg-[#161A22] border-black/[0.08] dark:border-white/[0.09] text-[#14181F] dark:text-[#F3F4F6]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : paceStyle.dot}`}
                  />
                  <span className="text-xs font-bold tabular-nums">D{day.dayNumber}</span>
                  <span
                    className={`inline-flex items-center gap-0.5 text-xs ${
                      isSelected ? 'text-white/90' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <PaceIcon className="w-3 h-3 shrink-0" />
                    {paceVisual.label}
                  </span>
                </div>
                <div
                  className={`text-xs mt-0.5 tabular-nums ${
                    isSelected ? 'text-white/90' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                  }`}
                >
                  {day.date.slice(5)} {day.weekday}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Single-Page Panorama */}
      <div className="px-4 pt-3 space-y-4">
        {/* Pinned Next-Up Focus Card (Only rendered on today's active itinerary when an activity is live/upcoming) */}
        {nextUpActivity && nextUpView && (
          <section
            id="itinerary-next-up-card"
            aria-label="下一站快捷卡"
            className="surface-card rounded-2xl p-3.5 border border-[var(--accent)]/30 space-y-2.5 shadow-sm"
            style={{
              backgroundImage: isVibrant
                ? 'linear-gradient(135deg, var(--accent-tint) 0%, transparent 65%)'
                : undefined,
            }}
          >
            <button
              type="button"
              onClick={() => scrollToActivityCard(nextUpActivity.id)}
              className="w-full text-left space-y-1 active:opacity-80 transition-opacity"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25">
                    下一站
                  </span>
                  <span className="text-xs font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                    {nextUpActivity.time}
                    {nextUpActivity.endTime ? `–${nextUpActivity.endTime}` : ''}
                  </span>
                  {nextUpCardCountdown && (
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${COUNTDOWN_TONE_CLS[nextUpCardCountdown.tone]}`}
                    >
                      {nextUpCardCountdown.tone === 'live' && (
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-current opacity-90"
                        />
                      )}
                      {nextUpCardCountdown.label}
                    </span>
                  )}
                </div>
                <span className="shrink-0 inline-flex items-center gap-0.5 text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                  定位
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </div>
              <h3 className="text-[15px] font-bold leading-snug text-[#14181F] dark:text-[#F3F4F6]">
                {nextUpView.title}
              </h3>
              {nextUpView.location && (
                <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1 truncate">
                  <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                  <span className="truncate">{nextUpView.location}</span>
                </p>
              )}
            </button>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {nextUpMapTarget ? (
                <a
                  href={buildMapUrl(nextUpMapTarget, preferences.mapApp)}
                  target={preferences.mapApp === 'google' ? '_blank' : undefined}
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  一键导航
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => scrollToActivityCard(nextUpActivity.id)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                >
                  查看时间轴详情
                </button>
              )}
              {nextUpView.confirmationCode && (
                <button
                  type="button"
                  onClick={() =>
                    void copyWithFeedback(nextUpCopyKey, nextUpView.confirmationCode!, '确认码')
                  }
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-colors ${
                    nextUpCopied
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6]'
                  }`}
                >
                  {nextUpCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                      {nextUpView.confirmationCode}
                    </>
                  )}
                </button>
              )}
              {nextUpMapTarget && (
                <button
                  type="button"
                  onClick={() => scrollToActivityCard(nextUpActivity.id)}
                  className="min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] inline-flex items-center gap-1 ml-auto"
                >
                  跳到卡片
                </button>
              )}
            </div>
          </section>
        )}

        {nextUpMeal && nextUpMealVisual && (() => {
          const NextUpMealIcon = nextUpMealVisual.icon;
          return (
            <section
              id="itinerary-next-up-card"
              aria-label="下一站快捷卡"
              className="surface-card rounded-2xl p-3.5 border border-[var(--accent)]/30 space-y-2.5 shadow-sm"
              style={{
                backgroundImage: isVibrant
                  ? 'linear-gradient(135deg, var(--accent-tint) 0%, transparent 65%)'
                  : undefined,
              }}
            >
              <button
                type="button"
                onClick={() => scrollToMealCard(nextUpMeal.id)}
                className="w-full text-left space-y-1 active:opacity-80 transition-opacity"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span className="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25">
                      下一站
                    </span>
                    {nextUpMeal.time && (
                      <span className="text-xs font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                        {nextUpMeal.time}
                      </span>
                    )}
                    {nextUpCardCountdown && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${COUNTDOWN_TONE_CLS[nextUpCardCountdown.tone]}`}
                      >
                        {nextUpCardCountdown.tone === 'live' && (
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-current opacity-90"
                          />
                        )}
                        {nextUpCardCountdown.label}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${nextUpMealVisual.pillCls}`}
                    >
                      <NextUpMealIcon className="w-3 h-3 shrink-0" />
                      {nextUpMealVisual.label}
                    </span>
                  </div>
                  <span className="shrink-0 inline-flex items-center gap-0.5 text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                    定位
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </div>
                <h3 className="text-[15px] font-bold leading-snug text-[#14181F] dark:text-[#F3F4F6]">
                  {nextUpMeal.title}
                </h3>
                {nextUpMeal.address && (
                  <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1 truncate">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                    <span className="truncate">{nextUpMeal.address}</span>
                  </p>
                )}
              </button>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {nextUpMapTarget ? (
                  <a
                    href={buildMapUrl(nextUpMapTarget, preferences.mapApp)}
                    target={preferences.mapApp === 'google' ? '_blank' : undefined}
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    一键导航
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => scrollToMealCard(nextUpMeal.id)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                  >
                    查看餐饮
                  </button>
                )}
                {nextUpMeal.confirmationCode && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyWithFeedback(nextUpCopyKey, nextUpMeal.confirmationCode!, '确认码')
                    }
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-colors ${
                      nextUpCopied
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6]'
                    }`}
                  >
                    {nextUpCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                        {nextUpMeal.confirmationCode}
                      </>
                    )}
                  </button>
                )}
                {nextUpMapTarget && (
                  <button
                    type="button"
                    onClick={() => scrollToMealCard(nextUpMeal.id)}
                    className="min-h-[44px] px-3 rounded-xl bg-black/[0.045] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] inline-flex items-center gap-1 ml-auto"
                  >
                    查看餐饮
                  </button>
                )}
              </div>
            </section>
          );
        })()}

        {/* Day Title Header + In-Page Quick Anchor Pills */}
        <div ref={dayContentTopRef} className="itinerary-anchor-target space-y-1.5">
          <section className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full ${currentPaceVisual.pillCls}`}
              >
                <CurrentPaceIcon className="w-3.5 h-3.5 shrink-0" />
                Day {currentDay.dayNumber} · {currentPaceVisual.label}日
              </span>
              {currentDay.departTimeLabel && (
                <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1 tabular-nums">
                  <Clock className="w-3.5 h-3.5" />
                  {currentDay.departTimeLabel}
                </span>
              )}
            </div>
            <h2 className="text-[18px] font-bold tracking-tight leading-snug text-[#14181F] dark:text-[#F3F4F6]">
              {currentDay.title}
            </h2>
            {currentDay.subtitle && (
              <p className="text-[13px] leading-snug text-[#5B6472] dark:text-[#9CA3AF]">
                {currentDay.subtitle}
              </p>
            )}
          </section>

          {/* Compact In-Page Quick Anchor Bar (44px vertical tap target) */}
          <nav
            aria-label="当日模块快捷跳转"
            className="-mx-4 px-4 -my-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
            {quickAnchors.map((anchor) => {
              const AnchorIcon = anchor.icon;
              return (
                <button
                  key={anchor.id}
                  type="button"
                  onClick={() => scrollToSection(anchor.id)}
                  className="shrink-0 min-h-[44px] flex items-center active:scale-[0.97] transition-transform"
                >
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.06] dark:border-white/[0.09] text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] tabular-nums whitespace-nowrap">
                    <AnchorIcon className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                    {anchor.label}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              id="itinerary-wishlist-pill"
              onClick={() => setWishlistSheetOpen(true)}
              className="shrink-0 min-h-[44px] flex items-center active:scale-[0.97] transition-transform"
            >
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--accent-soft)] border border-[var(--accent)]/25 text-xs font-semibold text-[var(--accent-text)] tabular-nums whitespace-nowrap">
                <Bookmark className="w-3.5 h-3.5 shrink-0" />
                {wishlistItems.length > 0 ? `灵感池 ${wishlistItems.length}` : '灵感池'}
              </span>
            </button>
          </nav>
        </div>

        {/* Offline Daily Weather Strip + Rainy Plan B Linkage */}
        <WeatherStrip
          tripId={activeTrip.id}
          destination={activeTrip.destination}
          timezone={activeTrip.timezone}
          coordinates={activeTrip.coordinates}
          tripStartDate={activeTrip.startDate}
          tripEndDate={activeTrip.endDate}
          dayDate={currentDay.date}
          dayActivities={currentDay.activities}
          onSwitchRainyAlternatives={handleSwitchRainyAlternatives}
          onLocateActivity={scrollToActivityCard}
          onNotify={(msg, tone) => showToast(msg, tone)}
        />

        {/* Collapsible Day Alerts (Default 1-row bar to save first-screen viewport) */}
        {currentDay.alerts && currentDay.alerts.length > 0 && (() => {
          const hasCritical = currentDay.alerts.some((a) => a.level === 'critical');
          const HeaderIcon = hasCritical ? ShieldAlert : AlertTriangle;
          const barToneCls = hasCritical
            ? 'bg-rose-500/[0.08] border-rose-500/25 text-rose-900 dark:text-rose-200'
            : 'bg-amber-500/[0.09] border-amber-500/25 text-amber-950 dark:text-amber-200';
          const barIconCls = hasCritical
            ? 'text-rose-600 dark:text-rose-400'
            : 'text-amber-600 dark:text-amber-400';

          return (
            <section aria-label="当日重要提醒" className="space-y-2">
              <button
                id="day-alerts-toggle"
                type="button"
                aria-expanded={alertsExpanded}
                onClick={() => setAlertsExpanded((v) => !v)}
                className={`w-full min-h-[44px] px-3.5 py-2 rounded-2xl border flex items-center gap-2 text-left transition-colors active:opacity-85 ${barToneCls}`}
              >
                <HeaderIcon className={`w-4 h-4 shrink-0 ${barIconCls}`} />
                <span className="shrink-0 text-xs font-bold tabular-nums">
                  当日 {currentDay.alerts.length} 条提醒
                </span>
                <span className="min-w-0 flex-1 truncate text-xs opacity-85">
                  · {currentDay.alerts[0].title}
                </span>
                <span className="shrink-0 inline-flex items-center gap-0.5 text-xs font-semibold">
                  {alertsExpanded ? '收起' : '展开'}
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-200 ${
                      alertsExpanded ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>

              {alertsExpanded && (
                <div className="space-y-2">
                  {currentDay.alerts.map((alert) => {
                    const isCritical = alert.level === 'critical';
                    const isWarning = alert.level === 'warning';
                    const Icon = isCritical ? ShieldAlert : isWarning ? AlertTriangle : Info;
                    const styleCls = isCritical
                      ? 'bg-rose-500/10 border-rose-500/25 text-rose-900 dark:text-rose-200'
                      : isWarning
                        ? 'bg-amber-500/10 border-amber-500/25 text-amber-950 dark:text-amber-200'
                        : 'bg-sky-500/10 border-sky-500/25 text-sky-950 dark:text-sky-200';
                    const iconCls = isCritical
                      ? 'text-rose-600 dark:text-rose-400'
                      : isWarning
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-sky-600 dark:text-sky-400';

                    return (
                      <div key={alert.id} className={`p-3.5 rounded-2xl border ${styleCls}`}>
                        <div className="flex items-start gap-2.5">
                          <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconCls}`} />
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-[13px] font-semibold leading-snug">{alert.title}</p>
                            <p className="text-[13px] opacity-85 leading-relaxed">{alert.body}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })()}

        {/* Interactive Visual Timeline */}
        <section
          id="itinerary-sec-timeline"
          aria-label="当日时间轴"
          className="itinerary-anchor-target space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] whitespace-nowrap">
                行程时间轴
              </h3>
              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums whitespace-nowrap">
                已完成 {completedActsCount}/{currentDay.activities.length}
                {projectedMealsCount > 0 ? ` · 含 ${projectedMealsCount} 餐` : ''}
              </span>
            </div>
            <div className="shrink-0 flex items-center gap-1.5">
              {dayRouteStops.length >= 2 && (
                <button
                  type="button"
                  id="itinerary-day-route-btn"
                  onClick={() => setRouteSheetOpen(true)}
                  className="shrink-0 min-h-[44px] px-2.5 rounded-xl text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] border border-[var(--accent)]/25 flex items-center gap-1 active:scale-[0.98] transition-transform whitespace-nowrap"
                >
                  <Route className="w-3.5 h-3.5 shrink-0" />
                  今日路线
                </button>
              )}
              <button
                type="button"
                onClick={openCreateActivity}
                className="shrink-0 min-h-[44px] px-2.5 rounded-xl text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] flex items-center gap-1 active:scale-[0.98] transition-transform whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                添加活动
              </button>
            </div>
          </div>

          {timelineItems.length === 0 ? (
            <div className="surface-card rounded-2xl p-6 text-center space-y-3">
              <p className="text-sm font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                这一天还没有安排活动
              </p>
              <button
                type="button"
                onClick={openCreateActivity}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <Plus className="w-4 h-4" />
                添加第一条活动
              </button>
            </div>
          ) : (
          <div className="space-y-3">
            {timelineItems.map((item) => {
              if (item.kind === 'meal') {
                const meal = item.meal;
                const mealVisual = resolveMealVisual(meal.type);
                const MealIcon = mealVisual.icon;
                const isNextUpMeal = meal.id === nextUpMealId;
                const nextUpMealCountdown =
                  isNextUpMeal && meal.time
                    ? getNextActivityCountdown(
                        currentDay.date,
                        meal.time,
                        undefined,
                        activeTrip.timezone,
                        nowTick
                      )
                    : null;
                const mealCopyKey = `timeline-meal-code-${meal.id}`;
                const mealCopied = isCopied(mealCopyKey);
                const mapTarget = (meal.mapQuery || meal.address)?.trim() || undefined;
                const statusLabel =
                  meal.status === 'confirmed'
                    ? '已预订'
                    : meal.status === 'pending'
                      ? '待确认'
                      : meal.status === 'recommended'
                        ? '推荐'
                        : '备选';
                const statusCls =
                  meal.status === 'confirmed'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : meal.status === 'pending'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-stone-500/12 text-stone-600 dark:text-stone-300';
                const compactMeta = [meal.priceRange, meal.address].filter(Boolean).join(' · ');

                return (
                  <article
                    key={item.key}
                    data-timeline-meal-id={meal.id}
                    className={`relative overflow-hidden w-full surface-card rounded-2xl border border-dashed border-black/15 dark:border-white/20 transition-all ${
                      isVibrant ? 'p-3.5 pl-4' : 'p-3.5'
                    } ${
                      isNextUpMeal
                        ? isVibrant
                          ? 'ring-1.5 ring-[var(--accent)]/45 shadow-[0_8px_22px_-12px_var(--accent)]'
                          : 'ring-1 ring-[var(--accent)]/40'
                        : ''
                    }`}
                  >
                    {isVibrant && (
                      <>
                        <span
                          aria-hidden="true"
                          className={`vibrant-only absolute left-0 top-0 bottom-0 w-1 ${mealVisual.stripCls}`}
                        />
                        <span
                          aria-hidden="true"
                          className={`vibrant-only pointer-events-none absolute inset-0 ${mealVisual.tintCls}`}
                        />
                      </>
                    )}
                    <div className="relative z-10 min-w-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0 min-h-8 flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-bold tabular-nums tracking-tight text-[var(--accent-text)]">
                            {meal.time}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${mealVisual.pillCls}`}
                          >
                            <MealIcon className="w-3 h-3 shrink-0" />
                            {mealVisual.label}
                          </span>
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full ${statusCls}`}
                          >
                            {statusLabel}
                          </span>
                          {meal.partySize && (
                            <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                              {meal.partySize}人
                            </span>
                          )}
                          {isNextUpMeal && (
                            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/30">
                              下一站
                            </span>
                          )}
                          {nextUpMealCountdown && (
                            <span
                              className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${COUNTDOWN_TONE_CLS[nextUpMealCountdown.tone]}`}
                            >
                              {nextUpMealCountdown.tone === 'live' && (
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full bg-current opacity-90"
                                />
                              )}
                              {nextUpMealCountdown.label}
                            </span>
                          )}
                        </div>
                        <span
                          aria-hidden="true"
                          className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center ${mealVisual.badgeCls}`}
                        >
                          <MealIcon className="w-4 h-4" />
                        </span>
                      </div>

                      <h4 className="text-[15px] font-semibold leading-snug line-clamp-2 text-[#14181F] dark:text-[#F3F4F6]">
                        {meal.title}
                      </h4>

                      {meal.dressCode ? (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-300 truncate">
                          着装提示：{meal.dressCode}
                        </p>
                      ) : compactMeta ? (
                        <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                          {compactMeta}
                        </p>
                      ) : null}

                      <div className="flex items-center justify-between gap-1.5 pt-1">
                        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                          {meal.confirmationCode && (
                            <button
                              type="button"
                              onClick={() =>
                                void copyWithFeedback(
                                  mealCopyKey,
                                  meal.confirmationCode!,
                                  '确认码'
                                )
                              }
                              className={`min-h-[44px] px-2.5 rounded-xl text-xs font-mono font-semibold flex items-center gap-1 active:scale-[0.98] transition-colors ${
                                mealCopied
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-black/[0.04] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6]'
                              }`}
                            >
                              {mealCopied ? (
                                <>
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  已复制
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                                  {meal.confirmationCode}
                                </>
                              )}
                            </button>
                          )}
                          {mapTarget && (
                            <a
                              href={buildMapUrl(mapTarget, preferences.mapApp)}
                              target={preferences.mapApp === 'google' ? '_blank' : undefined}
                              rel="noopener noreferrer"
                              className="min-h-[44px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1 active:scale-[0.98]"
                            >
                              <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                              导航
                            </a>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => scrollToMealCard(meal.id)}
                          className="ml-auto shrink-0 min-h-[44px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] inline-flex items-center gap-1 active:scale-[0.98] transition-transform whitespace-nowrap"
                        >
                          餐饮详情
                          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              }

              const act = item.activity;
              const view = resolveActivityView(act);
              const mapTarget = (view.mapQuery || view.location || '').trim() || undefined;
              const isExpanded = Boolean(expandedActivities[act.id]);
              const hasAlternatives = Boolean(act.alternatives && act.alternatives.length > 0);
              const hasExtra = Boolean(
                (view.details && view.details.length > 0) || (view.links && view.links.length > 0)
              );
              const isNextUp = act.id === nextUpActivityId;
              const nextUpCountdown = isNextUp
                ? getNextActivityCountdown(
                    currentDay.date,
                    act.time,
                    act.endTime,
                    activeTrip.timezone,
                    nowTick
                  )
                : null;
              const copyKey = `act-code-${act.id}-${view.activeOptionId ?? 'primary'}`;
              const copied = isCopied(copyKey);
              const actVisual = resolveActivityVisual(view);
              const ActIcon = actVisual.icon;

              return (
                <article
                  key={act.id}
                  data-search-id={`itinerary-activity-${act.id}`}
                  className={`relative overflow-hidden w-full surface-card rounded-2xl transition-all ${
                    isVibrant && !act.completed ? 'p-3.5 pl-4' : 'p-3.5'
                  } ${
                    highlightedSearchId === `itinerary-activity-${act.id}`
                      ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                      : act.completed
                        ? 'opacity-65 saturate-50'
                        : isNextUp
                          ? isVibrant
                            ? 'ring-1.5 ring-[var(--accent)]/45 shadow-[0_8px_22px_-12px_var(--accent)]'
                            : 'ring-1 ring-[var(--accent)]/40'
                          : ''
                  }`}
                >
                  {isVibrant && !act.completed && (
                    <>
                      <span
                        aria-hidden="true"
                        className={`vibrant-only absolute left-0 top-0 bottom-0 w-1 ${actVisual.stripCls}`}
                      />
                      <span
                        aria-hidden="true"
                        className={`vibrant-only pointer-events-none absolute inset-0 ${actVisual.tintCls}`}
                      />
                    </>
                  )}
                  <div className="relative z-10 min-w-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0 min-h-8 flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-bold tabular-nums tracking-tight text-[var(--accent-text)]">
                          {act.time}
                          {act.endTime ? `–${act.endTime}` : ''}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${actVisual.pillCls}`}
                        >
                          <ActIcon className="w-3 h-3 shrink-0" />
                          {actVisual.label}
                        </span>
                        {view.bookingStatus && (
                          <span
                            className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                              BOOKING_STATUS_META[view.bookingStatus].cls
                            }`}
                          >
                            {BOOKING_STATUS_META[view.bookingStatus].label}
                          </span>
                        )}
                        {isNextUp && (
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/30">
                            下一站
                          </span>
                        )}
                        {nextUpCountdown && (
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${COUNTDOWN_TONE_CLS[nextUpCountdown.tone]}`}
                          >
                            {nextUpCountdown.tone === 'live' && (
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full bg-current opacity-90"
                              />
                            )}
                            {nextUpCountdown.label}
                          </span>
                        )}
                      </div>

                      <div className="shrink-0 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleActivityDone(act.id)}
                          aria-pressed={act.completed}
                          aria-label={act.completed ? '标记为未完成' : '标记为已完成'}
                          title={act.completed ? '标记为未完成' : '标记为已完成'}
                          className="min-w-[44px] min-h-[44px] -my-1.5 -ml-2 -mr-1 flex items-center justify-center rounded-full active:scale-95 transition-transform"
                        >
                          {act.completed ? (
                            <span className="w-[22px] h-[22px] rounded-full bg-emerald-600 dark:bg-emerald-500 text-white flex items-center justify-center shadow-xs transition-colors">
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </span>
                          ) : isNextUp ? (
                            <span className="w-[22px] h-[22px] rounded-full border-2 border-[var(--accent-btn)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/25 transition-all" />
                          ) : (
                            <span className="w-[22px] h-[22px] rounded-full border-2 border-slate-500/65 dark:border-slate-400/65 bg-white/60 dark:bg-white/[0.04] transition-colors" />
                          )}
                        </button>
                        <span
                          aria-hidden="true"
                          className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center ${actVisual.badgeCls}`}
                        >
                          <ActIcon className="w-4 h-4" />
                        </span>
                      </div>
                    </div>

                    {!hasAlternatives && (
                      <h4
                        className={`text-[15px] font-semibold leading-snug text-[#14181F] dark:text-[#F3F4F6] ${
                          act.completed ? 'line-through' : ''
                        }`}
                      >
                        {view.title}
                      </h4>
                    )}

                    {/* Slot-Level Alternative Plan Switcher */}
                    {hasAlternatives && act.alternatives && (
                      <>
                        <div
                          role="group"
                          aria-label="切换该时段方案"
                          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -my-1.5"
                        >
                          <button
                            type="button"
                            aria-pressed={view.activeOptionId === null}
                            onClick={() => selectActivityAlternative(act.id, null)}
                            className="shrink-0 min-h-[44px] flex items-center active:scale-[0.97] transition-transform"
                          >
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                                view.activeOptionId === null
                                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                                  : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB] border border-black/[0.06] dark:border-white/[0.09]'
                              }`}
                            >
                              {act.planLabel?.trim() || '主方案'}
                            </span>
                          </button>
                          {act.alternatives.map((alt) => {
                            const isSelectedAlt = view.activeOptionId === alt.id;
                            return (
                              <button
                                key={alt.id}
                                type="button"
                                aria-pressed={isSelectedAlt}
                                onClick={() => selectActivityAlternative(act.id, alt.id)}
                                className="shrink-0 min-h-[44px] flex items-center active:scale-[0.97] transition-transform"
                              >
                                <span
                                  className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                                    isSelectedAlt
                                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs'
                                      : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB] border border-black/[0.06] dark:border-white/[0.09]'
                                  }`}
                                >
                                  {alt.label.trim() || '备选方案'}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <h4
                          className={`text-[15px] font-semibold leading-snug text-[#14181F] dark:text-[#F3F4F6] ${
                            act.completed ? 'line-through' : ''
                          }`}
                        >
                          {view.title}
                        </h4>
                      </>
                    )}

                    {view.summary && (
                      <p className="text-[13px] leading-relaxed text-[#5B6472] dark:text-[#9CA3AF]">
                        {view.summary}
                      </p>
                    )}

                    {view.costNote && (
                      <p className="text-[13px] font-medium text-[#14181F]/80 dark:text-[#E5E7EB]/85">
                        费用参考：{view.costNote}
                      </p>
                    )}

                    {/* Quick Action Row (>= 44px touch targets) */}
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1">
                        {view.confirmationCode && (
                          <button
                            type="button"
                            onClick={() =>
                              void copyWithFeedback(copyKey, view.confirmationCode!, '确认码')
                            }
                            className={`min-h-[44px] px-2 rounded-xl text-xs font-mono font-semibold flex items-center gap-1 active:scale-[0.98] transition-colors ${
                              copied
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-black/[0.04] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6]'
                            }`}
                          >
                            {copied ? (
                              <>
                                <Check className="w-3.5 h-3.5 shrink-0" />
                                已复制
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                                {view.confirmationCode}
                              </>
                            )}
                          </button>
                        )}
                        {mapTarget && (
                          <a
                            href={buildMapUrl(mapTarget, preferences.mapApp)}
                            target={preferences.mapApp === 'google' ? '_blank' : undefined}
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-2 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1 active:scale-[0.98]"
                          >
                            <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                            导航
                          </a>
                        )}
                        {hasExtra && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedActivities((prev) => ({
                                ...prev,
                                [act.id]: !prev[act.id],
                              }))
                            }
                            aria-expanded={isExpanded}
                            className="min-h-[44px] px-1.5 rounded-xl text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-0.5"
                          >
                            {isExpanded ? '收起' : '详情'}
                            <ChevronDown
                              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditActivity(act.id)}
                        aria-label="编辑活动"
                        title="编辑"
                        className="shrink-0 min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-[#5B6472] dark:text-[#9CA3AF] hover:text-[#14181F] dark:hover:text-[#F3F4F6] flex items-center justify-center active:scale-[0.98] transition-transform"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    </div>

                    {isExpanded && hasExtra && (
                      <div className="mt-2 pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
                        {view.details && view.details.length > 0 && (
                          <ul className="space-y-1.5 text-[13px] text-[#14181F]/90 dark:text-[#D1D5DB] list-disc pl-4">
                            {view.details.map((line, i) => (
                              <li key={i} className="leading-relaxed">
                                {line}
                              </li>
                            ))}
                          </ul>
                        )}
                        {view.links && view.links.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-0.5">
                            {view.links.map((lk) => (
                              <a
                                key={lk.url}
                                href={lk.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-medium inline-flex items-center gap-1"
                              >
                                {lk.label}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          )}
        </section>

        {/* Embedded Daily Carry Checklist */}
        <section
          id="itinerary-sec-carry"
          aria-label="今日随身包"
          className={`itinerary-anchor-target surface-card rounded-2xl overflow-hidden ${
            isVibrant ? '' : 'p-4 space-y-3'
          }`}
        >
          <div
            className={`flex items-center justify-between ${
              isVibrant
                ? 'px-4 py-3 bg-gradient-to-r from-sky-500/[0.09] via-[var(--accent-tint)] to-transparent dark:from-sky-400/[0.14] dark:via-[var(--accent-tint)] dark:to-transparent border-b border-black/[0.05] dark:border-white/[0.07]'
                : ''
            }`}
          >
            <div className="flex items-center gap-2">
              <Backpack className="w-4 h-4 text-[var(--accent-text)]" />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">今日随身包</h3>
              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                {carryCheckedCount}/{currentDay.dailyCarry.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAddingCarry((v) => !v)}
              className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              加一项
            </button>
          </div>

          <div className={isVibrant ? 'p-4 pt-3 space-y-3' : 'space-y-3'}>
            {addingCarry && (
              <form onSubmit={handleAddCarry} className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] space-y-2.5">
                <div className="flex gap-1.5 flex-wrap">
                  {CARRY_GROUP_KEYS.map((grpKey) => {
                    const grpVisual = resolveCarryGroupVisual(grpKey);
                    const GrpIcon = grpVisual.icon;
                    return (
                      <button
                        key={grpKey}
                        type="button"
                        onClick={() => setCarryGroup(grpKey)}
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                          carryGroup === grpKey
                            ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                            : 'bg-white dark:bg-[#161A22] text-[#5B6472] dark:text-[#9CA3AF]'
                        }`}
                      >
                        <GrpIcon className="w-3.5 h-3.5 shrink-0" />
                        {grpVisual.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={carryText}
                    onChange={(e) => setCarryText(e.target.value)}
                    placeholder="例如：防晒喷雾、备用地铁卡…"
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
                  >
                    添加
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              {CARRY_GROUP_KEYS.map((grpKey) => {
                const items = currentDay.dailyCarry.filter((c) => c.group === grpKey);
                if (items.length === 0) return null;
                const grpVisual = resolveCarryGroupVisual(grpKey);
                const GrpIcon = grpVisual.icon;
                return (
                  <div key={grpKey} className="space-y-1">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-md ${grpVisual.pillCls}`}
                    >
                      <GrpIcon className="w-3.5 h-3.5 shrink-0" />
                      {grpVisual.label}
                    </span>
                    <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          data-search-id={`itinerary-carry-${item.id}`}
                          onClick={() => toggleCarryItem(item.id)}
                          className={`w-full min-h-[44px] py-2 px-1.5 -mx-1.5 rounded-xl flex items-start gap-3 text-left transition-all ${
                            highlightedSearchId === `itinerary-carry-${item.id}`
                              ? 'ring-2 ring-[var(--accent)] search-highlight-ring bg-[var(--accent-soft)]/50'
                              : ''
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                              item.checked
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-black/20 dark:border-white/25'
                            }`}
                          >
                            {item.checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-[13.5px] leading-snug ${
                                item.checked
                                  ? 'line-through text-[#5B6472] dark:text-[#9CA3AF]'
                                  : 'text-[#14181F] dark:text-[#F3F4F6]'
                              }`}
                            >
                              {item.text}
                            </p>
                            {item.note && (
                              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5">
                                {item.note}
                              </p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Meals Section */}
        <section
          id="itinerary-sec-meals"
          aria-label="今日餐饮"
          className="itinerary-anchor-target space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Utensils className="w-4 h-4 shrink-0 text-[var(--accent-text)]" />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">今日餐饮</h3>
              {currentDay.meals.length > 0 && (
                <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                  {currentDay.meals.length} 餐
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={openCreateMeal}
              className="shrink-0 min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] flex items-center gap-1 active:scale-[0.98] transition-transform"
            >
              <Plus className="w-3.5 h-3.5" />
              加一餐
            </button>
          </div>

          {currentDay.meals.length === 0 ? (
            <div className="surface-card rounded-2xl p-6 text-center space-y-3">
              <p className="text-sm font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                这一天还没有安排餐饮
              </p>
              <button
                type="button"
                onClick={openCreateMeal}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <Plus className="w-4 h-4" />
                添加第一餐
              </button>
            </div>
          ) : (
            currentDay.meals.map((meal) => {
              const isConfirmed = meal.status === 'confirmed';
              const isAltExpanded = Boolean(expandedAltMeals[meal.id]);
              const mealCopyKey = `meal-code-${meal.id}`;
              const mealCopied = isCopied(mealCopyKey);
              const mealVisual = resolveMealVisual(meal.type);
              const MealIcon = mealVisual.icon;
              return (
                <div
                  key={meal.id}
                  data-search-id={`itinerary-meal-${meal.id}`}
                  className={`relative overflow-hidden rounded-2xl p-4 surface-card transition-all ${
                    highlightedSearchId === `itinerary-meal-${meal.id}`
                      ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                      : isConfirmed
                        ? isVibrant
                          ? 'ring-1 ring-orange-500/30 dark:ring-orange-400/25'
                          : 'ring-1 ring-[var(--accent)]/35'
                        : ''
                  }`}
                >
                  {isVibrant && isConfirmed && (
                    <>
                      <span
                        aria-hidden="true"
                        className="vibrant-only absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500"
                      />
                      <span
                        aria-hidden="true"
                        className="vibrant-only pointer-events-none absolute inset-0 bg-orange-500/[0.035] dark:bg-orange-400/[0.06]"
                      />
                    </>
                  )}
                  <div className="relative z-10 space-y-2">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${mealVisual.pillCls}`}
                        >
                          <MealIcon className="w-3 h-3 shrink-0" />
                          {mealVisual.label}
                        </span>
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                            meal.status === 'confirmed'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : meal.status === 'pending'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-stone-500/12 text-stone-600 dark:text-stone-300'
                          }`}
                        >
                          {meal.status === 'confirmed'
                            ? '已预订'
                            : meal.status === 'pending'
                              ? '待确认'
                              : meal.status === 'recommended'
                                ? '推荐'
                                : '备选'}
                        </span>
                        {meal.time && (
                          <span className="text-xs font-semibold tabular-nums text-[var(--accent-text)]">
                            {meal.time}
                          </span>
                        )}
                        {meal.partySize && (
                          <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                            · {meal.partySize} 人
                          </span>
                        )}
                      </div>
                      <h4 className="text-[15px] font-semibold text-[#14181F] dark:text-[#F3F4F6] mt-1">
                        {meal.title}
                      </h4>
                      {meal.priceRange && (
                        <p className="text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] tabular-nums mt-0.5">
                          {meal.priceRange}
                        </p>
                      )}
                    </div>
                    <span
                      aria-hidden="true"
                      className={`w-8 h-8 rounded-xl shrink-0 flex items-center justify-center ${mealVisual.badgeCls}`}
                    >
                      <MealIcon className="w-4 h-4" />
                    </span>
                  </div>

                  {meal.dressCode && (
                    <p className="text-[13px] text-amber-700 dark:text-amber-300">
                      着装提示：{meal.dressCode}
                    </p>
                  )}
                  {meal.bookedUnder && (
                    <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">
                      预订人：{meal.bookedUnder}
                    </p>
                  )}
                  {meal.address && (
                    <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">{meal.address}</p>
                  )}
                  {meal.notes && (
                    <p className="text-[13px] leading-relaxed text-[#14181F]/85 dark:text-[#D1D5DB]">
                      {meal.notes}
                    </p>
                  )}

                  {/* Meal Quick Actions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {meal.confirmationCode && (
                      <button
                        type="button"
                        onClick={() =>
                          void copyWithFeedback(
                            mealCopyKey,
                            meal.confirmationCode!,
                            '餐厅确认号'
                          )
                        }
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors ${
                          mealCopied
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        }`}
                      >
                        {mealCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            {meal.confirmationCode}
                          </>
                        )}
                      </button>
                    )}
                    {meal.mapQuery && (
                      <a
                        href={buildMapUrl(meal.mapQuery, preferences.mapApp)}
                        target={preferences.mapApp === 'google' ? '_blank' : undefined}
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                      >
                        <MapPin className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                        地图
                      </a>
                    )}
                    {meal.phone && (
                      <a
                        href={buildTelUrl(meal.phone)}
                        className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                      >
                        <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        拨打
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditMeal(meal.id)}
                      aria-label={`编辑餐饮 ${meal.title}`}
                      className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] hover:text-[#14181F] dark:hover:text-[#F3F4F6] flex items-center gap-1 ml-auto active:scale-[0.98] transition-transform"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      编辑
                    </button>
                  </div>

                  {/* Collapsible Alternative Options */}
                  {meal.options && meal.options.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAltMeals((prev) => ({ ...prev, [meal.id]: !prev[meal.id] }))
                        }
                        aria-expanded={isAltExpanded}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] flex items-center justify-between text-xs font-medium text-[#5B6472] dark:text-[#D1D5DB]"
                      >
                        <span>展开 {meal.options.length} 家备选餐厅</span>
                        <ChevronDown
                          className={`w-4 h-4 transition-transform ${
                            isAltExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isAltExpanded && (
                        <div className="mt-2 space-y-2">
                          {meal.options.map((opt, idx) => (
                            <div
                              key={idx}
                              className="p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] space-y-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-[13px] font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                                  {opt.name}
                                </p>
                                <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] leading-relaxed">
                                  {opt.description}
                                </p>
                                {opt.priceRange && (
                                  <p className="text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                                    {opt.priceRange}
                                  </p>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handlePromoteMealOption(meal.id, idx)}
                                  className="min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-semibold flex items-center gap-1 active:scale-[0.98] transition-transform"
                                >
                                  <ArrowLeftRight className="w-3.5 h-3.5" />
                                  设为正餐
                                </button>
                                {opt.mapQuery && (
                                  <a
                                    href={buildMapUrl(opt.mapQuery, preferences.mapApp)}
                                    target={preferences.mapApp === 'google' ? '_blank' : undefined}
                                    rel="noopener noreferrer"
                                    className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                                  >
                                    <MapPin className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                                    地图
                                  </a>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  </div>
                </div>
              );
            })
          )}
        </section>

        {/* Tonight's Hotel Shortcut Card */}
        {dayHotel && (
          <section
            id="itinerary-sec-hotel"
            aria-label="当晚酒店"
            className="itinerary-anchor-target"
          >
            {isVibrant ? (
              <button
                type="button"
                onClick={() => jumpToHotelInVault(dayHotel.id)}
                className="relative overflow-hidden w-full rounded-2xl p-4 bg-gradient-to-br from-teal-600 to-cyan-700 dark:from-teal-700 dark:to-cyan-900 text-white shadow-md flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
              >
                {/* Resort keycard subtle geometric accent */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 320 110"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.14]"
                >
                  <line x1="0" y1="22" x2="320" y2="22" stroke="white" strokeWidth="1" />
                  <line x1="0" y1="90" x2="320" y2="90" stroke="white" strokeWidth="1" />
                  <circle cx="288" cy="55" r="44" fill="none" stroke="white" strokeWidth="1.2" />
                  <circle cx="288" cy="55" r="26" fill="none" stroke="white" strokeWidth="1" />
                </svg>
                <div className="relative z-10 flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white/18 border border-white/25 text-white flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white/85">当晚入住 · 点击看票夹详情</p>
                    <p className="text-sm font-bold text-white truncate mt-0.5">
                      {dayHotel.name}
                    </p>
                    <p className="text-xs text-white/85 truncate mt-0.5">
                      {dayHotel.roomType || dayHotel.address}
                    </p>
                  </div>
                </div>
                <ChevronRight className="relative z-10 w-5 h-5 text-white/85 shrink-0" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => jumpToHotelInVault(dayHotel.id)}
                className="w-full surface-card rounded-2xl p-4 flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--accent-text)]">当晚入住 · 点击看票夹详情</p>
                    <p className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] truncate mt-0.5">
                      {dayHotel.name}
                    </p>
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate mt-0.5">
                      {dayHotel.roomType || dayHotel.address}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-[#5B6472] shrink-0" />
              </button>
            )}
          </section>
        )}

        {/* Day Notes & Quick Journal */}
        <section
          id="itinerary-sec-journal"
          aria-label="今日随手记"
          className={`itinerary-anchor-target rounded-2xl p-4 space-y-3 ${
            isVibrant
              ? 'bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-500/20 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_4px_16px_rgba(180,83,9,0.05)]'
              : 'surface-card'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <NotebookPen
                className={`w-4 h-4 ${
                  isVibrant ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--accent-text)]'
                }`}
              />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">今日随手记</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowJournalForm((v) => !v)}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              记一条
            </button>
          </div>

          {currentDay.dayNotes && (
            <p
              className={`text-[13px] leading-relaxed px-3 py-2.5 rounded-xl text-[#5B6472] dark:text-[#D1D5DB] ${
                isVibrant
                  ? 'bg-white/70 dark:bg-white/[0.05] border border-amber-200/50 dark:border-amber-500/15'
                  : 'bg-black/[0.03] dark:bg-white/[0.05]'
              }`}
            >
              当日备忘：{currentDay.dayNotes}
            </p>
          )}

          {showJournalForm && (
            <form onSubmit={handleAddJournal} className="space-y-2.5 pt-1">
              <input
                type="text"
                value={journalTitle}
                onChange={(e) => setJournalTitle(e.target.value)}
                placeholder="小标题（可选）"
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)]"
              />
              <textarea
                rows={3}
                value={journalContent}
                onChange={(e) => setJournalContent(e.target.value)}
                placeholder="记录今天的瞬间、好吃的小店或避坑心得…"
                className="w-full p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base outline-none focus:border-[var(--accent)] resize-none"
                required
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setJournalRating(n)}
                      aria-label={`${n}星`}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          n <= journalRating
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-black/20 dark:text-white/20'
                        }`}
                      />
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
                >
                  保存记录
                </button>
              </div>
            </form>
          )}

          {dayJournals.length > 0 ? (
            <div className="space-y-2">
              {dayJournals.map((entry) => (
                <div
                  key={entry.id}
                  data-search-id={`itinerary-journal-${entry.id}`}
                  className={`p-3 rounded-xl space-y-1 transition-all ${
                    highlightedSearchId === `itinerary-journal-${entry.id}`
                      ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                      : ''
                  } ${
                    isVibrant
                      ? 'bg-white/75 dark:bg-white/[0.05] border border-amber-200/50 dark:border-amber-500/15'
                      : 'bg-black/[0.025] dark:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                      {entry.title || `${entry.date} 随手记`}
                    </p>
                    {entry.rating && (
                      <span className="text-xs text-amber-500 tabular-nums">
                        {'★'.repeat(entry.rating)}
                      </span>
                    )}
                  </div>
                  <p className="text-[13px] leading-relaxed text-[#5B6472] dark:text-[#D1D5DB] whitespace-pre-line">
                    {entry.content}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            !showJournalForm && (
              <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">
                还没有今日随手记，点击右上角「记一条」记录旅途灵感。
              </p>
            )
          )}
        </section>
      </div>

      <ActivityEditSheet
        open={activitySheetOpen}
        onClose={closeActivitySheet}
        dayNumber={currentDay.dayNumber}
        dayDate={currentDay.date}
        days={daySummaries}
        activity={editingActivity}
        activityIndex={editingActivityIndex}
        totalActivities={currentDay.activities.length}
        onSave={handleSaveActivity}
        onMove={handleMoveActivity}
        onMoveToWishlist={handleMoveActivityToWishlist}
        onDelete={handleDeleteActivity}
        onNotify={(msg, tone) => showToast(msg, tone)}
      />

      <MealEditSheet
        open={mealSheetOpen}
        onClose={closeMealSheet}
        dayNumber={currentDay.dayNumber}
        dayDate={currentDay.date}
        meal={editingMeal}
        onSave={handleSaveMeal}
        onDelete={handleDeleteMeal}
      />

      <DayRouteSheet
        open={routeSheetOpen}
        onClose={() => setRouteSheetOpen(false)}
        day={currentDay}
        dayHotel={dayHotel}
        mapApp={preferences.mapApp}
      />

      <WishlistSheet
        open={wishlistSheetOpen}
        onClose={() => setWishlistSheetOpen(false)}
        items={wishlistItems}
        days={daySummaries}
        currentDayNumber={currentDay.dayNumber}
        mapApp={preferences.mapApp}
        highlightedItemId={highlightedWishlistId}
        onSaveItem={handleSaveWishlistItem}
        onDeleteItem={handleDeleteWishlistItem}
        onScheduleItem={handleScheduleWishlistItem}
      />
    </div>
  );
};
