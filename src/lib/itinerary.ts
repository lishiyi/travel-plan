import type {
  Activity,
  ActivityAlternative,
  ActivityCategory,
  BookingStatus,
  MealOption,
  MealType,
  TransportMode,
  TripDay,
  TripMeal,
  VaultHotel,
  WishlistItem,
} from '../types/trip';
import { inferTransportMode } from './icons';
import { generateId } from './ios';
import { parseFlexibleTimeMinutes } from './time';

export interface ResolvedActivityView {
  title: string;
  location?: string;
  mapQuery?: string;
  category: ActivityCategory;
  transportMode?: TransportMode;
  bookingStatus?: BookingStatus;
  confirmationCode?: string;
  costNote?: string;
  summary: string;
  details?: string[];
  links?: Array<{ label: string; url: string }>;
  activeOptionId: string | null;
  isUsingAlternative: boolean;
  activeLabel: string;
}

const DEFAULT_PRIMARY_LABEL = '主方案';
const DEFAULT_DEMOTED_LABEL = '原方案';
const DEFAULT_ALT_LABEL = '备选方案';

function resolveAlternativeTransportMode(
  activity: Activity,
  alt: ActivityAlternative,
  resolvedCategory: ActivityCategory
): TransportMode | undefined {
  if (alt.transportMode) {
    return alt.transportMode;
  }
  if (resolvedCategory !== 'transport') {
    return undefined;
  }
  const inferred = inferTransportMode({
    title: alt.title,
    secondaryText: [alt.location, alt.summary].filter(Boolean).join(' '),
  });
  if (inferred) {
    return inferred;
  }
  return activity.category === 'transport' ? activity.transportMode : undefined;
}

export function resolveActivityView(activity: Activity): ResolvedActivityView {
  const activeAlt = activity.activeAlternativeId
    ? activity.alternatives?.find((alt) => alt.id === activity.activeAlternativeId)
    : undefined;

  if (!activeAlt) {
    return {
      title: activity.title,
      location: activity.location,
      mapQuery: activity.mapQuery,
      category: activity.category,
      transportMode: activity.transportMode,
      bookingStatus: activity.bookingStatus,
      confirmationCode: activity.confirmationCode,
      costNote: activity.costNote,
      summary: activity.summary,
      details: activity.details,
      links: activity.links,
      activeOptionId: null,
      isUsingAlternative: false,
      activeLabel: activity.planLabel?.trim() || DEFAULT_PRIMARY_LABEL,
    };
  }

  const resolvedCategory = activeAlt.category ?? activity.category;
  const resolvedTransportMode = resolveAlternativeTransportMode(
    activity,
    activeAlt,
    resolvedCategory
  );

  return {
    title: activeAlt.title,
    location: activeAlt.location,
    mapQuery: activeAlt.mapQuery,
    category: resolvedCategory,
    transportMode: resolvedTransportMode,
    bookingStatus: activeAlt.bookingStatus,
    confirmationCode: activeAlt.confirmationCode,
    costNote: activeAlt.costNote,
    summary: activeAlt.summary,
    details: activeAlt.details,
    links: activeAlt.links,
    activeOptionId: activeAlt.id,
    isUsingAlternative: true,
    activeLabel: activeAlt.label.trim() || DEFAULT_ALT_LABEL,
  };
}

