import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2, Utensils } from 'lucide-react';
import type { MealStatus, MealType, TripMeal } from '../../types/trip';
import { generateId } from '../../lib/ios';
import { BottomSheet } from '../ui/BottomSheet';

export interface MealEditSheetProps {
  open: boolean;
  onClose: () => void;
  dayNumber: number;
  dayDate: string;
  meal: TripMeal | null;
  onSave: (meal: TripMeal, isNew: boolean) => void;
  onDelete?: (mealId: string) => void;
}

interface MealOptionDraft {
  key: string;
  name: string;
  description: string;
  priceRange: string;
  mapQuery: string;
  status?: MealStatus;
  confirmationCode?: string;
  address?: string;
  phone?: string;
  dressCode?: string;
  bookedUnder?: string;
  partySize?: number;
  notes?: string;
}

interface MealDraft {
  id: string;
  type: MealType;
  status: MealStatus;
  title: string;
  time: string;
  partySize: string;
  confirmationCode: string;
  bookedUnder: string;
  dressCode: string;
  priceRange: string;
  address: string;
  originalAddress: string;
  originalMapQuery?: string;
  phone: string;
  notes: string;
  options: MealOptionDraft[];
}

const MEAL_TYPE_OPTIONS: Array<{ value: MealType; label: string }> = [
  { value: 'breakfast', label: '早餐' },
  { value: 'lunch', label: '午餐' },
  { value: 'dinner', label: '晚餐' },
  { value: 'snack', label: '加餐/甜品' },
];

const MEAL_STATUS_OPTIONS: Array<{ value: MealStatus; label: string }> = [
  { value: 'confirmed', label: '已预订' },
  { value: 'pending', label: '待确认' },
  { value: 'recommended', label: '推荐' },
  { value: 'alternative', label: '备选' },
];

const INPUT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] transition-colors';

const SELECT_CLS =
  'w-full min-h-[44px] px-3 rounded-xl bg-[#F4F3EF] dark:bg-[#1E2430] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] outline-none focus:border-[var(--accent)] transition-colors';

const TEXTAREA_CLS =
  'w-full p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.06] border border-black/10 dark:border-white/10 text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/70 dark:placeholder:text-[#9CA3AF]/60 outline-none focus:border-[var(--accent)] resize-y transition-colors';

const LABEL_CLS = 'block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF] mb-1';

function resolveNextMealMapQuery(
  address: string,
  originalAddress: string,
  originalMapQuery?: string
): string | undefined {
  const nextAddr = address.trim();
  const origAddr = originalAddress.trim();
  const origMap = originalMapQuery?.trim() || undefined;
  if (nextAddr === origAddr) {
    return origMap;
  }
  const hadCustomMapQuery = Boolean(origMap && (!origAddr || origMap !== origAddr));
  if (hadCustomMapQuery) {
    return origMap;
  }
  return nextAddr || undefined;
}

function mealToDraft(meal: TripMeal): MealDraft {
  return {
    id: meal.id,
    type: meal.type,
    status: meal.status,
    title: meal.title ?? '',
    time: meal.time ?? '',
    partySize: meal.partySize != null ? String(meal.partySize) : '',
    confirmationCode: meal.confirmationCode ?? '',
    bookedUnder: meal.bookedUnder ?? '',
    dressCode: meal.dressCode ?? '',
    priceRange: meal.priceRange ?? '',
    address: meal.address ?? '',
    originalAddress: meal.address ?? '',
    originalMapQuery: meal.mapQuery,
    phone: meal.phone ?? '',
    notes: meal.notes ?? '',
    options: (meal.options ?? []).map((opt, idx) => ({
      key: `${meal.id}-opt-${idx}-${opt.name}`,
      name: opt.name ?? '',
      description: opt.description ?? '',
      priceRange: opt.priceRange ?? '',
      mapQuery: opt.mapQuery ?? '',
      status: opt.status,
      confirmationCode: opt.confirmationCode,
      address: opt.address,
      phone: opt.phone,
      dressCode: opt.dressCode,
      bookedUnder: opt.bookedUnder,
      partySize: opt.partySize,
      notes: opt.notes,
    })),
  };
}

