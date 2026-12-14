import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Backpack,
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
  Phone,
  Plus,
  ShieldAlert,
  Sparkles,
  Star,
  Utensils,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  ActivityCategory,
  BookingStatus,
  DailyCarryGroup,
  DayPace,
  MealType,
} from '../../types/trip';
import { buildMapUrl, buildTelUrl, computeTripPhase, generateId } from '../../lib/ios';

const PACE_META: Record<
  DayPace,
  { label: string; dot: string; activeBg: string; badge: string }
> = {
  early: {
    label: '早起',
    dot: 'bg-amber-500',
    activeBg: 'bg-amber-600 text-white border-amber-600',
    badge: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
  relaxed: {
    label: '轻松',
    dot: 'bg-emerald-500',
    activeBg: 'bg-emerald-600 text-white border-emerald-600',
    badge: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  transit: {
    label: '交通',
    dot: 'bg-sky-500',
    activeBg: 'bg-sky-600 text-white border-sky-600',
    badge: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
};

const CATEGORY_LABEL: Record<ActivityCategory, string> = {
  transport: '交通',
  sightseeing: '观光',
  activity: '体验',
  hotel: '住宿',
  meal: '餐饮',
  shopping: '购物',
  free: '自由',
  tip: '贴士',
};

const BOOKING_STATUS_META: Record<BookingStatus, { label: string; cls: string }> = {
  confirmed: { label: '已确认', cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' },
  pending: { label: '待确认', cls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300' },
  planned: { label: '计划中', cls: 'bg-slate-500/12 text-slate-600 dark:text-slate-300' },
  optional: { label: '可选', cls: 'bg-stone-500/12 text-stone-600 dark:text-stone-300' },
  info: { label: '提示', cls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' },
};

const CARRY_GROUPS: Array<{ key: DailyCarryGroup; label: string; badgeCls: string }> = [
  { key: 'verify', label: '核销必带', badgeCls: 'bg-rose-500/12 text-rose-700 dark:text-rose-300' },
  { key: 'wear', label: '穿在身上', badgeCls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300' },
  { key: 'bag', label: '包内必带', badgeCls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' },
  { key: 'optional', label: '按需选带', badgeCls: 'bg-stone-500/12 text-stone-600 dark:text-stone-300' },
];

const MEAL_TYPE_LABEL: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '小食/宵夜',
};

export const ItineraryTab: React.FC = () => {
  const {
    activeTrip,
    updateActiveTrip,
    preferences,
    copyText,
    showToast,
    jumpToHotelInVault,
    jumpToPreTripChecklist,
  } = useApp();

  const phase = useMemo(() => (activeTrip ? computeTripPhase(activeTrip) : null), [activeTrip]);

  const [selectedDayNum, setSelectedDayNum] = useState<number>(1);
  const [expandedActivities, setExpandedActivities] = useState<Record<string, boolean>>({});
  const [expandedAltMeals, setExpandedAltMeals] = useState<Record<string, boolean>>({});
  const [showOverview, setShowOverview] = useState(false);

  // Quick carry add state
  const [addingCarry, setAddingCarry] = useState(false);
  const [carryGroup, setCarryGroup] = useState<DailyCarryGroup>('bag');
  const [carryText, setCarryText] = useState('');

  // Quick journal add state
  const [journalTitle, setJournalTitle] = useState('');
  const [journalContent, setJournalContent] = useState('');
  const [journalRating, setJournalRating] = useState<number>(5);
  const [showJournalForm, setShowJournalForm] = useState(false);

  // Auto-select appropriate day when trip changes
  useEffect(() => {
    if (!activeTrip) return;
    const p = computeTripPhase(activeTrip);
    if (p.kind === 'during') {
      setSelectedDayNum(p.dayNumber);
    } else {
      setSelectedDayNum(activeTrip.days[0]?.dayNumber ?? 1);
    }
  }, [activeTrip?.id]);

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

  const carryCheckedCount = currentDay.dailyCarry.filter((c) => c.checked).length;
  const completedActsCount = currentDay.activities.filter((a) => a.completed).length;

  return (
    <div className="w-full">
      {/* Top Safe-Area Sticky Header */}
      <header className="sticky top-0 z-30 top-header-bar border-b border-black/[0.06] dark:border-white/[0.07] safe-top">
        <div className="px-4 pb-3">
          {/* Trip title & status row */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-[20px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6] truncate">
                  {activeTrip.title}
                </h1>
                {activeTrip.isDemo && (
                  <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    示例
                  </span>
                )}
              </div>
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5 truncate tabular-nums">
                {activeTrip.destination} · {activeTrip.startDate} 至 {activeTrip.endDate}
              </p>
            </div>
            {activeTrip.overview && (
              <button
                type="button"
                onClick={() => setShowOverview((v) => !v)}
                aria-expanded={showOverview}
                className="shrink-0 min-h-[36px] px-2.5 rounded-xl text-xs font-medium bg-black/[0.04] dark:bg-white/[0.07] text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                总览
              </button>
            )}
          </div>

          {/* Trip Phase Status Banner */}
          <div className="mt-2.5">
            {phase.kind === 'before' && (
              <button
                type="button"
                onClick={jumpToPreTripChecklist}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-between gap-2 text-left active:opacity-80"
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
              <div className="w-full px-3.5 py-2 rounded-2xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  旅途进行中 · 当前为 Day {phase.dayNumber}
                </span>
                <span className="tabular-nums opacity-80">{activeTrip.timezone}</span>
              </div>
            )}
            {(phase.kind === 'after' || phase.kind === 'archived') && (
              <div className="w-full px-3.5 py-2 rounded-2xl bg-stone-500/12 text-stone-700 dark:text-stone-300 flex items-center justify-between text-xs font-medium">
                <span className="flex items-center gap-1.5">
                  <Archive className="w-3.5 h-3.5" />
                  {phase.kind === 'archived' ? '已归档行程 · 随时回看回忆与票据' : '行程已圆满结束 · 可在行程库归档'}
                </span>
              </div>
            )}
          </div>

          {/* Collapsible Overview */}
          {showOverview && activeTrip.overview && (
            <div className="mt-2.5 p-3 rounded-2xl surface-card text-xs space-y-1.5">
              {activeTrip.overview.strategy && (
                <p className="text-[#14181F] dark:text-[#F3F4F6]">
                  <span className="font-semibold text-[var(--accent)]">核心策略：</span>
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
                      className="px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-[11px] text-[#14181F] dark:text-[#E5E7EB]"
                    >
                      {h}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Horizontal Scrollable Day Capsules */}
          <div className="mt-3 -mx-4 px-4 flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {activeTrip.days.map((day) => {
              const isSelected = day.dayNumber === currentDay.dayNumber;
              const paceInfo = PACE_META[day.pace];
              return (
                <button
                  key={day.dayNumber}
                  id={`day-pill-${day.dayNumber}`}
                  type="button"
                  onClick={() => setSelectedDayNum(day.dayNumber)}
                  className={`shrink-0 min-h-[48px] px-3.5 py-2 rounded-2xl border text-left transition-all ${
                    isSelected
                      ? `${paceInfo.activeBg} shadow-sm`
                      : 'bg-white/90 dark:bg-[#161A22] border-black/[0.08] dark:border-white/[0.09] text-[#14181F] dark:text-[#F3F4F6]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : paceInfo.dot}`}
                    />
                    <span className="text-xs font-bold tabular-nums">D{day.dayNumber}</span>
                    <span className={`text-[10px] ${isSelected ? 'text-white/85' : 'text-[#5B6472] dark:text-[#9CA3AF]'}`}>
                      {paceInfo.label}
                    </span>
                  </div>
                  <div
                    className={`text-[11px] mt-0.5 tabular-nums ${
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
      </header>

      {/* Main Single-Page Panorama */}
      <div className="px-4 pt-4 space-y-5">
        {/* Day Title Header */}
        <section className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${PACE_META[currentDay.pace].badge}`}
            >
              Day {currentDay.dayNumber} · {PACE_META[currentDay.pace].label}日
            </span>
            {currentDay.departTimeLabel && (
              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                {currentDay.departTimeLabel}
              </span>
            )}
          </div>
          <h2 className="text-[19px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6]">
            {currentDay.title}
          </h2>
          {currentDay.subtitle && (
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">{currentDay.subtitle}</p>
          )}
        </section>

        {/* Pinned Day Alerts */}
        {currentDay.alerts && currentDay.alerts.length > 0 && (
          <section aria-label="当日重要提醒" className="space-y-2.5">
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
                      <p className="text-xs opacity-85 leading-relaxed">{alert.body}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* Interactive Timeline */}
        <section aria-label="当日时间轴" className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">行程时间轴</h3>
            <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
              已完成 {completedActsCount}/{currentDay.activities.length}
            </span>
          </div>

          <div className="space-y-3">
            {currentDay.activities.map((act) => {
              const isExpanded = Boolean(expandedActivities[act.id]);
              const hasExtra = Boolean((act.details && act.details.length > 0) || (act.links && act.links.length > 0));
              const mapTarget = act.mapQuery || act.location;

              return (
                <article
                  key={act.id}
                  className={`surface-card rounded-2xl p-3.5 transition-opacity ${
                    act.completed ? 'opacity-65' : ''
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {/* 44px touch target checkbox */}
                    <button
                      type="button"
                      onClick={() => toggleActivityDone(act.id)}
                      aria-label={act.completed ? `取消完成 ${act.title}` : `标记完成 ${act.title}`}
                      className="min-w-[44px] min-h-[44px] -ml-2 -mt-2 flex items-center justify-center shrink-0"
                    >
                      <span
                        className={`w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${
                          act.completed
                            ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                            : 'border-black/20 dark:border-white/25'
                        }`}
                      >
                        {act.completed && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                    </button>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold tabular-nums text-[var(--accent)]">
                          {act.time}
                          {act.endTime ? `–${act.endTime}` : ''}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB]">
                          {CATEGORY_LABEL[act.category]}
                        </span>
                        {act.bookingStatus && (
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                              BOOKING_STATUS_META[act.bookingStatus].cls
                            }`}
                          >
                            {BOOKING_STATUS_META[act.bookingStatus].label}
                          </span>
                        )}
                      </div>

                      <h4
                        className={`text-[15px] font-semibold leading-snug text-[#14181F] dark:text-[#F3F4F6] ${
                          act.completed ? 'line-through' : ''
                        }`}
                      >
                        {act.title}
                      </h4>

                      <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#9CA3AF]">
                        {act.summary}
                      </p>

                      {act.costNote && (
                        <p className="text-xs font-medium text-[#14181F]/80 dark:text-[#E5E7EB]/85">
                          费用参考：{act.costNote}
                        </p>
                      )}

                      {/* Quick Action Row */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {act.confirmationCode && (
                          <button
                            type="button"
                            onClick={() => copyText(act.confirmationCode!, '确认码')}
                            className="min-h-[36px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-mono font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5 active:scale-[0.98]"
                          >
                            <Copy className="w-3.5 h-3.5 text-[var(--accent)]" />
                            {act.confirmationCode}
                          </button>
                        )}
                        {mapTarget && (
                          <a
                            href={buildMapUrl(mapTarget, preferences.mapApp)}
                            target={preferences.mapApp === 'google' ? '_blank' : undefined}
                            rel="noopener noreferrer"
                            className="min-h-[36px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1 active:scale-[0.98]"
                          >
                            <MapPin className="w-3.5 h-3.5 text-[var(--accent)]" />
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
                            className="min-h-[36px] px-2.5 rounded-xl text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1"
                          >
                            {isExpanded ? '收起详情' : '展开详情'}
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>

                      {isExpanded && hasExtra && (
                        <div className="mt-2 pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
                          {act.details && act.details.length > 0 && (
                            <ul className="space-y-1.5 text-xs text-[#14181F]/90 dark:text-[#D1D5DB] list-disc pl-4">
                              {act.details.map((line, i) => (
                                <li key={i} className="leading-relaxed">
                                  {line}
                                </li>
                              ))}
                            </ul>
                          )}
                          {act.links && act.links.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-0.5">
                              {act.links.map((lk) => (
                                <a
                                  key={lk.url}
                                  href={lk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[36px] px-2.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium inline-flex items-center gap-1"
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
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Embedded Daily Carry Checklist */}
        <section aria-label="今日随身包" className="surface-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Backpack className="w-4 h-4 text-[var(--accent)]" />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">今日随身包</h3>
              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                {carryCheckedCount}/{currentDay.dailyCarry.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAddingCarry((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-xl text-xs font-semibold text-[var(--accent)] bg-[var(--accent-soft)] flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              加一项
            </button>
          </div>

          {addingCarry && (
            <form onSubmit={handleAddCarry} className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] space-y-2">
              <div className="flex gap-1.5 flex-wrap">
                {CARRY_GROUPS.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => setCarryGroup(g.key)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium ${
                      carryGroup === g.key
                        ? 'bg-[var(--accent)] text-white'
                        : 'bg-white dark:bg-[#161A22] text-[#5B6472] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={carryText}
                  onChange={(e) => setCarryText(e.target.value)}
                  placeholder="例如：防晒喷雾、备用地铁卡…"
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-sm outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--accent)] text-white text-sm font-semibold"
                >
                  添加
                </button>
              </div>
            </form>
          )}

          <div className="space-y-3">
            {CARRY_GROUPS.map((grp) => {
              const items = currentDay.dailyCarry.filter((c) => c.group === grp.key);
              if (items.length === 0) return null;
              return (
                <div key={grp.key} className="space-y-1">
                  <span className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md ${grp.badgeCls}`}>
                    {grp.label}
                  </span>
                  <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => toggleCarryItem(item.id)}
                        className="w-full min-h-[44px] py-2 flex items-start gap-3 text-left"
                      >
                        <span
                          className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            item.checked
                              ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                              : 'border-black/20 dark:border-white/25'
                          }`}
                        >
                          {item.checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-[13px] leading-snug ${
                              item.checked
                                ? 'line-through text-[#5B6472] dark:text-[#9CA3AF]'
                                : 'text-[#14181F] dark:text-[#F3F4F6]'
                            }`}
                          >
                            {item.text}
                          </p>
                          {item.note && (
                            <p className="text-[11px] text-[#5B6472] dark:text-[#9CA3AF] mt-0.5">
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
        </section>

        {/* Meals Section */}
        {currentDay.meals.length > 0 && (
          <section aria-label="今日餐饮" className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Utensils className="w-4 h-4 text-[var(--accent)]" />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">今日餐饮</h3>
            </div>

            {currentDay.meals.map((meal) => {
              const isConfirmed = meal.status === 'confirmed';
              const isAltExpanded = Boolean(expandedAltMeals[meal.id]);
              return (
                <div
                  key={meal.id}
                  className={`rounded-2xl p-4 space-y-2 ${
                    isConfirmed
                      ? 'surface-card ring-1 ring-[var(--accent)]/35'
                      : 'surface-card'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] text-[#14181F] dark:text-[#E5E7EB]">
                          {MEAL_TYPE_LABEL[meal.type]}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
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
                          <span className="text-xs font-semibold tabular-nums text-[var(--accent)]">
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
                    </div>
                    {meal.priceRange && (
                      <span className="shrink-0 text-xs font-medium text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                        {meal.priceRange}
                      </span>
                    )}
                  </div>

                  {meal.dressCode && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      着装提示：{meal.dressCode}
                    </p>
                  )}
                  {meal.bookedUnder && (
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                      预订人：{meal.bookedUnder}
                    </p>
                  )}
                  {meal.address && (
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">{meal.address}</p>
                  )}
                  {meal.notes && (
                    <p className="text-xs leading-relaxed text-[#14181F]/85 dark:text-[#D1D5DB]">
                      {meal.notes}
                    </p>
                  )}

                  {/* Meal Quick Actions */}
                  {(meal.confirmationCode || meal.mapQuery || meal.phone) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {meal.confirmationCode && (
                        <button
                          type="button"
                          onClick={() => copyText(meal.confirmationCode!, '餐厅确认号')}
                          className="min-h-[38px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-mono font-semibold flex items-center gap-1.5"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {meal.confirmationCode}
                        </button>
                      )}
                      {meal.mapQuery && (
                        <a
                          href={buildMapUrl(meal.mapQuery, preferences.mapApp)}
                          target={preferences.mapApp === 'google' ? '_blank' : undefined}
                          rel="noopener noreferrer"
                          className="min-h-[38px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                        >
                          <MapPin className="w-3.5 h-3.5 text-[var(--accent)]" />
                          地图
                        </a>
                      )}
                      {meal.phone && (
                        <a
                          href={buildTelUrl(meal.phone)}
                          className="min-h-[38px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-medium text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                        >
                          <Phone className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          拨打
                        </a>
                      )}
                    </div>
                  )}

                  {/* Collapsible Alternative Options */}
                  {meal.options && meal.options.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAltMeals((prev) => ({ ...prev, [meal.id]: !prev[meal.id] }))
                        }
                        aria-expanded={isAltExpanded}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] flex items-center justify-between text-xs font-medium text-[#5B6472] dark:text-[#D1D5DB]"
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
                              className="p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                                  {opt.name}
                                </p>
                                <p className="text-[11px] text-[#5B6472] dark:text-[#9CA3AF] leading-relaxed">
                                  {opt.description}
                                </p>
                                {opt.priceRange && (
                                  <p className="text-[11px] font-medium text-[#5B6472] dark:text-[#9CA3AF]">
                                    {opt.priceRange}
                                  </p>
                                )}
                              </div>
                              {opt.mapQuery && (
                                <a
                                  href={buildMapUrl(opt.mapQuery, preferences.mapApp)}
                                  target={preferences.mapApp === 'google' ? '_blank' : undefined}
                                  rel="noopener noreferrer"
                                  className="shrink-0 min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-[11px] font-medium flex items-center gap-1"
                                >
                                  <MapPin className="w-3 h-3 text-[var(--accent)]" />
                                  地图
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* Tonight's Hotel Shortcut Card */}
        {dayHotel && (
          <section aria-label="当晚酒店">
            <button
              type="button"
              onClick={() => jumpToHotelInVault(dayHotel.id)}
              className="w-full surface-card rounded-2xl p-4 flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[var(--accent)]">当晚入住 · 点击看票夹详情</p>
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
          </section>
        )}

        {/* Day Notes & Quick Journal */}
        <section aria-label="今日随手记" className="surface-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <NotebookPen className="w-4 h-4 text-[var(--accent)]" />
              <h3 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">今日随手记</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowJournalForm((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              记一条
            </button>
          </div>

          {currentDay.dayNotes && (
            <p className="text-xs leading-relaxed px-3 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] text-[#5B6472] dark:text-[#D1D5DB]">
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
                className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-sm outline-none focus:border-[var(--accent)]"
              />
              <textarea
                rows={3}
                value={journalContent}
                onChange={(e) => setJournalContent(e.target.value)}
                placeholder="记录今天的瞬间、好吃的小店或避坑心得…"
                className="w-full p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-sm outline-none focus:border-[var(--accent)] resize-none"
                required
              />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setJournalRating(n)}
                      aria-label={`${n}星`}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center"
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
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--accent)] text-white text-sm font-semibold"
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
                  className="p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                      {entry.title || `${entry.date} 随手记`}
                    </p>
                    {entry.rating && (
                      <span className="text-[11px] text-amber-500 tabular-nums">
                        {'★'.repeat(entry.rating)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#D1D5DB] whitespace-pre-line">
                    {entry.content}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            !showJournalForm && (
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                还没有今日随手记，点击右上角「记一条」记录旅途灵感。
              </p>
            )
          )}
        </section>
      </div>
    </div>
  );
};
