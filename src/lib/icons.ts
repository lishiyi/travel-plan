import {
  Backpack,
  BedDouble,
  Bookmark,
  Bus,
  Camera,
  Car,
  Coffee,
  Coins,
  Compass,
  CupSoda,
  FileImage,
  FileText,
  Footprints,
  Lightbulb,
  Navigation,
  Plane,
  QrCode,
  Receipt,
  ShieldCheck,
  Ship,
  Shirt,
  ShoppingBag,
  Sparkles,
  Sun,
  Sunrise,
  Ticket,
  TrainFront,
  TramFront,
  Utensils,
  UtensilsCrossed,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import type {
  DailyCarryGroup,
  DayPace,
  ExpenseCategory,
  MealType,
  TransportMode,
  TripActivity,
  VaultBooking,
  VaultDocument,
} from '../types/trip';

export interface SemanticVisual {
  icon: LucideIcon;
  label: string;
  badgeCls: string;
  pillCls: string;
  stripCls: string;
  tintCls: string;
  dotCls: string;
}

export interface ExpenseVisual extends SemanticVisual {
  color: string;
  iconCls: string;
}

const VALID_TRANSPORT_MODES: ReadonlySet<string> = new Set<TransportMode>([
  'flight',
  'car',
  'bus',
  'subway',
  'train',
  'ferry',
  'walk',
]);

const TRANSPORT_VISUALS: Record<TransportMode, SemanticVisual> = {
  flight: {
    icon: Plane,
    label: '航班',
    badgeCls: 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/18 dark:text-indigo-300',
    pillCls: 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/18 dark:text-indigo-300',
    stripCls: 'bg-indigo-500',
    tintCls: 'bg-indigo-500/[0.045] dark:bg-indigo-400/[0.07]',
    dotCls: 'border-indigo-500 bg-indigo-500/15 dark:border-indigo-400 dark:bg-indigo-400/20',
  },
  ferry: {
    icon: Ship,
    label: '渡轮',
    badgeCls: 'bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/18 dark:text-cyan-300',
    pillCls: 'bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/18 dark:text-cyan-300',
    stripCls: 'bg-cyan-500',
    tintCls: 'bg-cyan-500/[0.045] dark:bg-cyan-400/[0.07]',
    dotCls: 'border-cyan-500 bg-cyan-500/15 dark:border-cyan-400 dark:bg-cyan-400/20',
  },
  subway: {
    icon: TramFront,
    label: '地铁',
    badgeCls: 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/18 dark:text-violet-300',
    pillCls: 'bg-violet-500/12 text-violet-700 dark:bg-violet-400/18 dark:text-violet-300',
    stripCls: 'bg-violet-500',
    tintCls: 'bg-violet-500/[0.045] dark:bg-violet-400/[0.07]',
    dotCls: 'border-violet-500 bg-violet-500/15 dark:border-violet-400 dark:bg-violet-400/20',
  },
  train: {
    icon: TrainFront,
    label: '火车',
    badgeCls: 'bg-blue-600/12 text-blue-800 dark:bg-blue-400/18 dark:text-blue-300',
    pillCls: 'bg-blue-600/12 text-blue-800 dark:bg-blue-400/18 dark:text-blue-300',
    stripCls: 'bg-blue-600',
    tintCls: 'bg-blue-600/[0.045] dark:bg-blue-400/[0.07]',
    dotCls: 'border-blue-600 bg-blue-600/15 dark:border-blue-400 dark:bg-blue-400/20',
  },
  bus: {
    icon: Bus,
    label: '公交大巴',
    badgeCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
    pillCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
    stripCls: 'bg-sky-500',
    tintCls: 'bg-sky-500/[0.045] dark:bg-sky-400/[0.07]',
    dotCls: 'border-sky-500 bg-sky-500/15 dark:border-sky-400 dark:bg-sky-400/20',
  },
  car: {
    icon: Car,
    label: '汽车',
    badgeCls: 'bg-blue-500/12 text-blue-700 dark:bg-blue-400/18 dark:text-blue-300',
    pillCls: 'bg-blue-500/12 text-blue-700 dark:bg-blue-400/18 dark:text-blue-300',
    stripCls: 'bg-blue-500',
    tintCls: 'bg-blue-500/[0.045] dark:bg-blue-400/[0.07]',
    dotCls: 'border-blue-500 bg-blue-500/15 dark:border-blue-400 dark:bg-blue-400/20',
  },
  walk: {
    icon: Footprints,
    label: '步行',
    badgeCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    pillCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    stripCls: 'bg-slate-500',
    tintCls: 'bg-slate-500/[0.04] dark:bg-slate-400/[0.06]',
    dotCls: 'border-slate-500 bg-slate-500/15 dark:border-slate-400 dark:bg-slate-400/20',
  },
};

const FALLBACK_TRANSPORT_VISUAL: SemanticVisual = {
  icon: Navigation,
  label: '交通',
  badgeCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
  pillCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
  stripCls: 'bg-sky-500',
  tintCls: 'bg-sky-500/[0.045] dark:bg-sky-400/[0.07]',
  dotCls: 'border-sky-500 bg-sky-500/15 dark:border-sky-400 dark:bg-sky-400/20',
};

const RE_GROUND_TRANSFER =
  /接机|送机|专车|打车|出租车|网约车|租车|自驾|包车|高尔夫球车|球车|\b(?:uber|taxi|cab|shuttle|transfer)\b|golf\s?cart/i;
const RE_BUS =
  /公交|大巴|巴士|班车|接驳车|穿梭车|\bR[12]\b|\b(?:bus|coach)\b/i;
const RE_FLIGHT =
  /航班|飞行|飞抵|起飞|落地|登机|航站楼|机场|\b(?:flight|airport|terminal|boarding)\b/i;
const RE_FLIGHT_CODE = /\b(?!JR\b)[A-Z]{2}\s?\d{3,4}\b/;
const RE_FERRY =
  /渡轮|快船|轮渡|码头|游船|半潜船|出海|船票|\b(?:ferry|boat|ship|pier|submarine|subsee)\b/i;
const RE_SUBWAY =
  /地铁|轻轨|捷运|\b(?:subway|metro|mrt|underground)\b/i;
const RE_TRAIN =
  /高铁|火车|动车|铁路|新干线|特急|\bJR\b|\b(?:train|rail|shinkansen|haruka)\b/i;
const RE_CAR =
  /专车|接机|送机|打车|出租车|网约车|租车|自驾|包车|高尔夫球车|球车|\b(?:uber|taxi|cab|shuttle|transfer|car|drive)\b|golf\s?cart/i;
const RE_WALK =
  /步行|徒步|散步|漫步|\b(?:walk|stroll|hike)\b/i;

const RE_COFFEE_MEAL = /早餐|咖啡|茶寮|下午茶|拿铁|coffee|cafe|breakfast|brunch/i;
const RE_WATER_ACTIVITY =
  /浮潜|游泳|海滩|暗河|潜水|海湾|珊瑚|海岛|snorkel|swim|beach|reef|cenote|lagoon/i;
const RE_BOAT_TOUR = /渡轮|游船|快船|潜艇|半潜船|出海|船|ferry|boat|ship|submarine|subsee|catamaran/i;

function matchTransportText(text: string): TransportMode | undefined {
  if (!text.trim()) return undefined;

  const isGroundTransfer = RE_GROUND_TRANSFER.test(text);
  const isBus = RE_BUS.test(text);

  // Flight: exclude explicit ground pickup/shuttle/bus keywords so airport transfers resolve to car/bus
  if ((RE_FLIGHT.test(text) || RE_FLIGHT_CODE.test(text)) && !isGroundTransfer && !isBus) {
    // If train/subway/ferry is also explicitly named in the same phrase (e.g., "HARUKA 返关西机场"),
    // let rail/ferry win over the destination airport word.
    if (RE_FERRY.test(text)) return 'ferry';
    if (RE_SUBWAY.test(text)) return 'subway';
    if (RE_TRAIN.test(text)) return 'train';
    return 'flight';
  }

  if (RE_FERRY.test(text)) return 'ferry';
  if (RE_SUBWAY.test(text)) return 'subway';
  if (RE_TRAIN.test(text)) return 'train';
  if (isBus) return 'bus';
  if (RE_CAR.test(text)) return 'car';
  if (RE_WALK.test(text)) return 'walk';

  return undefined;
}

export function inferTransportMode(input: {
  transportMode?: TransportMode;
  title?: string;
  secondaryText?: string;
}): TransportMode | undefined {
  if (input.transportMode && VALID_TRANSPORT_MODES.has(input.transportMode)) {
    return input.transportMode;
  }

  // Pass 1: primary title (highest precision; avoids secondary notes about onward transfers)
  const fromTitle = matchTransportText(input.title ?? '');
  if (fromTitle) return fromTitle;

  // Pass 2: combined title + location/summary/instructions
  const combined = [input.title, input.secondaryText].filter(Boolean).join(' ');
  return matchTransportText(combined);
}

export function getTransportMeta(mode?: TransportMode): SemanticVisual {
  if (mode && VALID_TRANSPORT_MODES.has(mode)) {
    return TRANSPORT_VISUALS[mode];
  }
  return FALLBACK_TRANSPORT_VISUAL;
}

export function resolveActivityVisual(
  act: Pick<TripActivity, 'category' | 'transportMode' | 'title' | 'location' | 'summary'>
): SemanticVisual {
  switch (act.category) {
    case 'transport': {
      const mode = inferTransportMode({
        transportMode: act.transportMode,
        title: act.title,
        secondaryText: [act.location, act.summary].filter(Boolean).join(' '),
      });
      return getTransportMeta(mode);
    }
    case 'hotel':
      return {
        icon: BedDouble,
        label: '住宿',
        badgeCls: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
        pillCls: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
        stripCls: 'bg-teal-500',
        tintCls: 'bg-teal-500/[0.045] dark:bg-teal-400/[0.07]',
        dotCls: 'border-teal-500 bg-teal-500/15 dark:border-teal-400 dark:bg-teal-400/20',
      };
    case 'meal': {
      const isCoffee = RE_COFFEE_MEAL.test(act.title);
      return {
        icon: isCoffee ? Coffee : Utensils,
        label: '餐饮',
        badgeCls: 'bg-orange-500/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300',
        pillCls: 'bg-orange-500/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300',
        stripCls: 'bg-orange-500',
        tintCls: 'bg-orange-500/[0.045] dark:bg-orange-400/[0.07]',
        dotCls: 'border-orange-500 bg-orange-500/15 dark:border-orange-400 dark:bg-orange-400/20',
      };
    }
    case 'sightseeing':
      return {
        icon: Camera,
        label: '观光',
        badgeCls: 'bg-purple-500/12 text-purple-700 dark:bg-purple-400/18 dark:text-purple-300',
        pillCls: 'bg-purple-500/12 text-purple-700 dark:bg-purple-400/18 dark:text-purple-300',
        stripCls: 'bg-purple-500',
        tintCls: 'bg-purple-500/[0.045] dark:bg-purple-400/[0.07]',
        dotCls: 'border-purple-500 bg-purple-500/15 dark:border-purple-400 dark:bg-purple-400/20',
      };
    case 'activity': {
      const isWater = RE_WATER_ACTIVITY.test(`${act.title} ${act.summary}`);
      return {
        icon: isWater ? Waves : Ticket,
        label: '体验',
        badgeCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
        pillCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
        stripCls: 'bg-rose-500',
        tintCls: 'bg-rose-500/[0.045] dark:bg-rose-400/[0.07]',
        dotCls: 'border-rose-500 bg-rose-500/15 dark:border-rose-400 dark:bg-rose-400/20',
      };
    }
    case 'shopping':
      return {
        icon: ShoppingBag,
        label: '购物',
        badgeCls: 'bg-pink-500/12 text-pink-700 dark:bg-pink-400/18 dark:text-pink-300',
        pillCls: 'bg-pink-500/12 text-pink-700 dark:bg-pink-400/18 dark:text-pink-300',
        stripCls: 'bg-pink-500',
        tintCls: 'bg-pink-500/[0.045] dark:bg-pink-400/[0.07]',
        dotCls: 'border-pink-500 bg-pink-500/15 dark:border-pink-400 dark:bg-pink-400/20',
      };
    case 'free':
      return {
        icon: Sun,
        label: '自由',
        badgeCls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300',
        pillCls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300',
        stripCls: 'bg-emerald-500',
        tintCls: 'bg-emerald-500/[0.045] dark:bg-emerald-400/[0.07]',
        dotCls: 'border-emerald-500 bg-emerald-500/15 dark:border-emerald-400 dark:bg-emerald-400/20',
      };
    case 'tip':
    default:
      return {
        icon: Lightbulb,
        label: '贴士',
        badgeCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
        pillCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
        stripCls: 'bg-sky-500',
        tintCls: 'bg-sky-500/[0.045] dark:bg-sky-400/[0.07]',
        dotCls: 'border-sky-500 bg-sky-500/15 dark:border-sky-400 dark:bg-sky-400/20',
      };
  }
}

export function resolveMealVisual(mealType: MealType): SemanticVisual {
  switch (mealType) {
    case 'breakfast':
      return {
        icon: Coffee,
        label: '早餐',
        badgeCls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
        pillCls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
        stripCls: 'bg-amber-500',
        tintCls: 'bg-amber-500/[0.045] dark:bg-amber-400/[0.07]',
        dotCls: 'border-amber-500 bg-amber-500/15 dark:border-amber-400 dark:bg-amber-400/20',
      };
    case 'lunch':
      return {
        icon: Utensils,
        label: '午餐',
        badgeCls: 'bg-orange-500/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300',
        pillCls: 'bg-orange-500/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300',
        stripCls: 'bg-orange-500',
        tintCls: 'bg-orange-500/[0.045] dark:bg-orange-400/[0.07]',
        dotCls: 'border-orange-500 bg-orange-500/15 dark:border-orange-400 dark:bg-orange-400/20',
      };
    case 'dinner':
      return {
        icon: UtensilsCrossed,
        label: '晚餐',
        badgeCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
        pillCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
        stripCls: 'bg-rose-500',
        tintCls: 'bg-rose-500/[0.045] dark:bg-rose-400/[0.07]',
        dotCls: 'border-rose-500 bg-rose-500/15 dark:border-rose-400 dark:bg-rose-400/20',
      };
    case 'snack':
    default:
      return {
        icon: CupSoda,
        label: '小食/宵夜',
        badgeCls: 'bg-pink-500/12 text-pink-700 dark:bg-pink-400/18 dark:text-pink-300',
        pillCls: 'bg-pink-500/12 text-pink-700 dark:bg-pink-400/18 dark:text-pink-300',
        stripCls: 'bg-pink-500',
        tintCls: 'bg-pink-500/[0.045] dark:bg-pink-400/[0.07]',
        dotCls: 'border-pink-500 bg-pink-500/15 dark:border-pink-400 dark:bg-pink-400/20',
      };
  }
}

export function resolvePaceVisual(pace: DayPace): SemanticVisual {
  switch (pace) {
    case 'early':
      return {
        icon: Sunrise,
        label: '早起',
        badgeCls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
        pillCls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
        stripCls: 'bg-amber-500',
        tintCls: 'bg-amber-500/[0.045] dark:bg-amber-400/[0.07]',
        dotCls: 'border-amber-500 bg-amber-500/15 dark:border-amber-400 dark:bg-amber-400/20',
      };
    case 'relaxed':
      return {
        icon: Sun,
        label: '轻松',
        badgeCls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300',
        pillCls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300',
        stripCls: 'bg-emerald-500',
        tintCls: 'bg-emerald-500/[0.045] dark:bg-emerald-400/[0.07]',
        dotCls: 'border-emerald-500 bg-emerald-500/15 dark:border-emerald-400 dark:bg-emerald-400/20',
      };
    case 'transit':
    default:
      return {
        icon: Plane,
        label: '交通',
        badgeCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
        pillCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
        stripCls: 'bg-sky-500',
        tintCls: 'bg-sky-500/[0.045] dark:bg-sky-400/[0.07]',
        dotCls: 'border-sky-500 bg-sky-500/15 dark:border-sky-400 dark:bg-sky-400/20',
      };
  }
}

export function resolveCarryGroupVisual(group: DailyCarryGroup): SemanticVisual {
  switch (group) {
    case 'verify':
      return {
        icon: ShieldCheck,
        label: '核销必带',
        badgeCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
        pillCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
        stripCls: 'bg-rose-500',
        tintCls: 'bg-rose-500/[0.045] dark:bg-rose-400/[0.07]',
        dotCls: 'border-rose-500 bg-rose-500/15 dark:border-rose-400 dark:bg-rose-400/20',
      };
    case 'wear':
      return {
        icon: Shirt,
        label: '穿在身上',
        badgeCls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
        pillCls: 'bg-amber-500/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
        stripCls: 'bg-amber-500',
        tintCls: 'bg-amber-500/[0.045] dark:bg-amber-400/[0.07]',
        dotCls: 'border-amber-500 bg-amber-500/15 dark:border-amber-400 dark:bg-amber-400/20',
      };
    case 'bag':
      return {
        icon: Backpack,
        label: '包内必带',
        badgeCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
        pillCls: 'bg-sky-500/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
        stripCls: 'bg-sky-500',
        tintCls: 'bg-sky-500/[0.045] dark:bg-sky-400/[0.07]',
        dotCls: 'border-sky-500 bg-sky-500/15 dark:border-sky-400 dark:bg-sky-400/20',
      };
    case 'optional':
    default:
      return {
        icon: Sparkles,
        label: '按需选带',
        badgeCls: 'bg-stone-500/12 text-stone-700 dark:bg-stone-400/18 dark:text-stone-300',
        pillCls: 'bg-stone-500/12 text-stone-700 dark:bg-stone-400/18 dark:text-stone-300',
        stripCls: 'bg-stone-500',
        tintCls: 'bg-stone-500/[0.04] dark:bg-stone-400/[0.06]',
        dotCls: 'border-stone-500 bg-stone-500/15 dark:border-stone-400 dark:bg-stone-400/20',
      };
  }
}

export function resolveBookingVisual(
  booking: Pick<VaultBooking, 'type' | 'transportMode' | 'title' | 'pickupPoint' | 'instructions'>
): SemanticVisual {
  if (booking.transportMode && VALID_TRANSPORT_MODES.has(booking.transportMode)) {
    return getTransportMeta(booking.transportMode);
  }

  const secondaryText = [booking.pickupPoint, ...(booking.instructions ?? [])]
    .filter(Boolean)
    .join(' ');

  if (booking.type === 'transfer' || booking.type === 'car') {
    const inferred = inferTransportMode({
      title: booking.title,
      secondaryText,
    });
    return getTransportMeta(inferred ?? 'car');
  }

  if (booking.type === 'tour') {
    const fullText = `${booking.title} ${secondaryText}`;
    if (RE_BOAT_TOUR.test(fullText)) {
      return {
        icon: Ship,
        label: '行程 / 向导',
        badgeCls: 'bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/18 dark:text-cyan-300',
        pillCls: 'bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/18 dark:text-cyan-300',
        stripCls: 'bg-cyan-500',
        tintCls: 'bg-cyan-500/[0.045] dark:bg-cyan-400/[0.07]',
        dotCls: 'border-cyan-500 bg-cyan-500/15 dark:border-cyan-400 dark:bg-cyan-400/20',
      };
    }
    if (RE_WATER_ACTIVITY.test(fullText)) {
      return {
        icon: Waves,
        label: '行程 / 向导',
        badgeCls: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
        pillCls: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
        stripCls: 'bg-teal-500',
        tintCls: 'bg-teal-500/[0.045] dark:bg-teal-400/[0.07]',
        dotCls: 'border-teal-500 bg-teal-500/15 dark:border-teal-400 dark:bg-teal-400/20',
      };
    }
    return {
      icon: Compass,
      label: '行程 / 向导',
      badgeCls: 'bg-purple-500/12 text-purple-700 dark:bg-purple-400/18 dark:text-purple-300',
      pillCls: 'bg-purple-500/12 text-purple-700 dark:bg-purple-400/18 dark:text-purple-300',
      stripCls: 'bg-purple-500',
      tintCls: 'bg-purple-500/[0.045] dark:bg-purple-400/[0.07]',
      dotCls: 'border-purple-500 bg-purple-500/15 dark:border-purple-400 dark:bg-purple-400/20',
    };
  }

  if (booking.type === 'ticket') {
    return {
      icon: Ticket,
      label: '门票 / 车票',
      badgeCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
      pillCls: 'bg-rose-500/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
      stripCls: 'bg-rose-500',
      tintCls: 'bg-rose-500/[0.045] dark:bg-rose-400/[0.07]',
      dotCls: 'border-rose-500 bg-rose-500/15 dark:border-rose-400 dark:bg-rose-400/20',
    };
  }

  return {
    icon: Bookmark,
    label: '其他预订',
    badgeCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    pillCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    stripCls: 'bg-slate-500',
    tintCls: 'bg-slate-500/[0.04] dark:bg-slate-400/[0.06]',
    dotCls: 'border-slate-500 bg-slate-500/15 dark:border-slate-400 dark:bg-slate-400/20',
  };
}

export function resolveDocumentVisual(category: VaultDocument['category']): SemanticVisual {
  switch (category) {
    case 'qr':
      return {
        icon: QrCode,
        label: '二维码',
        badgeCls: 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/18 dark:text-indigo-300',
        pillCls: 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/18 dark:text-indigo-300',
        stripCls: 'bg-indigo-500',
        tintCls: 'bg-indigo-500/[0.045] dark:bg-indigo-400/[0.07]',
        dotCls: 'border-indigo-500 bg-indigo-500/15 dark:border-indigo-400 dark:bg-indigo-400/20',
      };
    case 'boarding':
      return {
        icon: Plane,
        label: '登机牌',
        badgeCls: 'bg-blue-500/12 text-blue-700 dark:bg-blue-400/18 dark:text-blue-300',
        pillCls: 'bg-blue-500/12 text-blue-700 dark:bg-blue-400/18 dark:text-blue-300',
        stripCls: 'bg-blue-500',
        tintCls: 'bg-blue-500/[0.045] dark:bg-blue-400/[0.07]',
        dotCls: 'border-blue-500 bg-blue-500/15 dark:border-blue-400 dark:bg-blue-400/20',
      };
    case 'voucher':
      return {
        icon: FileText,
        label: '电子凭证',
        badgeCls: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
        pillCls: 'bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
        stripCls: 'bg-teal-500',
        tintCls: 'bg-teal-500/[0.045] dark:bg-teal-400/[0.07]',
        dotCls: 'border-teal-500 bg-teal-500/15 dark:border-teal-400 dark:bg-teal-400/20',
      };
    case 'insurance':
      return {
        icon: ShieldCheck,
        label: '保险单',
        badgeCls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300',
        pillCls: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/18 dark:text-emerald-300',
        stripCls: 'bg-emerald-500',
        tintCls: 'bg-emerald-500/[0.045] dark:bg-emerald-400/[0.07]',
        dotCls: 'border-emerald-500 bg-emerald-500/15 dark:border-emerald-400 dark:bg-emerald-400/20',
      };
    case 'other':
    default:
      return {
        icon: FileImage,
        label: '其他凭证',
        badgeCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
        pillCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
        stripCls: 'bg-slate-500',
        tintCls: 'bg-slate-500/[0.04] dark:bg-slate-400/[0.06]',
        dotCls: 'border-slate-500 bg-slate-500/15 dark:border-slate-400 dark:bg-slate-400/20',
      };
  }
}

const EXPENSE_VISUALS: Record<ExpenseCategory, ExpenseVisual> = {
  flight: {
    icon: Plane,
    label: '机票',
    color: '#2563EB',
    iconCls: 'text-blue-600 dark:text-blue-400',
    badgeCls: 'bg-blue-600/12 text-blue-700 dark:bg-blue-400/18 dark:text-blue-300',
    pillCls: 'bg-blue-600/12 text-blue-700 dark:bg-blue-400/18 dark:text-blue-300',
    stripCls: 'bg-blue-600',
    tintCls: 'bg-blue-600/[0.045] dark:bg-blue-400/[0.07]',
    dotCls: 'border-blue-600 bg-blue-600/15 dark:border-blue-400 dark:bg-blue-400/20',
  },
  hotel: {
    icon: BedDouble,
    label: '酒店',
    color: '#0D9488',
    iconCls: 'text-teal-600 dark:text-teal-400',
    badgeCls: 'bg-teal-600/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
    pillCls: 'bg-teal-600/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300',
    stripCls: 'bg-teal-600',
    tintCls: 'bg-teal-600/[0.045] dark:bg-teal-400/[0.07]',
    dotCls: 'border-teal-600 bg-teal-600/15 dark:border-teal-400 dark:bg-teal-400/20',
  },
  transport: {
    icon: Car,
    label: '交通',
    color: '#0284C7',
    iconCls: 'text-sky-600 dark:text-sky-400',
    badgeCls: 'bg-sky-600/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
    pillCls: 'bg-sky-600/12 text-sky-700 dark:bg-sky-400/18 dark:text-sky-300',
    stripCls: 'bg-sky-600',
    tintCls: 'bg-sky-600/[0.045] dark:bg-sky-400/[0.07]',
    dotCls: 'border-sky-600 bg-sky-600/15 dark:border-sky-400 dark:bg-sky-400/20',
  },
  food: {
    icon: Utensils,
    label: '餐饮',
    color: '#EA580C',
    iconCls: 'text-orange-600 dark:text-orange-400',
    badgeCls: 'bg-orange-600/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300',
    pillCls: 'bg-orange-600/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300',
    stripCls: 'bg-orange-600',
    tintCls: 'bg-orange-600/[0.045] dark:bg-orange-400/[0.07]',
    dotCls: 'border-orange-600 bg-orange-600/15 dark:border-orange-400 dark:bg-orange-400/20',
  },
  activity: {
    icon: Ticket,
    label: '门票体验',
    color: '#C84B31',
    iconCls: 'text-rose-600 dark:text-rose-400',
    badgeCls: 'bg-rose-600/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
    pillCls: 'bg-rose-600/12 text-rose-700 dark:bg-rose-400/18 dark:text-rose-300',
    stripCls: 'bg-rose-600',
    tintCls: 'bg-rose-600/[0.045] dark:bg-rose-400/[0.07]',
    dotCls: 'border-rose-600 bg-rose-600/15 dark:border-rose-400 dark:bg-rose-400/20',
  },
  shopping: {
    icon: ShoppingBag,
    label: '购物',
    color: '#D97706',
    iconCls: 'text-amber-600 dark:text-amber-400',
    badgeCls: 'bg-amber-600/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
    pillCls: 'bg-amber-600/12 text-amber-700 dark:bg-amber-400/18 dark:text-amber-300',
    stripCls: 'bg-amber-600',
    tintCls: 'bg-amber-600/[0.045] dark:bg-amber-400/[0.07]',
    dotCls: 'border-amber-600 bg-amber-600/15 dark:border-amber-400 dark:bg-amber-400/20',
  },
  tips: {
    icon: Coins,
    label: '小费',
    color: '#65A30D',
    iconCls: 'text-lime-600 dark:text-lime-400',
    badgeCls: 'bg-lime-600/12 text-lime-700 dark:bg-lime-400/18 dark:text-lime-300',
    pillCls: 'bg-lime-600/12 text-lime-700 dark:bg-lime-400/18 dark:text-lime-300',
    stripCls: 'bg-lime-600',
    tintCls: 'bg-lime-600/[0.045] dark:bg-lime-400/[0.07]',
    dotCls: 'border-lime-600 bg-lime-600/15 dark:border-lime-400 dark:bg-lime-400/20',
  },
  gear: {
    icon: Backpack,
    label: '装备',
    color: '#475569',
    iconCls: 'text-slate-600 dark:text-slate-400',
    badgeCls: 'bg-slate-600/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    pillCls: 'bg-slate-600/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    stripCls: 'bg-slate-600',
    tintCls: 'bg-slate-600/[0.04] dark:bg-slate-400/[0.06]',
    dotCls: 'border-slate-600 bg-slate-600/15 dark:border-slate-400 dark:bg-slate-400/20',
  },
  other: {
    icon: Receipt,
    label: '其他',
    color: '#64748B',
    iconCls: 'text-slate-500 dark:text-slate-400',
    badgeCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    pillCls: 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/18 dark:text-slate-300',
    stripCls: 'bg-slate-500',
    tintCls: 'bg-slate-500/[0.04] dark:bg-slate-400/[0.06]',
    dotCls: 'border-slate-500 bg-slate-500/15 dark:border-slate-400 dark:bg-slate-400/20',
  },
};

export function resolveExpenseVisual(category: ExpenseCategory): ExpenseVisual {
  return EXPENSE_VISUALS[category] ?? EXPENSE_VISUALS.other;
}
