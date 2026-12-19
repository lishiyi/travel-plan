import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Languages,
  Maximize2,
  Pencil,
  Phone,
  Plus,
  Receipt,
  Shield,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  ExpenseCategory,
  ExpenseStatus,
  PaymentMethod,
  PhraseCard,
  TripExpense,
} from '../../types/trip';
import {
  buildTelUrl,
  computeTripPhase,
  convertCurrency,
  formatMoney,
  generateId,
} from '../../lib/ios';
import { resolveExpenseVisual } from '../../lib/icons';
import { useWakeLock } from '../../lib/useWakeLock';
import { BottomSheet } from '../ui/BottomSheet';
import { BudgetEditSheet, type BudgetEditResult } from '../tools/BudgetEditSheet';

type ToolsSubTab = 'budget' | 'fx' | 'guide';
type BudgetScope = 'committed' | 'spent' | 'all';

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'flight',
  'hotel',
  'transport',
  'food',
  'activity',
  'shopping',
  'tips',
  'gear',
  'other',
];

const STATUS_LABEL: Record<ExpenseStatus, { label: string; cls: string }> = {
  spent: { label: '实付', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  prepaid: { label: '预付', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  planned: { label: '计划', cls: 'bg-stone-500/15 text-stone-600 dark:text-stone-300' },
};

const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  card: '信用卡',
  cash: '现金',
  prepaid: '在线预付',
  points: '积分/里程',
};

const TIP_PERCENTS = [10, 15, 18, 20];

export const ToolsTab: React.FC = () => {
  const {
    activeTrip,
    updateActiveTrip,
    updateTripById,
    pendingNavTarget,
    clearPendingNavTarget,
    preferences,
    showToast,
  } = useApp();
  const isVibrant = preferences.colorStyle === 'vibrant';
  const [subTab, setSubTab] = useState<ToolsSubTab>('budget');
  const [highlightedSearchId, setHighlightedSearchId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  // --- Budget & Expense state ---
  const [budgetScope, setBudgetScope] = useState<BudgetScope>('committed');
  const [filterDay, setFilterDay] = useState<string>('all');
  const [filterCat, setFilterCat] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  const [budgetSheetOpen, setBudgetSheetOpen] = useState(false);
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expTitle, setExpTitle] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('food');
  const [expAmount, setExpAmount] = useState('');
  const [expCurrency, setExpCurrency] = useState('JPY');
  const [expManualBase, setExpManualBase] = useState(false);
  const [expBaseOverride, setExpBaseOverride] = useState('');
  const [expDay, setExpDay] = useState<number>(1);
  const [expStatus, setExpStatus] = useState<ExpenseStatus>('spent');
  const [expMethod, setExpMethod] = useState<PaymentMethod>('card');
  const [expNote, setExpNote] = useState('');

  // --- FX Calculator state ---
  const [fxLocal, setFxLocal] = useState('3000');
  const [fxBase, setFxBase] = useState('');
  const [fxSecondary, setFxSecondary] = useState('');
  const [selectedTipPct, setSelectedTipPct] = useState<number>(15);
  const [editingRates, setEditingRates] = useState(false);
  const [rateLocalInput, setRateLocalInput] = useState('');
  const [rateSecondaryInput, setRateSecondaryInput] = useState('');

  // --- Guide & Phrase Cards state ---
  const [openTipIds, setOpenTipIds] = useState<Record<string, boolean>>({});
  const [activePhrase, setActivePhrase] = useState<PhraseCard | null>(null);
  const [phraseDarkBg, setPhraseDarkBg] = useState(false);
  const { isActive: isPhraseWakeLockActive } = useWakeLock(Boolean(activePhrase));
  const phraseTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [phraseSheetOpen, setPhraseSheetOpen] = useState(false);
  const [newPhraseLabel, setNewPhraseLabel] = useState('');
  const [newPhraseLocal, setNewPhraseLocal] = useState('');
  const [newPhrasePhonetic, setNewPhrasePhonetic] = useState('');
  const [newPhraseTrans, setNewPhraseTrans] = useState('');
  const [newPhraseContext, setNewPhraseContext] = useState('');
  const [newPhraseUrgent, setNewPhraseUrgent] = useState(false);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Consume cross-tab search navigation targeting ToolsTab guide section
  useEffect(() => {
    if (!pendingNavTarget || pendingNavTarget.tab !== 'tools' || !activeTrip) return;

    const target = pendingNavTarget;
    setSubTab(target.subTab);

    if (target.section === 'phrases' && target.itemId && target.openFullscreen) {
      const matched = activeTrip.guide.phraseCards.find((c) => c.id === target.itemId);
      if (matched) {
        setPhraseDarkBg(false);
        setActivePhrase(matched);
      }
    }

    if (target.section === 'tips' && target.itemId) {
      setOpenTipIds((prev) => ({ ...prev, [target.itemId!]: true }));
    }

    const searchId = target.itemId
      ? target.section === 'phrases'
        ? `tools-phrase-${target.itemId}`
        : target.section === 'tips'
          ? `tools-tip-${target.itemId}`
          : `tools-${target.itemId}`
      : null;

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
  }, [pendingNavTarget, activeTrip, clearPendingNavTarget]);

  const cur = activeTrip?.currency;
  const baseCurrency = cur?.baseCurrency ?? 'USD';
  const localCurrency = cur?.localCurrency ?? 'JPY';
  const secondaryCurrency = cur?.secondaryCurrency;
  const rates = cur?.ratesFromBase ?? { [baseCurrency]: 1, [localCurrency]: 1 };

  // Sync FX inputs when trip or rates change
  useEffect(() => {
    if (!cur) return;
    const defaultLocal = (cur.ratesFromBase[cur.localCurrency] ?? 1) >= 50 ? 3000 : 100;
    const localStr = String(defaultLocal);
    setFxLocal(localStr);
    const bVal = convertCurrency(defaultLocal, cur.localCurrency, cur.baseCurrency, cur.ratesFromBase, cur.baseCurrency);
    setFxBase(bVal.toFixed(2));
    if (cur.secondaryCurrency) {
      const sVal = convertCurrency(defaultLocal, cur.localCurrency, cur.secondaryCurrency, cur.ratesFromBase, cur.baseCurrency);
      setFxSecondary(sVal.toFixed(2));
    }
    setRateLocalInput(String(cur.ratesFromBase[cur.localCurrency] ?? 1));
    if (cur.secondaryCurrency) {
      setRateSecondaryInput(String(cur.ratesFromBase[cur.secondaryCurrency] ?? 1));
    }
    setExpCurrency(cur.localCurrency);
  }, [activeTrip?.id, cur?.localCurrency, cur?.baseCurrency, cur?.secondaryCurrency]);

  // Default open critical tips
  useEffect(() => {
    if (!activeTrip) return;
    const init: Record<string, boolean> = {};
    for (const t of activeTrip.guide.tips) {
      if (t.priority === 'critical') init[t.id] = true;
    }
    setOpenTipIds(init);
  }, [activeTrip?.id]);

  // Budget computations
  const { scopedTotal, categoryTotals, filteredExpenses } = useMemo(() => {
    if (!activeTrip) {
      return { scopedTotal: 0, categoryTotals: [] as Array<{ cat: ExpenseCategory; total: number }>, filteredExpenses: [] as TripExpense[] };
    }
    const inScope = activeTrip.expenses.filter((e) => {
      if (budgetScope === 'spent') return e.status === 'spent';
      if (budgetScope === 'committed') return e.status === 'spent' || e.status === 'prepaid';
      return true;
    });

    let total = 0;
    const catMap = new Map<ExpenseCategory, number>();
    for (const e of inScope) {
      total += e.amountInBase;
      catMap.set(e.category, (catMap.get(e.category) ?? 0) + e.amountInBase);
    }

    const sortedCats = Array.from(catMap.entries())
      .map(([cat, sum]) => ({ cat, total: sum }))
      .sort((a, b) => b.total - a.total);

    const filtered = activeTrip.expenses.filter((e) => {
      if (filterDay !== 'all' && String(e.dayNumber ?? '') !== filterDay) return false;
      if (filterCat !== 'all' && e.category !== filterCat) return false;
      if (filterStatus !== 'all' && e.status !== filterStatus) return false;
      return true;
    });

    return { scopedTotal: total, categoryTotals: sortedCats, filteredExpenses: filtered };
  }, [activeTrip, budgetScope, filterDay, filterCat, filterStatus]);

  const phraseCards = activeTrip?.guide.phraseCards ?? [];
  const activePhraseIndex = activePhrase
    ? phraseCards.findIndex((c) => c.id === activePhrase.id)
    : -1;

  const goPrevPhrase = useCallback(() => {
    if (phraseCards.length <= 1 || activePhraseIndex < 0) return;
    const prevIdx = (activePhraseIndex - 1 + phraseCards.length) % phraseCards.length;
    setActivePhrase(phraseCards[prevIdx]);
  }, [phraseCards, activePhraseIndex]);

  const goNextPhrase = useCallback(() => {
    if (phraseCards.length <= 1 || activePhraseIndex < 0) return;
    const nextIdx = (activePhraseIndex + 1) % phraseCards.length;
    setActivePhrase(phraseCards[nextIdx]);
  }, [phraseCards, activePhraseIndex]);

  useEffect(() => {
    if (!activePhrase) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActivePhrase(null);
      else if (e.key === 'ArrowLeft') goPrevPhrase();
      else if (e.key === 'ArrowRight') goNextPhrase();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePhrase, goPrevPhrase, goNextPhrase]);

  const handlePhraseTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    phraseTouchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handlePhraseTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = phraseTouchStartRef.current;
    phraseTouchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) goNextPhrase();
      else goPrevPhrase();
    }
  };

  if (!activeTrip || !cur) return null;

  const availableCurrencies = Array.from(
    new Set([localCurrency, baseCurrency, ...(secondaryCurrency ? [secondaryCurrency] : [])])
  );

  const autoConvertedBase = useMemo(() => {
    const num = parseFloat(expAmount);
    if (!Number.isFinite(num)) return 0;
    return Math.round(convertCurrency(num, expCurrency, baseCurrency, rates, baseCurrency) * 100) / 100;
  }, [expAmount, expCurrency, baseCurrency, rates]);

  const getDefaultExpenseDay = () => {
    const phase = computeTripPhase(activeTrip);
    if (phase.kind === 'during') return phase.dayNumber;
    return activeTrip.days[0]?.dayNumber ?? 1;
  };

  const openNewExpense = () => {
    setEditingExpenseId(null);
    setExpTitle('');
    setExpCategory('food');
    setExpAmount('');
    setExpCurrency(localCurrency);
    setExpManualBase(false);
    setExpBaseOverride('');
    setExpDay(getDefaultExpenseDay());
    setExpStatus('spent');
    setExpMethod('card');
    setExpNote('');
    setExpenseSheetOpen(true);
  };

  const openExpenseFromFx = (
    amount: number,
    opts?: { category?: ExpenseCategory; note?: string }
  ) => {
    if (!Number.isFinite(amount) || amount <= 0) return;
    const formattedAmount =
      (rates[localCurrency] ?? 1) >= 50 && Math.abs(amount - Math.round(amount)) < 0.01
        ? String(Math.round(amount))
        : String(Math.round(amount * 100) / 100);
    setEditingExpenseId(null);
    setExpTitle('');
    setExpCategory(opts?.category ?? 'food');
    setExpAmount(formattedAmount);
    setExpCurrency(localCurrency);
    setExpManualBase(false);
    setExpBaseOverride('');
    setExpDay(getDefaultExpenseDay());
    setExpStatus('spent');
    setExpMethod('card');
    setExpNote(opts?.note ?? '');
    setExpenseSheetOpen(true);
  };

  const openEditExpense = (exp: TripExpense) => {
    const expectedAutoBase =
      Math.round(convertCurrency(exp.amount, exp.currency, baseCurrency, rates, baseCurrency) * 100) /
      100;
    const hasCustomBase =
      exp.currency !== baseCurrency &&
      Number.isFinite(exp.amountInBase) &&
      Math.abs(exp.amountInBase - expectedAutoBase) > 0.02;

    setEditingExpenseId(exp.id);
    setExpTitle(exp.title);
    setExpCategory(exp.category);
    setExpAmount(String(exp.amount));
    setExpCurrency(exp.currency);
    setExpManualBase(hasCustomBase);
    setExpBaseOverride(hasCustomBase ? String(exp.amountInBase) : '');
    setExpDay(exp.dayNumber ?? 1);
    setExpStatus(exp.status);
    setExpMethod(exp.paymentMethod ?? 'card');
    setExpNote(exp.note ?? '');
    setExpenseSheetOpen(true);
  };

  const handleSaveExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(expAmount);
    if (!expTitle.trim() || !Number.isFinite(amount) || amount <= 0) return;
    const baseVal = expManualBase
      ? parseFloat(expBaseOverride) || autoConvertedBase
      : autoConvertedBase;
    const matchedDay = activeTrip.days.find((d) => d.dayNumber === expDay);
    const date = matchedDay?.date ?? activeTrip.startDate;

    updateActiveTrip((prev) => {
      if (editingExpenseId) {
        return {
          ...prev,
          expenses: prev.expenses.map((ex) =>
            ex.id === editingExpenseId
              ? {
                  ...ex,
                  title: expTitle.trim(),
                  category: expCategory,
                  amount,
                  currency: expCurrency,
                  amountInBase: Math.round(baseVal * 100) / 100,
                  dayNumber: expDay,
                  date,
                  status: expStatus,
                  paymentMethod: expMethod,
                  note: expNote.trim() || undefined,
                }
              : ex
          ),
        };
      }
      const nextExp: TripExpense = {
        id: generateId('exp'),
        date,
        dayNumber: expDay,
        title: expTitle.trim(),
        category: expCategory,
        amount,
        currency: expCurrency,
        amountInBase: Math.round(baseVal * 100) / 100,
        paymentMethod: expMethod,
        status: expStatus,
        note: expNote.trim() || undefined,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        expenses: [nextExp, ...prev.expenses],
      };
    });

    setExpenseSheetOpen(false);
    showToast(editingExpenseId ? '已更新账目' : '已记一笔', 'success');
  };

  const handleDeleteExpense = (id: string) => {
    const targetTripId = activeTrip.id;
    const removedIdx = activeTrip.expenses.findIndex((ex) => ex.id === id);
    if (removedIdx < 0) return;
    const removed = activeTrip.expenses[removedIdx];
    updateTripById(targetTripId, (prev) => ({
      ...prev,
      expenses: prev.expenses.filter((ex) => ex.id !== id),
    }));
    showToast(`已删除「${removed.title}」`, 'default', {
      durationMs: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          updateTripById(targetTripId, (prev) => {
            if (prev.expenses.some((ex) => ex.id === removed.id)) return prev;
            const next = [...prev.expenses];
            const insertAt = Math.min(removedIdx, next.length);
            next.splice(insertAt, 0, removed);
            return { ...prev, expenses: next };
          });
        },
      },
    });
  };

  const cycleExpenseStatus = (exp: TripExpense) => {
    const nextMap: Record<ExpenseStatus, ExpenseStatus> = {
      planned: 'spent',
      spent: 'prepaid',
      prepaid: 'planned',
    };
    const nextStatus = nextMap[exp.status];
    updateActiveTrip((prev) => ({
      ...prev,
      expenses: prev.expenses.map((ex) => (ex.id === exp.id ? { ...ex, status: nextStatus } : ex)),
    }));
    showToast(`已切换为「${STATUS_LABEL[nextStatus].label}」`);
  };

  const handleSaveBudget = (result: BudgetEditResult) => {
    updateActiveTrip((prev) => ({
      ...prev,
      currency: {
        ...prev.currency,
        budgetTotal: result.budgetTotal,
        budgetByCategory: result.budgetByCategory,
      },
    }));
    setBudgetSheetOpen(false);
    showToast('预算已更新', 'success');
  };

  // --- FX handlers ---
  const handleFxChange = (source: 'local' | 'base' | 'secondary', rawValue: string) => {
    const num = parseFloat(rawValue);
    if (source === 'local') {
      setFxLocal(rawValue);
      if (!Number.isFinite(num)) {
        setFxBase('');
        setFxSecondary('');
        return;
      }
      setFxBase(convertCurrency(num, localCurrency, baseCurrency, rates, baseCurrency).toFixed(2));
      if (secondaryCurrency) {
        setFxSecondary(convertCurrency(num, localCurrency, secondaryCurrency, rates, baseCurrency).toFixed(2));
      }
    } else if (source === 'base') {
      setFxBase(rawValue);
      if (!Number.isFinite(num)) {
        setFxLocal('');
        setFxSecondary('');
        return;
      }
      const l = convertCurrency(num, baseCurrency, localCurrency, rates, baseCurrency);
      setFxLocal((rates[localCurrency] ?? 1) >= 50 ? String(Math.round(l)) : l.toFixed(2));
      if (secondaryCurrency) {
        setFxSecondary(convertCurrency(num, baseCurrency, secondaryCurrency, rates, baseCurrency).toFixed(2));
      }
    } else if (source === 'secondary' && secondaryCurrency) {
      setFxSecondary(rawValue);
      if (!Number.isFinite(num)) {
        setFxLocal('');
        setFxBase('');
        return;
      }
      const l = convertCurrency(num, secondaryCurrency, localCurrency, rates, baseCurrency);
      setFxLocal((rates[localCurrency] ?? 1) >= 50 ? String(Math.round(l)) : l.toFixed(2));
      setFxBase(convertCurrency(num, secondaryCurrency, baseCurrency, rates, baseCurrency).toFixed(2));
    }
  };

  const handleSaveRates = (e: React.FormEvent) => {
    e.preventDefault();
    const nextLocalRate = parseFloat(rateLocalInput);
    const nextSecRate = secondaryCurrency ? parseFloat(rateSecondaryInput) : undefined;
    if (!Number.isFinite(nextLocalRate) || nextLocalRate <= 0) {
      showToast('请输入有效的汇率数字', 'error');
      return;
    }
    const nextRates: Record<string, number> = {
      ...rates,
      [baseCurrency]: 1,
      [localCurrency]: nextLocalRate,
    };
    if (secondaryCurrency && nextSecRate && Number.isFinite(nextSecRate) && nextSecRate > 0) {
      nextRates[secondaryCurrency] = nextSecRate;
    }
    updateActiveTrip((prev) => ({
      ...prev,
      currency: {
        ...prev.currency,
        ratesFromBase: nextRates,
      },
    }));
    const curLocal = parseFloat(fxLocal);
    if (Number.isFinite(curLocal)) {
      setFxBase(convertCurrency(curLocal, localCurrency, baseCurrency, nextRates, baseCurrency).toFixed(2));
      if (secondaryCurrency) {
        setFxSecondary(convertCurrency(curLocal, localCurrency, secondaryCurrency, nextRates, baseCurrency).toFixed(2));
      }
    }
    setEditingRates(false);
    showToast('离线汇率已更新', 'success');
  };

  const handleCreatePhrase = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPhraseLabel.trim() || !newPhraseLocal.trim() || !newPhraseTrans.trim()) return;
    updateActiveTrip((prev) => ({
      ...prev,
      guide: {
        ...prev.guide,
        phraseCards: [
          {
            id: generateId('phr'),
            label: newPhraseLabel.trim(),
            localText: newPhraseLocal.trim(),
            phonetic: newPhrasePhonetic.trim() || undefined,
            translation: newPhraseTrans.trim(),
            context: newPhraseContext.trim() || undefined,
            urgent: newPhraseUrgent,
          },
          ...prev.guide.phraseCards,
        ],
      },
    }));
    setNewPhraseLabel('');
    setNewPhraseLocal('');
    setNewPhrasePhonetic('');
    setNewPhraseTrans('');
    setNewPhraseContext('');
    setNewPhraseUrgent(false);
    setPhraseSheetOpen(false);
    showToast('已添加沟通大字卡', 'success');
  };

  const budgetTotal = cur.budgetTotal ?? 0;
  const budgetPct = budgetTotal > 0 ? Math.min(100, Math.round((scopedTotal / budgetTotal) * 100)) : 0;
  const overBudget = budgetTotal > 0 && scopedTotal > budgetTotal;

  const quickLocalChips =
    (rates[localCurrency] ?? 1) >= 50
      ? [500, 1000, 3000, 5000, 10000, 30000]
      : [10, 50, 100, 250, 500, 1000];

  const fxLocalNum = parseFloat(fxLocal) || 0;
  const tipLocal = fxLocalNum * (selectedTipPct / 100);
  const totalWithTipLocal = fxLocalNum + tipLocal;
  const totalWithTipBase = convertCurrency(totalWithTipLocal, localCurrency, baseCurrency, rates, baseCurrency);

  return (
    <div className="w-full">
      {/* Scrollable Page Title Header */}
      <header className="safe-top px-4 pb-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-[20px] font-bold tracking-tight text-[#14181F] dark:text-[#F3F4F6] leading-snug">
              记账与离线工具
            </h1>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] leading-snug">
              预算追踪 · 三币速算 · 避坑指南与全屏大字沟通卡
            </p>
          </div>
          {subTab === 'budget' && (
            <button
              id="btn-add-expense"
              type="button"
              onClick={openNewExpense}
              className="shrink-0 min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-4 h-4" />
              记一笔
            </button>
          )}
          {subTab === 'guide' && (
            <button
              type="button"
              onClick={() => setPhraseSheetOpen(true)}
              className="shrink-0 min-h-[44px] px-3 rounded-xl bg-[var(--accent-btn)] text-white text-xs font-semibold flex items-center gap-1"
            >
              <Plus className="w-4 h-4" />
              新大字卡
            </button>
          )}
        </div>
      </header>

      {/* Sticky 3-Way Segmented Control (Opaque canvas below standalone-top-shield) */}
      <div className="sticky sticky-below-shield z-30 top-header-bar border-b border-black/[0.06] dark:border-white/[0.07] px-4 py-2">
        <div className="grid grid-cols-3 p-1 rounded-2xl bg-black/[0.05] dark:bg-white/[0.07]">
          {[
            { key: 'budget' as const, label: '记账与预算' },
            { key: 'fx' as const, label: '离线汇率' },
            { key: 'guide' as const, label: '指南与大字卡' },
          ].map((tab) => (
            <button
              key={tab.key}
              id={`tools-subtab-${tab.key}`}
              type="button"
              onClick={() => setSubTab(tab.key)}
              className={`relative min-h-[44px] rounded-xl text-xs font-semibold transition-all ${
                subTab === tab.key
                  ? isVibrant
                    ? 'bg-white dark:bg-[#1E2430] text-[var(--accent-text)] shadow-sm'
                    : 'bg-white dark:bg-[#1E2430] text-[#14181F] dark:text-[#F3F4F6] shadow-sm'
                  : 'text-[#5B6472] dark:text-[#9CA3AF]'
              }`}
            >
              {tab.label}
              {subTab === tab.key && isVibrant && (
                <span
                  aria-hidden="true"
                  className="vibrant-only absolute bottom-1 left-1/2 -translate-x-1/2 w-5 h-[2.5px] rounded-full bg-[var(--accent-btn)]"
                />
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 pt-4 space-y-4">
        {/* ================= SUB-TAB 1: BUDGET & EXPENSES ================= */}
        {subTab === 'budget' && (
          <>
            {/* Budget Overview Card */}
            <section
              className={`surface-card rounded-2xl ${
                isVibrant ? 'overflow-hidden' : 'p-4 space-y-3.5'
              }`}
            >
              <div
                className={
                  isVibrant
                    ? 'relative overflow-hidden hero-gradient text-white p-4 space-y-3.5'
                    : 'space-y-3.5'
                }
              >
                {isVibrant && (
                  <>
                    <span
                      aria-hidden="true"
                      className="vibrant-only pointer-events-none absolute -right-10 -top-12 w-40 h-40 rounded-full bg-white/15 blur-2xl"
                    />
                    <span
                      aria-hidden="true"
                      className="vibrant-only pointer-events-none absolute -left-8 -bottom-10 w-32 h-32 rounded-full bg-white/10 blur-2xl"
                    />
                  </>
                )}

                <div className="relative z-10 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span
                      className={`text-xs font-semibold ${
                        isVibrant ? 'text-white/85' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                      }`}
                    >
                      统计口径
                    </span>
                    <div
                      className={`flex gap-1 ${
                        isVibrant ? 'p-0.5 rounded-xl bg-black/15 backdrop-blur-sm' : ''
                      }`}
                    >
                      {[
                        { key: 'committed' as const, label: '实付+预付' },
                        { key: 'spent' as const, label: '仅实付' },
                        { key: 'all' as const, label: '含计划' },
                      ].map((s) => (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => setBudgetScope(s.key)}
                          className={`min-h-[44px] px-2.5 rounded-xl text-xs font-semibold transition-all ${
                            budgetScope === s.key
                              ? isVibrant
                                ? 'bg-white/25 text-white border border-white/35 backdrop-blur-sm shadow-sm'
                                : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : isVibrant
                                ? 'text-white/80 hover:text-white'
                                : 'bg-black/[0.05] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB]'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <p
                        className={`text-2xl font-extrabold tracking-tight tabular-nums ${
                          isVibrant ? 'text-white' : 'text-[#14181F] dark:text-[#F3F4F6]'
                        }`}
                      >
                        {formatMoney(scopedTotal, baseCurrency)}
                      </p>
                      {secondaryCurrency && (
                        <p
                          className={`text-xs tabular-nums mt-0.5 ${
                            isVibrant ? 'text-white/85' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                          }`}
                        >
                          约合{' '}
                          {formatMoney(
                            convertCurrency(scopedTotal, baseCurrency, secondaryCurrency, rates, baseCurrency),
                            secondaryCurrency
                          )}
                        </p>
                      )}
                    </div>
                    {budgetTotal > 0 && (
                      <div className="text-right tabular-nums">
                        <p
                          className={`text-xs ${
                            isVibrant ? 'text-white/85' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                          }`}
                        >
                          总预算 {formatMoney(budgetTotal, baseCurrency)}
                        </p>
                        <p
                          className={`text-xs font-bold mt-1 ${
                            isVibrant
                              ? overBudget
                                ? 'inline-flex items-center px-2 py-0.5 rounded-full bg-black/30 text-amber-200 border border-amber-300/45'
                                : 'inline-flex items-center px-2 py-0.5 rounded-full bg-black/20 text-emerald-100 border border-emerald-200/35'
                              : overBudget
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {overBudget
                            ? `超支 ${formatMoney(scopedTotal - budgetTotal, baseCurrency)}`
                            : `剩余 ${formatMoney(budgetTotal - scopedTotal, baseCurrency)}`}
                        </p>
                      </div>
                    )}
                  </div>

                  {budgetTotal > 0 ? (
                    <div className="space-y-1.5">
                      <div
                        className={`w-full h-2.5 rounded-full overflow-hidden ${
                          isVibrant ? 'bg-black/20' : 'bg-black/[0.06] dark:bg-white/[0.08]'
                        }`}
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isVibrant
                              ? overBudget
                                ? 'bg-amber-300'
                                : 'bg-white'
                              : overBudget
                                ? 'bg-[var(--danger)]'
                                : budgetPct >= 85
                                  ? 'bg-amber-500'
                                  : 'bg-sky-600 dark:bg-sky-400'
                          }`}
                          style={{ width: `${budgetPct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <p
                          className={`text-xs tabular-nums ${
                            isVibrant ? 'text-white/85' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                          }`}
                        >
                          已使用 {Math.round((scopedTotal / budgetTotal) * 100)}%
                        </p>
                        <button
                          id="btn-edit-budget"
                          type="button"
                          onClick={() => setBudgetSheetOpen(true)}
                          className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors active:scale-[0.98] ${
                            isVibrant
                              ? 'bg-white/18 hover:bg-white/25 text-white border border-white/25 backdrop-blur-sm'
                              : 'bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[#14181F] dark:text-[#F3F4F6]'
                          }`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          编辑预算
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <p
                        className={`text-xs ${
                          isVibrant ? 'text-white/80' : 'text-[#5B6472] dark:text-[#9CA3AF]'
                        }`}
                      >
                        暂未设置总预算上限
                      </p>
                      <button
                        id="btn-edit-budget"
                        type="button"
                        onClick={() => setBudgetSheetOpen(true)}
                        className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors active:scale-[0.98] ${
                          isVibrant
                            ? 'bg-white/18 hover:bg-white/25 text-white border border-white/25 backdrop-blur-sm'
                            : 'bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[#14181F] dark:text-[#F3F4F6]'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        编辑预算
                      </button>
                    </div>
                  )}

                  {/* Multi-Color Stacked Category Breakdown Bar */}
                  {isVibrant && categoryTotals.length > 0 && scopedTotal > 0 && (
                    <div className="vibrant-only space-y-1.5 pt-0.5">
                      <div className="flex items-center justify-between text-xs font-semibold text-white/85">
                        <span>支出构成</span>
                        <span className="tabular-nums">{categoryTotals.length} 个分类</span>
                      </div>
                      <div
                        aria-label="分类支出多色堆叠占比条"
                        className="flex w-full h-2.5 rounded-full overflow-hidden gap-[1px] bg-black/20 p-[1px]"
                      >
                        {categoryTotals.map(({ cat, total }) => {
                          const share = (total / scopedTotal) * 100;
                          const catVisual = resolveExpenseVisual(cat);
                          return (
                            <span
                              key={cat}
                              title={`${catVisual.label} ${Math.round(share)}%`}
                              className="h-full first:rounded-l-full last:rounded-r-full transition-all duration-300"
                              style={{
                                width: `${share}%`,
                                minWidth: '4px',
                                backgroundColor: catVisual.color,
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Category Horizontal Bar Chart */}
              {categoryTotals.length > 0 && (
                <div
                  className={
                    isVibrant
                      ? 'p-4 space-y-2.5'
                      : 'pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5'
                  }
                >
                  <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">分类占比</p>
                  {categoryTotals.map(({ cat, total }) => {
                    const pct = scopedTotal > 0 ? Math.round((total / scopedTotal) * 100) : 0;
                    const catBudget = cur.budgetByCategory?.[cat];
                    const catVisual = resolveExpenseVisual(cat);
                    const CatIcon = catVisual.icon;
                    return (
                      <div key={cat} className="space-y-1">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#14181F] dark:text-[#E5E7EB]">
                            <CatIcon className={`w-3.5 h-3.5 shrink-0 ${catVisual.iconCls}`} />
                            {catVisual.label}
                            <span className="text-[#5B6472] dark:text-[#9CA3AF]">{pct}%</span>
                          </span>
                          <span className="font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                            {formatMoney(total, baseCurrency)}
                            {catBudget ? (
                              <span className="text-[#5B6472] dark:text-[#9CA3AF] font-normal">
                                {' '}
                                / {formatMoney(catBudget, baseCurrency)}
                              </span>
                            ) : null}
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-black/[0.05] dark:bg-white/[0.07] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(4, pct)}%`,
                              backgroundColor: catVisual.color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Expense Filters */}
            <section className="flex gap-2 overflow-x-auto no-scrollbar">
              <select
                aria-label="按天筛选"
                value={filterDay}
                onChange={(e) => setFilterDay(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-2.5 rounded-xl surface-card text-[16px] font-medium outline-none"
              >
                <option value="all">全部天数</option>
                {activeTrip.days.map((d) => (
                  <option key={d.dayNumber} value={String(d.dayNumber)}>
                    Day {d.dayNumber}
                  </option>
                ))}
              </select>
              <select
                aria-label="按分类筛选"
                value={filterCat}
                onChange={(e) => setFilterCat(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-2.5 rounded-xl surface-card text-[16px] font-medium outline-none"
              >
                <option value="all">全部分类</option>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {resolveExpenseVisual(c).label}
                  </option>
                ))}
              </select>
              <select
                aria-label="按状态筛选"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-2.5 rounded-xl surface-card text-[16px] font-medium outline-none"
              >
                <option value="all">全部状态</option>
                <option value="spent">实付</option>
                <option value="prepaid">预付</option>
                <option value="planned">计划</option>
              </select>
            </section>

            {/* Expense List */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5">
                  <Receipt className="w-4 h-4 text-[var(--accent-text)]" />
                  支出明细（{filteredExpenses.length}）
                </h2>
              </div>

              {filteredExpenses.length === 0 ? (
                <div className="surface-card rounded-2xl p-6 text-center text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">
                  暂无符合筛选条件的支出记录
                </div>
              ) : (
                filteredExpenses.map((exp) => {
                  const catVisual = resolveExpenseVisual(exp.category);
                  const CatIcon = catVisual.icon;
                  return (
                    <article
                      key={exp.id}
                      className="surface-card rounded-2xl p-3.5 flex items-start justify-between gap-3"
                    >
                      <div
                        className="min-w-0 flex-1 cursor-pointer flex items-start gap-2.5"
                        onClick={() => openEditExpense(exp)}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center mt-0.5 ${catVisual.badgeCls}`}
                        >
                          <CatIcon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">
                              {catVisual.label}
                            </span>
                            {exp.dayNumber && (
                              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                                · D{exp.dayNumber}
                              </span>
                            )}
                            {exp.paymentMethod && (
                              <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                                · {PAYMENT_LABEL[exp.paymentMethod]}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6] truncate">
                            {exp.title}
                          </p>
                          {exp.note && (
                            <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF] truncate">{exp.note}</p>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 text-right space-y-1">
                        <p className="text-sm font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                          {formatMoney(exp.amount, exp.currency)}
                        </p>
                        {exp.currency !== baseCurrency && (
                          <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                            ≈ {formatMoney(exp.amountInBase, baseCurrency)}
                          </p>
                        )}
                        <div className="flex items-center justify-end -mr-2 -mb-1.5">
                          <button
                            type="button"
                            onClick={() => cycleExpenseStatus(exp)}
                            aria-label={`切换 ${exp.title} 状态，当前为${STATUS_LABEL[exp.status].label}`}
                            className="min-w-[44px] min-h-[44px] px-1 flex items-center justify-center"
                          >
                            <span
                              className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                                STATUS_LABEL[exp.status].cls
                              }`}
                            >
                              {STATUS_LABEL[exp.status].label}
                            </span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </section>
          </>
        )}

        {/* ================= SUB-TAB 2: OFFLINE FX CALCULATOR ================= */}
        {subTab === 'fx' && (
          <>
            <section className="surface-card rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-[var(--accent-text)]" />
                  <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">三币联动速算</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRates((v) => !v)}
                  className="min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                  修改汇率
                </button>
              </div>

              {/* Rate Reference Banner */}
              <div className="px-3 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] text-xs text-[#5B6472] dark:text-[#D1D5DB] tabular-nums">
                当前离线基准：1 {baseCurrency} = {rates[localCurrency] ?? 1} {localCurrency}
                {secondaryCurrency ? ` · ${rates[secondaryCurrency] ?? 1} ${secondaryCurrency}` : ''}
              </div>

              {editingRates && (
                <form
                  onSubmit={handleSaveRates}
                  className="p-3 rounded-xl border border-[var(--accent-btn)]/30 bg-[var(--accent-soft)] space-y-2.5"
                >
                  <p className="text-xs font-semibold text-[var(--accent-text)]">
                    自定义离线汇率（以 1 {baseCurrency} 为基准）
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        1 {baseCurrency} = ? {localCurrency}
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={rateLocalInput}
                        onChange={(e) => setRateLocalInput(e.target.value)}
                        className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-[16px] tabular-nums outline-none"
                      />
                    </div>
                    {secondaryCurrency && (
                      <div>
                        <label className="block text-xs font-medium mb-1">
                          1 {baseCurrency} = ? {secondaryCurrency}
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={rateSecondaryInput}
                          onChange={(e) => setRateSecondaryInput(e.target.value)}
                          className="w-full min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-[16px] tabular-nums outline-none"
                        />
                      </div>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold"
                  >
                    保存离线汇率
                  </button>
                </form>
              )}

              {/* Linked Currency Inputs */}
              <div className="space-y-3">
                <div className="p-3 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] flex items-center justify-between gap-3">
                  <div className="shrink-0">
                    <p className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">{localCurrency}</p>
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">当地货币</p>
                  </div>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={fxLocal}
                    onChange={(e) => handleFxChange('local', e.target.value)}
                    className="w-full min-h-[44px] text-right text-2xl font-bold tabular-nums bg-transparent outline-none text-[#14181F] dark:text-[#F3F4F6]"
                    aria-label={localCurrency}
                  />
                </div>

                <div
                  className={`p-3 rounded-2xl flex items-center justify-between gap-3 transition-all ${
                    isVibrant
                      ? 'border border-[var(--accent)]/30 bg-gradient-to-r from-[var(--accent-soft)] via-[var(--accent-tint)] to-transparent shadow-[0_2px_12px_-6px_var(--accent)]'
                      : 'bg-black/[0.03] dark:bg-white/[0.05]'
                  }`}
                >
                  <div className="shrink-0">
                    <p className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">{baseCurrency}</p>
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">基准货币</p>
                  </div>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={fxBase}
                    onChange={(e) => handleFxChange('base', e.target.value)}
                    className="w-full min-h-[44px] text-right text-2xl font-bold tabular-nums bg-transparent outline-none text-[var(--accent-text)]"
                    aria-label={baseCurrency}
                  />
                </div>

                {secondaryCurrency && (
                  <div className="p-3 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] flex items-center justify-between gap-3">
                    <div className="shrink-0">
                      <p className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                        {secondaryCurrency}
                      </p>
                      <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">参考货币</p>
                    </div>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={fxSecondary}
                      onChange={(e) => handleFxChange('secondary', e.target.value)}
                      className="w-full min-h-[44px] text-right text-2xl font-bold tabular-nums bg-transparent outline-none text-[#14181F] dark:text-[#F3F4F6]"
                      aria-label={secondaryCurrency}
                    />
                  </div>
                )}
              </div>

              {/* Quick Local Amount Chips */}
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]">
                  常用 {localCurrency} 快捷金额
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {quickLocalChips.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => handleFxChange('local', String(amt))}
                      className="min-h-[44px] rounded-xl bg-black/[0.04] dark:bg-white/[0.07] text-xs font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6] active:scale-[0.97]"
                    >
                      {amt.toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              <button
                id="btn-fx-to-expense"
                type="button"
                disabled={fxLocalNum <= 0}
                onClick={() => openExpenseFromFx(fxLocalNum)}
                className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--accent-btn)] disabled:opacity-45 text-white text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                按当前金额记一笔（{formatMoney(fxLocalNum, localCurrency)}）
              </button>
            </section>

            {/* Tip Calculator Card */}
            <section className="surface-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">小费速算</h2>
                <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                  基于 {formatMoney(fxLocalNum, localCurrency)}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {TIP_PERCENTS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setSelectedTipPct(pct)}
                    className={`min-h-[44px] rounded-xl text-xs font-bold tabular-nums transition-colors ${
                      selectedTipPct === pct
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-black/[0.04] dark:bg-white/[0.08] text-[#14181F] dark:text-[#F3F4F6]'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05]">
                  <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">小费金额（{selectedTipPct}%）</p>
                  <p className="text-base font-bold tabular-nums mt-0.5 text-[#14181F] dark:text-[#F3F4F6]">
                    {formatMoney(tipLocal, localCurrency)}
                  </p>
                </div>
                <div
                  className={`p-3 rounded-xl transition-all ${
                    isVibrant
                      ? 'border border-[var(--accent)]/30 bg-gradient-to-br from-[var(--accent-soft)] to-[var(--accent-tint)] shadow-[0_2px_12px_-6px_var(--accent)]'
                      : 'bg-[var(--accent-soft)]'
                  }`}
                >
                  <p className="text-xs text-[var(--accent-text)] font-medium">含小费总计</p>
                  <p className="text-base font-bold tabular-nums mt-0.5 text-[var(--accent-text)]">
                    {formatMoney(totalWithTipLocal, localCurrency)}
                  </p>
                  <p className="text-xs text-[#5B6472] dark:text-[#D1D5DB] tabular-nums">
                    ≈ {formatMoney(totalWithTipBase, baseCurrency)}
                  </p>
                </div>
              </div>

              <button
                id="btn-tip-to-expense"
                type="button"
                disabled={totalWithTipLocal <= 0}
                onClick={() =>
                  openExpenseFromFx(totalWithTipLocal, {
                    category: 'food',
                    note: `含 ${selectedTipPct}% 小费（小费 ${formatMoney(tipLocal, localCurrency)}）`,
                  })
                }
                className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/30 disabled:opacity-45 text-sm font-semibold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                按含小费总额记一笔（{formatMoney(totalWithTipLocal, localCurrency)}）
              </button>
            </section>
          </>
        )}

        {/* ================= SUB-TAB 3: GUIDE, PHRASE CARDS & EMERGENCY ================= */}
        {subTab === 'guide' && (
          <>
            {/* Fullscreen Phrase Cards Grid */}
            <section aria-label="全屏超大字沟通卡" className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5">
                  <Languages className="w-4 h-4 text-[var(--accent-text)]" />
                  全屏超大字沟通卡
                </h2>
                <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">点击卡片全屏亮给对方看</span>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {activeTrip.guide.phraseCards.map((card) => {
                  const phraseSearchId = `tools-phrase-${card.id}`;
                  return (
                  <button
                    key={card.id}
                    id={`phrase-card-${card.id}`}
                    data-search-id={phraseSearchId}
                    type="button"
                    onClick={() => {
                      setPhraseDarkBg(false);
                      setActivePhrase(card);
                    }}
                    className={`relative overflow-hidden w-full text-left surface-card rounded-2xl p-4 active:scale-[0.99] transition-all ${
                      highlightedSearchId === phraseSearchId
                        ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                        : card.urgent
                          ? isVibrant
                            ? 'pl-[18px] ring-1 ring-rose-500/40'
                            : 'ring-1 ring-rose-500/40'
                          : ''
                    }`}
                  >
                    {card.urgent && isVibrant && (
                      <>
                        <span
                          aria-hidden="true"
                          className="vibrant-only absolute left-0 top-0 bottom-0 w-[3.5px] bg-rose-500"
                        />
                        <span
                          aria-hidden="true"
                          className="vibrant-only pointer-events-none absolute inset-0 bg-rose-500/[0.045] dark:bg-rose-400/[0.07]"
                        />
                      </>
                    )}
                    <div className="relative z-10 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {card.urgent && (
                            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)]">
                              重要
                            </span>
                          )}
                          <span className="text-xs font-bold text-[var(--accent-text)]">{card.label}</span>
                        </div>
                        <span className="text-xs text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1">
                          <Maximize2 className="w-3.5 h-3.5" />
                          全屏展示
                        </span>
                      </div>
                      <p className="text-base font-bold leading-snug text-[#14181F] dark:text-[#F3F4F6] whitespace-pre-line">
                        {card.localText}
                      </p>
                      <p className="text-[13px] text-[#5B6472] dark:text-[#9CA3AF]">{card.translation}</p>
                    </div>
                  </button>
                  );
                })}
              </div>
            </section>

            {/* Collapsible Tips */}
            {activeTrip.guide.tips.length > 0 && (
              <section aria-label="避坑锦囊" className="space-y-2.5">
                <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">避坑锦囊</h2>
                {activeTrip.guide.tips.map((tip) => {
                  const isOpen = Boolean(openTipIds[tip.id]);
                  const tipSearchId = `tools-tip-${tip.id}`;
                  return (
                    <div
                      key={tip.id}
                      data-search-id={tipSearchId}
                      className={`surface-card rounded-2xl overflow-hidden transition-all ${
                        highlightedSearchId === tipSearchId
                          ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                          : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenTipIds((prev) => ({ ...prev, [tip.id]: !prev[tip.id] }))
                        }
                        aria-expanded={isOpen}
                        className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-2 text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {tip.priority === 'critical' && (
                            <span className="shrink-0 text-xs font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                              必看
                            </span>
                          )}
                          <span className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] truncate">
                            {tip.title}
                          </span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-[#5B6472] shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <ul className="px-4 pb-4 pt-1 border-t border-black/[0.05] dark:border-white/[0.06] space-y-2 text-[13px] leading-relaxed text-[#14181F]/90 dark:text-[#D1D5DB] list-disc pl-8">
                          {tip.points.map((pt, idx) => (
                            <li key={idx}>{pt}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </section>
            )}

            {/* Insurance & Emergency Contacts */}
            <section aria-label="应急与保险" className="space-y-2.5">
              <h2 className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6] flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                保险与应急直拨
              </h2>

              {activeTrip.guide.emergency.insurance && (
                <div
                  data-search-id="tools-emergency-insurance"
                  className={`surface-card rounded-2xl p-4 space-y-2 transition-all ${
                    highlightedSearchId === 'tools-emergency-insurance'
                      ? 'ring-2 ring-[var(--accent)] search-highlight-ring'
                      : ''
                  }`}
                >
                  <p className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                    {activeTrip.guide.emergency.insurance.provider}
                  </p>
                  {activeTrip.guide.emergency.insurance.policyInfo && (
                    <p className="text-xs font-mono text-[#5B6472] dark:text-[#D1D5DB]">
                      {activeTrip.guide.emergency.insurance.policyInfo}
                    </p>
                  )}
                  {activeTrip.guide.emergency.insurance.coveragePeriod && (
                    <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                      保障期：{activeTrip.guide.emergency.insurance.coveragePeriod}
                    </p>
                  )}
                  {activeTrip.guide.emergency.insurance.coverageSummary && (
                    <p className="text-[13px] leading-relaxed text-[#14181F]/85 dark:text-[#D1D5DB]">
                      {activeTrip.guide.emergency.insurance.coverageSummary}
                    </p>
                  )}
                  {activeTrip.guide.emergency.insurance.hotline && (
                    <a
                      href={buildTelUrl(activeTrip.guide.emergency.insurance.hotline)}
                      className="mt-1 min-h-[44px] px-4 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-2"
                    >
                      <Phone className="w-4 h-4" />
                      拨打 24h 援助热线：{activeTrip.guide.emergency.insurance.hotline}
                    </a>
                  )}
                </div>
              )}

              <div className="surface-card rounded-2xl divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {activeTrip.guide.emergency.contacts.map((c, idx) => {
                  const contactSearchId = `tools-emergency-contact-${idx}`;
                  return (
                  <div
                    key={idx}
                    data-search-id={contactSearchId}
                    className={`p-3.5 flex items-center justify-between gap-3 transition-all ${
                      highlightedSearchId === contactSearchId
                        ? 'ring-2 ring-inset ring-[var(--accent)] bg-[var(--accent-soft)]/50 search-highlight-ring'
                        : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                        {c.label}
                      </p>
                      <p className="text-xs font-mono text-[var(--accent-text)] mt-0.5">{c.number}</p>
                      {c.note && (
                        <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5">{c.note}</p>
                      )}
                    </div>
                    <a
                      href={buildTelUrl(c.number)}
                      aria-label={`拨打 ${c.label}`}
                      className="shrink-0 min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Phone className="w-4 h-4" />
                      拨打
                    </a>
                  </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>

      {/* Add / Edit Expense BottomSheet */}
      <BottomSheet
        open={expenseSheetOpen}
        onClose={() => setExpenseSheetOpen(false)}
        title={editingExpenseId ? '编辑账目' : '快速记一笔'}
        subtitle={`基准货币 ${baseCurrency} · 自动按离线汇率折算`}
      >
        <form onSubmit={handleSaveExpense} className="space-y-3.5">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                金额 *
              </label>
              <input
                id="expense-amount-input"
                type="number"
                inputMode="decimal"
                step="any"
                required
                value={expAmount}
                onChange={(e) => {
                  setExpAmount(e.target.value);
                  if (expManualBase) {
                    setExpManualBase(false);
                    setExpBaseOverride('');
                  }
                }}
                placeholder="0"
                className="w-full min-h-[48px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-xl font-bold tabular-nums outline-none focus:border-[var(--accent-btn)]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                币种
              </label>
              <select
                value={expCurrency}
                onChange={(e) => {
                  setExpCurrency(e.target.value);
                  if (expManualBase) {
                    setExpManualBase(false);
                    setExpBaseOverride('');
                  }
                }}
                className="min-h-[48px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] font-bold outline-none"
              >
                {availableCurrencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Auto conversion preview + manual override */}
          <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#5B6472] dark:text-[#9CA3AF]">
                折算基准货币（{baseCurrency}）：
                <strong className="text-[#14181F] dark:text-[#F3F4F6] tabular-nums ml-1">
                  {formatMoney(autoConvertedBase, baseCurrency)}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setExpManualBase((v) => !v);
                  if (!expBaseOverride) setExpBaseOverride(String(autoConvertedBase));
                }}
                className="min-h-[44px] px-2 -my-2 text-[var(--accent-text)] font-semibold"
              >
                {expManualBase ? '恢复自动' : '手动微调'}
              </button>
            </div>
            {expManualBase && (
              <input
                type="number"
                step="any"
                value={expBaseOverride}
                onChange={(e) => setExpBaseOverride(e.target.value)}
                placeholder={`输入实际 ${baseCurrency} 入账金额`}
                className="w-full min-h-[44px] px-3 rounded-lg bg-white dark:bg-[#161A22] border border-black/10 dark:border-white/10 text-[16px] tabular-nums outline-none"
              />
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              消费说明 *
            </label>
            <input
              id="expense-title-input"
              type="text"
              required
              value={expTitle}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder="例如：岚山抹茶拿铁、打车回酒店"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none focus:border-[var(--accent-btn)]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              分类
            </label>
            <div className="flex flex-wrap gap-1.5">
              {EXPENSE_CATEGORIES.map((cat) => {
                const catVisual = resolveExpenseVisual(cat);
                const CatIcon = catVisual.icon;
                const active = expCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setExpCategory(cat)}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'bg-black/[0.04] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#D1D5DB]'
                    }`}
                  >
                    <CatIcon
                      className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-current' : catVisual.iconCls}`}
                    />
                    {catVisual.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                天数
              </label>
              <select
                value={expDay}
                onChange={(e) => setExpDay(Number(e.target.value))}
                className="w-full min-h-[44px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
              >
                {activeTrip.days.map((d) => (
                  <option key={d.dayNumber} value={d.dayNumber}>
                    Day {d.dayNumber}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                状态
              </label>
              <select
                value={expStatus}
                onChange={(e) => setExpStatus(e.target.value as ExpenseStatus)}
                className="w-full min-h-[44px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
              >
                <option value="spent">实付</option>
                <option value="prepaid">预付</option>
                <option value="planned">计划</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
                支付方式
              </label>
              <select
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                className="w-full min-h-[44px] px-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
              >
                {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_LABEL[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              备注（可选）
            </label>
            <input
              type="text"
              value={expNote}
              onChange={(e) => setExpNote(e.target.value)}
              placeholder="例如：含税、两人 AA"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>

          <button
            id="expense-submit-btn"
            type="submit"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
          >
            {editingExpenseId ? '保存账目修改' : '保存支出'}
          </button>

          {editingExpenseId && (
            <button
              type="button"
              onClick={() => {
                const targetId = editingExpenseId;
                setExpenseSheetOpen(false);
                handleDeleteExpense(targetId);
              }}
              className="w-full min-h-[44px] rounded-2xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" />
              删除这笔账目
            </button>
          )}
        </form>
      </BottomSheet>

      {/* Add Custom Phrase Card BottomSheet */}
      <BottomSheet
        open={phraseSheetOpen}
        onClose={() => setPhraseSheetOpen(false)}
        title="新增全屏沟通大字卡"
      >
        <form onSubmit={handleCreatePhrase} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              场景标签 *
            </label>
            <input
              type="text"
              required
              value={newPhraseLabel}
              onChange={(e) => setNewPhraseLabel(e.target.value)}
              placeholder="例如：不加香菜 / 找洗手间"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              当地语言原文（全屏超大字展示）*
            </label>
            <textarea
              rows={2}
              required
              value={newPhraseLocal}
              onChange={(e) => setNewPhraseLocal(e.target.value)}
              placeholder="输入给当地司机/店员看的大字原文"
              className="w-full p-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none resize-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              中文意思 *
            </label>
            <input
              type="text"
              required
              value={newPhraseTrans}
              onChange={(e) => setNewPhraseTrans(e.target.value)}
              placeholder="对应的中文含义"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              读音注音（可选）
            </label>
            <input
              type="text"
              value={newPhrasePhonetic}
              onChange={(e) => setNewPhrasePhonetic(e.target.value)}
              placeholder="罗马音或谐音提示"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1">
              使用场景说明（可选）
            </label>
            <input
              type="text"
              value={newPhraseContext}
              onChange={(e) => setNewPhraseContext(e.target.value)}
              placeholder="例如：餐厅入座前出示"
              className="w-full min-h-[44px] px-3 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/10 dark:border-white/10 text-[16px] outline-none"
            />
          </div>
          <label className="flex items-center gap-2 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={newPhraseUrgent}
              onChange={(e) => setNewPhraseUrgent(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent-btn)]"
            />
            <span className="text-xs font-medium text-[#14181F] dark:text-[#E5E7EB]">
              标记为重要卡片（如过敏 / 紧急求助）
            </span>
          </label>
          <button
            type="submit"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold"
          >
            添加沟通卡
          </button>
        </form>
      </BottomSheet>

      {/* Fullscreen High-Contrast Giant Phrase Card Modal */}
      {activePhrase && (
        <div
          id="fullscreen-phrase-modal"
          role="dialog"
          aria-modal="true"
          aria-label={activePhrase.label}
          onTouchStart={handlePhraseTouchStart}
          onTouchEnd={handlePhraseTouchEnd}
          className={`fixed inset-0 z-[85] flex flex-col justify-between p-6 safe-top safe-bottom transition-colors select-none ${
            phraseDarkBg ? 'bg-[#090B0E] text-white' : 'bg-white text-[#0D1015]'
          }`}
        >
          <div className="flex items-start justify-between gap-2 pt-2">
            <div className="min-w-0 flex-1 space-y-1">
              {(activePhrase.urgent || isPhraseWakeLockActive) && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activePhrase.urgent && (
                    <span className="shrink-0 px-2 py-0.5 rounded-full bg-rose-600 text-white text-xs font-bold">
                      IMPORTANT
                    </span>
                  )}
                  {isPhraseWakeLockActive && (
                    <span
                      id="phrase-wakelock-pill"
                      className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${
                        phraseDarkBg
                          ? 'bg-amber-400/15 border-amber-300/35 text-amber-200'
                          : 'bg-amber-500/12 border-amber-600/25 text-amber-800'
                      }`}
                    >
                      <Sun className="w-3 h-3 shrink-0" />
                      屏幕常亮
                    </span>
                  )}
                </div>
              )}
              <p className="text-sm font-bold opacity-80 truncate">{activePhrase.label}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setPhraseDarkBg((v) => !v)}
                className={`min-h-[44px] px-3 rounded-full text-xs font-semibold border ${
                  phraseDarkBg ? 'border-white/25 text-white' : 'border-black/15 text-[#14181F]'
                }`}
              >
                {phraseDarkBg ? '切白底' : '切黑底'}
              </button>
              <button
                id="close-phrase-modal-btn"
                type="button"
                onClick={() => setActivePhrase(null)}
                aria-label="关闭全屏沟通卡"
                className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center ${
                  phraseDarkBg ? 'bg-white/15 text-white' : 'bg-black/8 text-[#14181F]'
                }`}
              >
                <X className="w-6 h-6" />
              </button>
            </div>
          </div>

          <div className="my-auto py-6 space-y-6">
            <p className="text-[36px] sm:text-[46px] font-extrabold leading-[1.28] tracking-tight whitespace-pre-line break-words">
              {activePhrase.localText}
            </p>
            {activePhrase.phonetic && (
              <p className="text-base font-medium opacity-65 leading-relaxed">
                {activePhrase.phonetic}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <div
              className={`pt-4 border-t space-y-1 ${
                phraseDarkBg ? 'border-white/15' : 'border-black/10'
              }`}
            >
              <p className="text-base font-semibold">{activePhrase.translation}</p>
              {activePhrase.context && (
                <p className="text-xs opacity-65">场景：{activePhrase.context}</p>
              )}
            </div>

            {phraseCards.length > 0 && activePhraseIndex >= 0 && (
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 pt-1">
                <button
                  id="phrase-prev-btn"
                  type="button"
                  disabled={phraseCards.length <= 1}
                  onClick={goPrevPhrase}
                  className={`min-h-[48px] px-3 rounded-2xl text-sm font-bold flex items-center justify-center gap-1 transition-colors disabled:opacity-35 ${
                    phraseDarkBg
                      ? 'bg-white/15 active:bg-white/25 text-white'
                      : 'bg-black/[0.07] active:bg-black/12 text-[#0D1015]'
                  }`}
                >
                  <ChevronLeft className="w-4 h-4 shrink-0" />
                  上一张
                </button>
                <span
                  id="phrase-counter"
                  className="px-2 text-xs font-bold tabular-nums opacity-75 text-center"
                >
                  第 {activePhraseIndex + 1} / {phraseCards.length} 张
                </span>
                <button
                  id="phrase-next-btn"
                  type="button"
                  disabled={phraseCards.length <= 1}
                  onClick={goNextPhrase}
                  className={`min-h-[48px] px-3 rounded-2xl text-sm font-bold flex items-center justify-center gap-1 transition-colors disabled:opacity-35 ${
                    phraseDarkBg
                      ? 'bg-white/15 active:bg-white/25 text-white'
                      : 'bg-black/[0.07] active:bg-black/12 text-[#0D1015]'
                  }`}
                >
                  下一张
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <BudgetEditSheet
        open={budgetSheetOpen}
        onClose={() => setBudgetSheetOpen(false)}
        baseCurrency={baseCurrency}
        budgetTotal={cur.budgetTotal}
        budgetByCategory={cur.budgetByCategory}
        onSave={handleSaveBudget}
      />
    </div>
  );
};