export function promoteAlternativeToPrimary(activity: Activity, altId: string): Activity {
  const alternatives = activity.alternatives;
  if (!alternatives || alternatives.length === 0) {
    return activity;
  }

  const altIndex = alternatives.findIndex((alt) => alt.id === altId);
  if (altIndex === -1) {
    return activity;
  }

  const targetAlt = alternatives[altIndex];
  const nextCategory = targetAlt.category ?? activity.category;
  const nextTransportMode = resolveAlternativeTransportMode(activity, targetAlt, nextCategory);

  const demotedPrimary: ActivityAlternative = {
    id: generateId('alt'),
    label: activity.planLabel?.trim() || DEFAULT_DEMOTED_LABEL,
    title: activity.title,
    location: activity.location,
    mapQuery: activity.mapQuery,
    category: activity.category,
    transportMode: activity.transportMode,
    bookingStatus: activity.bookingStatus,
    confirmationCode: activity.confirmationCode,
    costNote: activity.costNote,
    summary: activity.summary,
    details: activity.details ? [...activity.details] : undefined,
    links: activity.links ? activity.links.map((lk) => ({ ...lk })) : undefined,
  };

  const nextAlternatives = alternatives.map((item, idx) =>
    idx === altIndex ? demotedPrimary : item
  );

  return {
    id: activity.id,
    time: activity.time,
    endTime: activity.endTime,
    completed: activity.completed,
    planLabel: targetAlt.label.trim() || undefined,
    title: targetAlt.title,
    location: targetAlt.location,
    mapQuery: targetAlt.mapQuery,
    category: nextCategory,
    transportMode: nextTransportMode,
    bookingStatus: targetAlt.bookingStatus,
    confirmationCode: targetAlt.confirmationCode,
    costNote: targetAlt.costNote,
    summary: targetAlt.summary,
    details: targetAlt.details ? [...targetAlt.details] : undefined,
    links: targetAlt.links ? targetAlt.links.map((lk) => ({ ...lk })) : undefined,
    alternatives: nextAlternatives,
    activeAlternativeId: undefined,
  };
}

function parseTimeToMinutes(timeStr: string): number | null {
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  if (
    Number.isNaN(hours) ||
    Number.isNaN(minutes) ||
    minutes < 0 ||
    minutes > 59 ||
    hours < 0 ||
    hours > 24 ||
    (hours === 24 && minutes !== 0)
  ) {
    return null;
  }
  return hours * 60 + minutes;
}

export function insertActivityByTime(activities: Activity[], nextActivity: Activity): Activity[] {
  const targetMinutes = parseTimeToMinutes(nextActivity.time);
  if (targetMinutes === null) {
    return [...activities, nextActivity];
  }

  const insertIdx = activities.findIndex((item) => {
    const itemMinutes = parseTimeToMinutes(item.time);
    return itemMinutes !== null && itemMinutes > targetMinutes;
  });

  if (insertIdx === -1) {
    return [...activities, nextActivity];
  }

  return [
    ...activities.slice(0, insertIdx),
    nextActivity,
    ...activities.slice(insertIdx),
  ];
}

export type DayTimelineItem =
  | { kind: 'activity'; key: string; activity: Activity; activityIndex: number }
  | { kind: 'meal'; key: string; meal: TripMeal; sortMinutes: number };

const MEAL_TYPE_LABELS: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
};

const MEAL_TYPE_KEYWORDS: Record<MealType, RegExp> = {
  breakfast: /早餐|早午|brunch|breakfast|早茶/i,
  lunch: /午餐|早午|午饭|lunch|brunch/i,
  dinner: /晚餐|晚饭|dinner|夜宵/i,
  snack: /加餐|甜点|下午茶|咖啡|snack|cafe|coffee|dessert/i,
};

const GENERAL_DINING_KEYWORD_RE =
  /早餐|午餐|晚餐|早午|午饭|晚饭|餐饮|餐厅|美食|小吃|自助|buffet|brunch|breakfast|lunch|dinner|restaurant|steakhouse|bistro|taco|sushi|ramen|omakase/i;

const ROUTE_ARROW_RE = /[➔→↔⇄]|->/;

function normalizeCompareText(raw?: string): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

function hasHighTitleOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  if (a.length < 3 || b.length < 3) return false;

  const bigramsA = new Set<string>();
  for (let i = 0; i < a.length - 1; i += 1) {
    bigramsA.add(a.slice(i, i + 2));
  }
  const bigramsB = new Set<string>();
  for (let i = 0; i < b.length - 1; i += 1) {
    bigramsB.add(b.slice(i, i + 2));
  }
  if (bigramsA.size === 0 || bigramsB.size === 0) return false;

  let shared = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) shared += 1;
  }
  const minSize = Math.min(bigramsA.size, bigramsB.size);
  return shared / minSize >= 0.6;
}