function createEmptyMealDraft(): MealDraft {
  return {
    id: generateId('meal'),
    type: 'dinner',
    status: 'recommended',
    title: '',
    time: '',
    partySize: '',
    confirmationCode: '',
    bookedUnder: '',
    dressCode: '',
    priceRange: '',
    address: '',
    originalAddress: '',
    originalMapQuery: undefined,
    phone: '',
    notes: '',
    options: [],
  };
}

function draftToMeal(draft: MealDraft): TripMeal {
  const parsedParty = Number.parseInt(draft.partySize.trim(), 10);
  const partySize = Number.isFinite(parsedParty) && parsedParty > 0 ? parsedParty : undefined;

  const cleanedOptions = draft.options
    .filter((opt) => opt.name.trim().length > 0)
    .map((opt) => ({
      name: opt.name.trim(),
      description: opt.description.trim() || '备选餐厅',
      mapQuery: opt.mapQuery.trim() || undefined,
      priceRange: opt.priceRange.trim() || undefined,
      ...(opt.status ? { status: opt.status } : {}),
      ...(opt.confirmationCode ? { confirmationCode: opt.confirmationCode } : {}),
      ...(opt.address ? { address: opt.address } : {}),
      ...(opt.phone ? { phone: opt.phone } : {}),
      ...(opt.dressCode ? { dressCode: opt.dressCode } : {}),
      ...(opt.bookedUnder ? { bookedUnder: opt.bookedUnder } : {}),
      ...(opt.partySize !== undefined ? { partySize: opt.partySize } : {}),
      ...(opt.notes !== undefined ? { notes: opt.notes } : {}),
    }));

  return {
    id: draft.id,
    type: draft.type,
    title: draft.title.trim(),
    status: draft.status,
    time: draft.time.trim() || undefined,
    partySize,
    confirmationCode: draft.confirmationCode.trim() || undefined,
    bookedUnder: draft.bookedUnder.trim() || undefined,
    address: draft.address.trim() || undefined,
    mapQuery: resolveNextMealMapQuery(draft.address, draft.originalAddress, draft.originalMapQuery),
    phone: draft.phone.trim() || undefined,
    dressCode: draft.dressCode.trim() || undefined,
    priceRange: draft.priceRange.trim() || undefined,
    notes: draft.notes.trim() || undefined,
    options: cleanedOptions.length > 0 ? cleanedOptions : undefined,
  };
}

