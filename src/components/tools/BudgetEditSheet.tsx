import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator } from 'lucide-react';
import type { ExpenseCategory } from '../../types/trip';
import { resolveExpenseVisual } from '../../lib/icons';
import { BottomSheet } from '../ui/BottomSheet';

export interface BudgetEditResult {
  budgetTotal: number | undefined;
  budgetByCategory: Partial<Record<ExpenseCategory, number>> | undefined;
}

export interface BudgetEditSheetProps {
  open: boolean;
  onClose: () => void;
  baseCurrency: string;
  budgetTotal?: number;
  budgetByCategory?: Partial<Record<ExpenseCategory, number>>;
  onSave: (result: BudgetEditResult) => void;
}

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

const INPUT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] tabular-nums transition-colors';

function parsePositiveNumber(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number.parseFloat(trimmed);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.round(num * 100) / 100;
}

function formatNumberPlain(value: number): string {
  return Number(value.toFixed(2)).toString();
}

export const BudgetEditSheet: React.FC<BudgetEditSheetProps> = ({
  open,
  onClose,
  baseCurrency,
  budgetTotal,
  budgetByCategory,
  onSave,
}) => {
  const [totalInput, setTotalInput] = useState('');
  const [catInputs, setCatInputs] = useState<Record<ExpenseCategory, string>>(() => {
    const init = {} as Record<ExpenseCategory, string>;
    for (const cat of EXPENSE_CATEGORIES) {
      init[cat] = '';
    }
    return init;
  });

  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setTotalInput(
        typeof budgetTotal === 'number' && budgetTotal > 0 ? formatNumberPlain(budgetTotal) : ''
      );
      const nextCats = {} as Record<ExpenseCategory, string>;
      for (const cat of EXPENSE_CATEGORIES) {
        const val = budgetByCategory?.[cat];
        nextCats[cat] = typeof val === 'number' && val > 0 ? formatNumberPlain(val) : '';
      }
      setCatInputs(nextCats);
    }
    prevOpenRef.current = open;
  }, [open, budgetTotal, budgetByCategory]);

  const categorySum = useMemo(() => {
    let sum = 0;
    for (const cat of EXPENSE_CATEGORIES) {
      const val = parsePositiveNumber(catInputs[cat] ?? '');
      if (val !== undefined) sum += val;
    }
    return Math.round(sum * 100) / 100;
  }, [catInputs]);

  const parsedTotal = parsePositiveNumber(totalInput);
  const showApplySumBtn =
    categorySum > 0 && (parsedTotal === undefined || Math.abs(parsedTotal - categorySum) >= 0.01);

  const handleApplySumToTotal = () => {
    if (categorySum <= 0) return;
    setTotalInput(formatNumberPlain(categorySum));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextTotal = parsePositiveNumber(totalInput);
    const nextByCat: Partial<Record<ExpenseCategory, number>> = {};
    for (const cat of EXPENSE_CATEGORIES) {
      const val = parsePositiveNumber(catInputs[cat] ?? '');
      if (val !== undefined) {
        nextByCat[cat] = val;
      }
    }
    onSave({
      budgetTotal: nextTotal,
      budgetByCategory: Object.keys(nextByCat).length > 0 ? nextByCat : undefined,
    });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="编辑行程预算"
      subtitle={`基准币种：${baseCurrency} · 所有金额均按 ${baseCurrency} 统计`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Total Budget */}
        <div className="p-3.5 rounded-2xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="budget-total-input"
              className="text-xs font-bold text-[#14181F] dark:text-[#F3F4F6]"
            >
              总预算（{baseCurrency}）
            </label>
            <span className="text-[11px] text-[#5B6472] dark:text-[#9CA3AF]">
              留空表示不设上限
            </span>
          </div>
          <input
            id="budget-total-input"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={totalInput}
            onChange={(e) => setTotalInput(e.target.value)}
            placeholder={`例如：3000`}
            className={INPUT_CLS}
          />
        </div>

        {/* Category Budgets */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-[#14181F] dark:text-[#F3F4F6]">
              分类预算（可选）
            </h3>
            <span className="text-[11px] text-[#5B6472] dark:text-[#9CA3AF]">
              留空或 0 不单独限额
            </span>
          </div>

          <div className="space-y-2">
            {EXPENSE_CATEGORIES.map((cat) => {
              const visual = resolveExpenseVisual(cat);
              const Icon = visual.icon;
              return (
                <div
                  key={cat}
                  className="flex items-center gap-3 p-2.5 rounded-xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06]"
                >
                  <label
                    htmlFor={`budget-cat-${cat}`}
                    className="flex items-center gap-2 w-24 shrink-0 text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB]"
                  >
                    <span
                      aria-hidden="true"
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${visual.badgeCls}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="truncate">{visual.label}</span>
                  </label>
                  <input
                    id={`budget-cat-${cat}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    value={catInputs[cat] ?? ''}
                    onChange={(e) =>
                      setCatInputs((prev) => ({
                        ...prev,
                        [cat]: e.target.value,
                      }))
                    }
                    placeholder={`不限额`}
                    className={`${INPUT_CLS} flex-1 text-right`}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Sticky Bottom Summary & Save Bar */}
        <div className="sticky -bottom-4 -mx-5 px-5 pt-3 pb-4 bg-[#FFFFFF]/95 dark:bg-[#161A22]/95 backdrop-blur-sm border-t border-black/[0.08] dark:border-white/[0.09] space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[#5B6472] dark:text-[#9CA3AF] font-medium">分类预算合计</span>
            <span className="font-bold text-[#14181F] dark:text-[#F3F4F6] tabular-nums">
              {formatNumberPlain(categorySum)} {baseCurrency}
            </span>
          </div>

          {showApplySumBtn && (
            <button
              type="button"
              onClick={handleApplySumToTotal}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
            >
              <Calculator className="w-3.5 h-3.5" />
              用分类合计设为总预算（{formatNumberPlain(categorySum)} {baseCurrency}）
            </button>
          )}

          <button
            type="submit"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold shadow-sm active:scale-[0.99] transition-transform"
          >
            保存预算设置
          </button>
        </div>
      </form>
    </BottomSheet>
  );
};