function isMealDuplicatedInActivities(
  meal: TripMeal,
  mealSortMinutes: number,
  activities: ReadonlyArray<Activity>
): boolean {
  const mealCodes = new Set<string>();
  const mealQueries = new Set<string>();
  const mealTitles: string[] = [];

  const primaryCode = normalizeCompareText(meal.confirmationCode);
  if (primaryCode) mealCodes.add(primaryCode);
  const primaryQuery = normalizeCompareText(meal.mapQuery);
  if (primaryQuery) mealQueries.add(primaryQuery);
  const primaryTitle = normalizeCompareText(meal.title);
  if (primaryTitle) mealTitles.push(primaryTitle);

  for (const opt of meal.options ?? []) {
    const optCode = normalizeCompareText(opt.confirmationCode);
    if (optCode) mealCodes.add(optCode);
    const optQuery = normalizeCompareText(opt.mapQuery);
    if (optQuery) mealQueries.add(optQuery);
    const optName = normalizeCompareText(opt.name);
    if (optName) mealTitles.push(optName);
  }

  const typeRe = MEAL_TYPE_KEYWORDS[meal.type];

  for (const act of activities) {
    const view = resolveActivityView(act);
    const actCode = normalizeCompareText(view.confirmationCode);
    if (actCode && mealCodes.has(actCode)) {
      return true;
    }

    const actMinutes = parseFlexibleTimeMinutes(act.time);
    const timeClose = actMinutes !== null && Math.abs(actMinutes - mealSortMinutes) <= 30;
    const timeNear = actMinutes !== null && Math.abs(actMinutes - mealSortMinutes) <= 45;
    const isMealLikeActivity =
      view.category === 'meal' ||
      (timeNear &&
        (typeRe.test(view.title) ||
          GENERAL_DINING_KEYWORD_RE.test(view.title) ||
          typeRe.test(view.summary)));

    if (!isMealLikeActivity) continue;

    const actQuery = normalizeCompareText(view.mapQuery);
    if (actQuery && mealQueries.has(actQuery)) {
      return true;
    }

    if (timeClose) {
      const actTitle = normalizeCompareText(view.title);
      if (mealTitles.some((mt) => hasHighTitleOverlap(mt, actTitle))) {
        return true;
      }
      if (
        view.category === 'meal' &&
        typeRe.test(view.title) &&
        (typeRe.test(meal.title) || meal.type !== 'snack')
      ) {
        return true;
      }
    }
  }

  return false;
}

export function buildDayTimelineItems(day: TripDay): DayTimelineItem[] {
  const projectedMeals: Array<{ meal: TripMeal; sortMinutes: number; mealIndex: number }> = [];

  day.meals.forEach((meal, mealIndex) => {
    const sortMinutes = parseFlexibleTimeMinutes(meal.time);
    if (sortMinutes === null) return;
    if (isMealDuplicatedInActivities(meal, sortMinutes, day.activities)) return;
    projectedMeals.push({ meal, sortMinutes, mealIndex });
  });

  projectedMeals.sort((a, b) =>
    a.sortMinutes !== b.sortMinutes ? a.sortMinutes - b.sortMinutes : a.mealIndex - b.mealIndex
  );

  const items: DayTimelineItem[] = day.activities.map((activity, activityIndex) => ({
    kind: 'activity',
    key: `act:${activity.id}`,
    activity,
    activityIndex,
  }));

  for (const entry of projectedMeals) {
    const mealItem: DayTimelineItem = {
      kind: 'meal',
      key: `meal:${entry.meal.id}`,
      meal: entry.meal,
      sortMinutes: entry.sortMinutes,
    };

    const insertIdx = items.findIndex((item) => {
      if (item.kind !== 'activity') return false;
      const actMinutes = parseFlexibleTimeMinutes(item.activity.time);
      return actMinutes !== null && actMinutes > entry.sortMinutes;
    });

    if (insertIdx === -1) {
      items.push(mealItem);
    } else {
      items.splice(insertIdx, 0, mealItem);
    }
  }

  return items;
}