export const MealEditSheet: React.FC<MealEditSheetProps> = ({
  open,
  onClose,
  dayNumber,
  dayDate,
  meal,
  onSave,
  onDelete,
}) => {
  const isEditMode = meal !== null;
  const [draft, setDraft] = useState<MealDraft>(() =>
    meal ? mealToDraft(meal) : createEmptyMealDraft()
  );
  const [expandedOptKeys, setExpandedOptKeys] = useState<Record<string, boolean>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const prevOpenRef = useRef(false);
  const prevMealIdRef = useRef<string | null>(null);

  useEffect(() => {
    const currentId = meal?.id ?? null;
    const justOpened = open && !prevOpenRef.current;
    const switchedTarget = open && currentId !== prevMealIdRef.current;

    if (justOpened || switchedTarget) {
      setDraft(meal ? mealToDraft(meal) : createEmptyMealDraft());
      setExpandedOptKeys({});
      setFormError(null);
    }

    prevOpenRef.current = open;
    prevMealIdRef.current = currentId;
  }, [open, meal]);

  const updateField = <K extends keyof MealDraft>(key: K, value: MealDraft[K]) => {
    setFormError(null);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const updateOption = <K extends keyof MealOptionDraft>(
    optKey: string,
    field: K,
    value: MealOptionDraft[K]
  ) => {
    setFormError(null);
    setDraft((prev) => ({
      ...prev,
      options: prev.options.map((opt) =>
        opt.key === optKey ? { ...opt, [field]: value } : opt
      ),
    }));
  };

  const handleAddOption = () => {
    const newKey = generateId('mopt');
    setDraft((prev) => ({
      ...prev,
      options: [
        ...prev.options,
        {
          key: newKey,
          name: '',
          description: '',
          priceRange: '',
          mapQuery: '',
        },
      ],
    }));
    setExpandedOptKeys((prev) => ({ ...prev, [newKey]: true }));
    setFormError(null);
  };

  const handleRemoveOption = (optKey: string) => {
    setDraft((prev) => ({
      ...prev,
      options: prev.options.filter((opt) => opt.key !== optKey),
    }));
    setExpandedOptKeys((prev) => {
      const next = { ...prev };
      delete next[optKey];
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) {
      setFormError('请填写餐厅或餐次名称');
      return;
    }

    for (let i = 0; i < draft.options.length; i += 1) {
      const opt = draft.options[i];
      if (!opt.name.trim()) {
        setExpandedOptKeys((prev) => ({ ...prev, [opt.key]: true }));
        setFormError(`请填写第 ${i + 1} 家备选餐厅的名称，或删除空白项`);
        return;
      }
    }

    onSave(draftToMeal(draft), !isEditMode);
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={isEditMode ? '编辑餐饮安排' : '添加一餐'}
      subtitle={`Day ${dayNumber} · ${dayDate}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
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
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="meal-type" className={LABEL_CLS}>
                餐别
              </label>
              <select
                id="meal-type"
                value={draft.type}
                onChange={(e) => updateField('type', e.target.value as MealType)}
                className={SELECT_CLS}
              >
                {MEAL_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="meal-status" className={LABEL_CLS}>
                预订状态
              </label>
              <select
                id="meal-status"
                value={draft.status}
                onChange={(e) => updateField('status', e.target.value as MealStatus)}
                className={SELECT_CLS}
              >
                {MEAL_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="meal-title" className={LABEL_CLS}>
              餐厅 / 餐次名称 *
            </label>
            <input
              id="meal-title"
              type="text"
              value={draft.title}
              onChange={(e) => updateField('title', e.target.value)}
              placeholder="例如：祇园怀石料理 · 菊乃井"
              className={INPUT_CLS}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="meal-time" className={LABEL_CLS}>
                用餐时间
              </label>
              <input
                id="meal-time"
                type="text"
                value={draft.time}
                onChange={(e) => updateField('time', e.target.value)}
                placeholder="例如：18:30"
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
            <div>
              <label htmlFor="meal-party" className={LABEL_CLS}>
                用餐人数
              </label>
              <input
                id="meal-party"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={draft.partySize}
                onChange={(e) => updateField('partySize', e.target.value)}
                placeholder="例如：2"
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="meal-code" className={LABEL_CLS}>
                确认号
              </label>
              <input
                id="meal-code"
                type="text"
                value={draft.confirmationCode}
                onChange={(e) => updateField('confirmationCode', e.target.value)}
                placeholder="可选"
                className={`${INPUT_CLS} font-mono`}
              />
            </div>
            <div>
              <label htmlFor="meal-booked-under" className={LABEL_CLS}>
                预订人
              </label>
              <input
                id="meal-booked-under"
                type="text"
                value={draft.bookedUnder}
                onChange={(e) => updateField('bookedUnder', e.target.value)}
                placeholder="可选"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="meal-dress" className={LABEL_CLS}>
                着装要求
              </label>
              <input
                id="meal-dress"
                type="text"
                value={draft.dressCode}
                onChange={(e) => updateField('dressCode', e.target.value)}
                placeholder="如：Smart Casual"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label htmlFor="meal-price" className={LABEL_CLS}>
                人均价格
              </label>
              <input
                id="meal-price"
                type="text"
                value={draft.priceRange}
                onChange={(e) => updateField('priceRange', e.target.value)}
                placeholder="如：¥3,000–5,000/人"
                className={INPUT_CLS}
              />
            </div>
          </div>

          <div>
            <label htmlFor="meal-address" className={LABEL_CLS}>
              餐厅地址（未单独定制地图词时同步用于导航）
            </label>
            <input
              id="meal-address"
              type="text"
              value={draft.address}
              onChange={(e) => updateField('address', e.target.value)}
              placeholder="输入街区或详细地址"
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label htmlFor="meal-phone" className={LABEL_CLS}>
              联系电话
            </label>
            <input
              id="meal-phone"
              type="tel"
              value={draft.phone}
              onChange={(e) => updateField('phone', e.target.value)}
              placeholder="可选，点击卡片可一键拨打"
              className={`${INPUT_CLS} tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor="meal-notes" className={LABEL_CLS}>
              备注 / 推荐菜品
            </label>
            <textarea
              id="meal-notes"
              rows={2}
              value={draft.notes}
              onChange={(e) => updateField('notes', e.target.value)}
              placeholder="例如：提前 10 分钟到店、必点抹茶荞麦面…"
              className={TEXTAREA_CLS}
            />
          </div>
        </div>

        {/* Alternative Restaurant Options */}
        <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Utensils className="w-4 h-4 shrink-0 text-[var(--accent-text)]" />
              <span className="text-xs font-bold text-[#14181F] dark:text-[#F3F4F6]">
                备选餐厅（{draft.options.length}）
              </span>
            </div>
            <button
              type="button"
              onClick={handleAddOption}
              className="shrink-0 min-h-[44px] px-3 rounded-xl text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center gap-1 active:scale-[0.98] transition-transform"
            >
              <Plus className="w-3.5 h-3.5" />
              添加备选餐厅
            </button>
          </div>

          {draft.options.length > 0 && (
            <div className="space-y-2.5">
              {draft.options.map((opt, idx) => {
                const isExpanded = Boolean(expandedOptKeys[opt.key]);
                return (
                  <div
                    key={opt.key}
                    className="rounded-2xl border border-black/[0.08] dark:border-white/[0.09] bg-black/[0.02] dark:bg-white/[0.03] overflow-hidden"
                  >
                    <div className="flex items-center gap-1 px-3 py-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedOptKeys((prev) => ({
                            ...prev,
                            [opt.key]: !prev[opt.key],
                          }))
                        }
                        aria-expanded={isExpanded}
                        className="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-2 text-left"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6] truncate">
                            {opt.name.trim() || `备选餐厅 #${idx + 1}`}
                          </p>
                          {opt.priceRange.trim() && (
                            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                              {opt.priceRange}
                            </p>
                          )}
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 text-[#5B6472] dark:text-[#9CA3AF] transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveOption(opt.key)}
                        aria-label={`删除备选餐厅 ${opt.name || idx + 1}`}
                        className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[var(--danger-text)] active:bg-[var(--danger-soft)]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="px-3 pb-3 pt-2 border-t border-black/[0.06] dark:border-white/[0.07] space-y-2.5">
                        <div>
                          <label htmlFor={`mopt-name-${opt.key}`} className={LABEL_CLS}>
                            备选餐厅名称 *
                          </label>
                          <input
                            id={`mopt-name-${opt.key}`}
                            type="text"
                            value={opt.name}
                            onChange={(e) => updateOption(opt.key, 'name', e.target.value)}
                            placeholder="例如：一兰拉面 京都河原町店"
                            className={INPUT_CLS}
                          />
                        </div>
                        <div>
                          <label htmlFor={`mopt-desc-${opt.key}`} className={LABEL_CLS}>
                            简介 / 特色
                          </label>
                          <textarea
                            id={`mopt-desc-${opt.key}`}
                            rows={2}
                            value={opt.description}
                            onChange={(e) => updateOption(opt.key, 'description', e.target.value)}
                            placeholder="步行距离、招牌菜或无需预约说明"
                            className={TEXTAREA_CLS}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label htmlFor={`mopt-price-${opt.key}`} className={LABEL_CLS}>
                              价格区间
                            </label>
                            <input
                              id={`mopt-price-${opt.key}`}
                              type="text"
                              value={opt.priceRange}
                              onChange={(e) => updateOption(opt.key, 'priceRange', e.target.value)}
                              placeholder="如：¥1,500/人"
                              className={INPUT_CLS}
                            />
                          </div>
                          <div>
                            <label htmlFor={`mopt-map-${opt.key}`} className={LABEL_CLS}>
                              地图搜索词
                            </label>
                            <input
                              id={`mopt-map-${opt.key}`}
                              type="text"
                              value={opt.mapQuery}
                              onChange={(e) => updateOption(opt.key, 'mapQuery', e.target.value)}
                              placeholder="可选，用于地图导航"
                              className={INPUT_CLS}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Submit & Delete Actions */}
        <div className="pt-2 space-y-2.5">
          <button
            type="submit"
            className="w-full min-h-[48px] rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold shadow-sm active:scale-[0.99] transition-transform"
          >
            {isEditMode ? '保存修改' : '添加到今日餐饮'}
          </button>

          {isEditMode && meal && onDelete && (
            <button
              type="button"
              onClick={() => onDelete(meal.id)}
              className="w-full min-h-[44px] rounded-2xl bg-[var(--danger-soft)] text-[var(--danger-text)] border border-[var(--danger-border)] text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
            >
              <Trash2 className="w-4 h-4" />
              删除此餐饮
            </button>
          )}
        </div>
      </form>
    </BottomSheet>
  );
};