export interface DayRouteStop {
  id: string;
  time: string;
  title: string;
  query: string;
  completed: boolean;
  isHotelStart: boolean;
  isUsingAlternative?: boolean;
  activeLabel?: string;
  isMeal?: boolean;
  mealLabel?: string;
}

export function collectDayRouteStops(
  day: TripDay,
  dayHotel?: VaultHotel,
  includeHotelStart = false
): DayRouteStop[] {
  const stops: DayRouteStop[] = [];
  const timelineItems = buildDayTimelineItems(day);

  for (const item of timelineItems) {
    if (item.kind === 'activity') {
      const act = item.activity;
      const view = resolveActivityView(act);
      const effectiveTransport =
        view.transportMode ??
        (view.category === 'transport'
          ? inferTransportMode({
              title: view.title,
              secondaryText: [view.location, view.summary].filter(Boolean).join(' '),
            })
          : undefined);
      if (effectiveTransport === 'flight') continue;

      const explicitMapQuery = (view.mapQuery || '').trim();
      const fallbackLocation = (view.location || '').trim();
      const query =
        explicitMapQuery ||
        (fallbackLocation && !ROUTE_ARROW_RE.test(fallbackLocation) ? fallbackLocation : '');
      if (!query) continue;
      const prev = stops[stops.length - 1];
      if (prev && prev.query.toLowerCase() === query.toLowerCase()) continue;
      stops.push({
        id: act.id,
        time: act.time,
        title: view.title,
        query,
        completed: Boolean(act.completed),
        isHotelStart: false,
        isUsingAlternative: view.isUsingAlternative,
        activeLabel: view.isUsingAlternative ? view.activeLabel : undefined,
      });
    } else {
      const meal = item.meal;
      const query = (meal.mapQuery || meal.address || '').trim();
      if (!query) continue;
      const prev = stops[stops.length - 1];
      if (prev && prev.query.toLowerCase() === query.toLowerCase()) continue;
      stops.push({
        id: `meal-stop-${meal.id}`,
        time: meal.time || '',
        title: meal.title,
        query,
        completed: false,
        isHotelStart: false,
        isMeal: true,
        mealLabel: MEAL_TYPE_LABELS[meal.type] ?? '餐饮',
      });
    }
  }

  if (includeHotelStart && dayHotel) {
    const hotelQuery = (dayHotel.mapQuery || dayHotel.address || '').trim();
    if (
      hotelQuery &&
      (stops.length === 0 || stops[0].query.toLowerCase() !== hotelQuery.toLowerCase())
    ) {
      stops.unshift({
        id: `hotel-start-${dayHotel.id}`,
        time: '出发',
        title: dayHotel.name,
        query: hotelQuery,
        completed: false,
        isHotelStart: true,
      });
    }
  }

  return stops;
}

export function wishlistItemToActivity(item: WishlistItem, time: string): Activity {
  const trimmedSummary = item.summary?.trim() || '';
  const trimmedNote = item.note?.trim() || '';
  const trimmedTitle = item.title.trim();
  const trimmedLocation = item.location?.trim() || undefined;
  const summary = trimmedSummary || trimmedNote || trimmedLocation || trimmedTitle;
  const details = trimmedSummary && trimmedNote ? [trimmedNote] : undefined;

  return {
    id: generateId('act'),
    time: time.trim() || '14:00',
    title: trimmedTitle,
    location: trimmedLocation,
    mapQuery: (item.mapQuery || item.location)?.trim() || undefined,
    category: item.category,
    bookingStatus: 'planned',
    costNote: item.costNote?.trim() || undefined,
    summary,
    details,
    links: item.links && item.links.length > 0 ? item.links.map((lk) => ({ ...lk })) : undefined,
    completed: false,
  };
}

export function promoteMealOption(prevMeal: TripMeal, optionIdx: number): TripMeal | null {
  if (!prevMeal.options || optionIdx < 0 || optionIdx >= prevMeal.options.length) {
    return null;
  }

  const chosenOpt = prevMeal.options[optionIdx];
  const demotedDesc =
    prevMeal.notes?.trim() || prevMeal.address?.trim() || '原主选餐厅';

  // Preserve restaurant-specific fields on the demoted option in structured fields only
  // (never concatenate confirmationCode into description).
  const demotedOption: MealOption = {
    name: prevMeal.title,
    description: demotedDesc,
    status: prevMeal.status,
    ...(prevMeal.mapQuery?.trim() ? { mapQuery: prevMeal.mapQuery.trim() } : {}),
    ...(prevMeal.priceRange?.trim() ? { priceRange: prevMeal.priceRange.trim() } : {}),
    ...(prevMeal.address?.trim() ? { address: prevMeal.address.trim() } : {}),
    ...(prevMeal.phone?.trim() ? { phone: prevMeal.phone.trim() } : {}),
    ...(prevMeal.dressCode?.trim() ? { dressCode: prevMeal.dressCode.trim() } : {}),
    ...(prevMeal.bookedUnder?.trim() ? { bookedUnder: prevMeal.bookedUnder.trim() } : {}),
    ...(prevMeal.confirmationCode?.trim()
      ? { confirmationCode: prevMeal.confirmationCode.trim() }
      : {}),
    ...(prevMeal.partySize !== undefined ? { partySize: prevMeal.partySize } : {}),
    ...(prevMeal.notes !== undefined ? { notes: prevMeal.notes } : {}),
  };

  const nextOptions = prevMeal.options.map((opt, idx) =>
    idx === optionIdx ? demotedOption : opt
  );

  const nextStatus =
    chosenOpt.status ??
    (prevMeal.status === 'alternative' || prevMeal.status === 'confirmed'
      ? 'recommended'
      : prevMeal.status);

  const nextNotes =
    chosenOpt.notes !== undefined
      ? chosenOpt.notes.trim() || undefined
      : chosenOpt.description?.trim() || undefined;

  return {
    id: prevMeal.id,
    type: prevMeal.type,
    time: prevMeal.time,
    title: chosenOpt.name,
    status: nextStatus,
    address: chosenOpt.address?.trim() || undefined,
    phone: chosenOpt.phone?.trim() || undefined,
    dressCode: chosenOpt.dressCode?.trim() || undefined,
    bookedUnder: chosenOpt.bookedUnder?.trim() || undefined,
    confirmationCode: chosenOpt.confirmationCode?.trim() || undefined,
    partySize: chosenOpt.partySize !== undefined ? chosenOpt.partySize : undefined,
    mapQuery:
      chosenOpt.mapQuery?.trim() || chosenOpt.address?.trim() || chosenOpt.name,
    priceRange: chosenOpt.priceRange?.trim() || undefined,
    notes: nextNotes,
    options: nextOptions,
  };
}

export function activityToWishlistItem(activity: Activity): WishlistItem {
  const view = resolveActivityView(activity);
  const detailsNote = view.details && view.details.length > 0 ? view.details.join('\n') : undefined;

  return {
    id: generateId('wish'),
    title: view.title.trim(),
    category: view.category,
    location: view.location?.trim() || undefined,
    mapQuery: (view.mapQuery || view.location)?.trim() || undefined,
    costNote: view.costNote?.trim() || undefined,
    summary: view.summary?.trim() || undefined,
    note: detailsNote,
    links: view.links && view.links.length > 0 ? view.links.map((lk) => ({ ...lk })) : undefined,
    createdAt: new Date().toISOString(),
  };
}
