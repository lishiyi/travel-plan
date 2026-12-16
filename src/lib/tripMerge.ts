import type {
  Activity,
  ActivityAlternative,
  ChecklistItem,
  ChecklistSection,
  DailyCarryItem,
  JournalEntry,
  Trip,
  TripDay,
  TripDirtySection,
  TripExpense,
  TripMeal,
  VaultDocument,
  WishlistItem,
} from '../types/trip';

const SECTION_LABELS: Record<TripDirtySection, string> = {
  itinerary: '行程时间轴',
  checklists: '行前与打包清单',
  vault: '票夹与凭证',
  expenses: '记账',
  journal: '随手记',
  budget: '汇率与预算',
  meta: '行程基本信息',
};

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function compareIso(a?: string, b?: string): number {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const aValid = !Number.isNaN(ta);
  const bValid = !Number.isNaN(tb);
  if (aValid && bValid) {
    if (ta === tb) return 0;
    return ta > tb ? 1 : -1;
  }
  if (aValid) return 1;
  if (bValid) return -1;
  return (a ?? '').localeCompare(b ?? '');
}

function extractMetaSlice(trip: Trip) {
  return {
    title: trip.title,
    subtitle: trip.subtitle,
    destination: trip.destination,
    coordinates: trip.coordinates,
    accentColor: trip.accentColor,
    startDate: trip.startDate,
    endDate: trip.endDate,
    timezone: trip.timezone,
    homeTimezone: trip.homeTimezone,
    status: trip.status,
    overview: trip.overview,
    guide: trip.guide,
  };
}

function applyMetaSlice(target: Trip, source: Trip): void {
  target.title = source.title;
  target.subtitle = source.subtitle;
  target.destination = source.destination;
  target.coordinates = source.coordinates ? deepClone(source.coordinates) : undefined;
  target.accentColor = source.accentColor;
  target.startDate = source.startDate;
  target.endDate = source.endDate;
  target.timezone = source.timezone;
  target.homeTimezone = source.homeTimezone;
  target.status = source.status;
  target.overview = source.overview ? deepClone(source.overview) : undefined;
  target.guide = deepClone(source.guide);
}

/**
 * Lightweight section-level diff between two snapshots of the same Trip.
 * Used by AppContext to auto-tag local dirty sections without touching individual tabs.
 */
export function detectChangedSections(prev: Trip, next: Trip): TripDirtySection[] {
  const changed: TripDirtySection[] = [];
  if (!stableEqual(prev.days, next.days) || !stableEqual(prev.wishlist ?? [], next.wishlist ?? [])) {
    changed.push('itinerary');
  }
  if (!stableEqual(prev.checklists, next.checklists)) changed.push('checklists');
  if (!stableEqual(prev.vault, next.vault)) changed.push('vault');
  if (!stableEqual(prev.expenses, next.expenses)) changed.push('expenses');
  if (!stableEqual(prev.journal, next.journal)) changed.push('journal');
  if (!stableEqual(prev.currency, next.currency)) changed.push('budget');
  if (!stableEqual(extractMetaSlice(prev), extractMetaSlice(next))) changed.push('meta');
  return changed;
}

export function hasSubstantiveTripDiff(a: Trip, b: Trip): boolean {
  return detectChangedSections(a, b).length > 0;
}

/**
 * 3-way boolean merge for checked/completed flags.
 * Never falls back to blind `local || remote`, so unchecking on one device is respected.
 */
function mergeBooleanThreeWay(
  localVal: boolean,
  remoteVal: boolean,
  baseVal: boolean | undefined,
  preferLocal: boolean
): boolean {
  if (localVal === remoteVal) return localVal;
  if (baseVal !== undefined) {
    const localChanged = localVal !== baseVal;
    const remoteChanged = remoteVal !== baseVal;
    if (localChanged && !remoteChanged) return localVal;
    if (remoteChanged && !localChanged) return remoteVal;
  }
  return preferLocal ? localVal : remoteVal;
}

interface ThreeWayCollectionResult<T> {
  merged: T[];
  localOnlyCount: number;
  remoteOnlyCount: number;
  localDeletedCount: number;
  remoteDeletedCount: number;
  modifiedCount: number;
}

interface ThreeWayCollectionOptions<T> {
  preferLocal: boolean;
  remoteOwnsSection: boolean;
  combineBoth?: (localItem: T, remoteItem: T, baseItem?: T) => T;
}

/**
 * Standard 3-way merge for ID-keyed collections.
 * - When `baseList` is present:
 *   - Items in `base` deleted on one side & unchanged on the other stay deleted (never resurrected).
 *   - Delete-vs-modify conflicts follow `preferLocal` (respecting `dirtySections` / newer side).
 *   - Items not in `base` (genuinely added on either side) are preserved, even under `remoteOwnsSection`.
 *   - Items present in both & in `base`: single-side edits win cleanly; dual edits call `combineBoth` or pick `preferLocal`.
 * - When `baseList` is undefined (legacy upgrade before first base snapshot is seeded):
 *   - Falls back safely to ID union without blind boolean `l || r`.
 */
function mergeByIdThreeWay<T extends { id: string }>(
  localList: T[],
  remoteList: T[],
  baseList: T[] | undefined,
  options: ThreeWayCollectionOptions<T>
): ThreeWayCollectionResult<T> {
  const { preferLocal, remoteOwnsSection, combineBoth } = options;
  const hasBase = baseList !== undefined;
  const localMap = new Map<string, T>(localList.map((item) => [item.id, item]));
  const remoteMap = new Map<string, T>(remoteList.map((item) => [item.id, item]));
  const baseMap = hasBase
    ? new Map<string, T>(baseList.map((item) => [item.id, item]))
    : null;

  const primary = preferLocal ? localList : remoteList;
  const secondary = preferLocal ? remoteList : localList;

  const seen = new Set<string>();
  const merged: T[] = [];
  let localOnlyCount = 0;
  let remoteOnlyCount = 0;
  let localDeletedCount = 0;
  let remoteDeletedCount = 0;
  let modifiedCount = 0;

  const processId = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);

    const l = localMap.get(id);
    const r = remoteMap.get(id);
    const b = baseMap?.get(id);

    if (l && r) {
      if (b) {
        const localChanged = !stableEqual(l, b);
        const remoteChanged = !stableEqual(r, b);
        if (!localChanged && !remoteChanged) {
          merged.push(deepClone(l));
        } else if (localChanged && !remoteChanged) {
          merged.push(deepClone(l));
        } else if (!localChanged && remoteChanged) {
          merged.push(deepClone(r));
        } else {
          modifiedCount += 1;
          merged.push(combineBoth ? combineBoth(l, r, b) : deepClone(preferLocal ? l : r));
        }
      } else {
        if (!stableEqual(l, r)) {
          modifiedCount += 1;
        }
        merged.push(combineBoth ? combineBoth(l, r, undefined) : deepClone(preferLocal ? l : r));
      }
      return;
    }

    if (l && !r) {
      if (hasBase) {
        if (b) {
          // Existed in base, deleted on remote
          const localChanged = !stableEqual(l, b);
          if (!localChanged || remoteOwnsSection) {
            remoteDeletedCount += 1;
            return;
          }
          // Delete-vs-modify conflict: resolve via preferLocal
          if (preferLocal) {
            modifiedCount += 1;
            merged.push(deepClone(l));
          } else {
            remoteDeletedCount += 1;
          }
          return;
        }
        // Not in base -> genuinely newly added on local (keep even under remoteOwnsSection)
        localOnlyCount += 1;
        merged.push(deepClone(l));
        return;
      }

      // Legacy no-base fallback
      localOnlyCount += 1;
      merged.push(deepClone(l));
      return;
    }

    if (!l && r) {
      if (hasBase) {
        if (b) {
          // Existed in base, deleted on local
          const remoteChanged = !stableEqual(r, b);
          if (!remoteChanged) {
            localDeletedCount += 1;
            return;
          }
          // Delete-vs-modify conflict: resolve via preferLocal
          if (preferLocal) {
            localDeletedCount += 1;
          } else {
            modifiedCount += 1;
            merged.push(deepClone(r));
          }
          return;
        }
        // Not in base -> genuinely newly added on remote
        remoteOnlyCount += 1;
        merged.push(deepClone(r));
        return;
      }

      // Legacy no-base fallback
      remoteOnlyCount += 1;
      merged.push(deepClone(r));
    }
  };

  for (const item of primary) processId(item.id);
  for (const item of secondary) processId(item.id);

  return {
    merged,
    localOnlyCount,
    remoteOnlyCount,
    localDeletedCount,
    remoteDeletedCount,
    modifiedCount,
  };
}

function resolveSectionPreferLocal(params: {
  localChanged: boolean | null;
  remoteChanged: boolean | null;
  localIsNewer: boolean;
  localDirty: boolean;
  hasLocalDirtyInfo: boolean;
}): { preferLocal: boolean; remoteOwnsSection: boolean } {
  const { localChanged, remoteChanged, localIsNewer, localDirty, hasLocalDirtyInfo } = params;
  const remoteOwnsSection = hasLocalDirtyInfo && !localDirty;
  if (localChanged !== null && remoteChanged !== null) {
    if (localChanged && !remoteChanged) {
      return { preferLocal: true, remoteOwnsSection: false };
    }
    if (!localChanged && remoteChanged) {
      return { preferLocal: false, remoteOwnsSection };
    }
  }
  const preferLocal = remoteOwnsSection ? false : localIsNewer;
  return { preferLocal, remoteOwnsSection };
}

function mergeExpenses(
  localExpenses: TripExpense[],
  remoteExpenses: TripExpense[],
  baseExpenses: TripExpense[] | undefined,
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): {
  merged: TripExpense[];
  localAdded: number;
  remoteAdded: number;
  localDeleted: number;
  remoteDeleted: number;
} {
  const { preferLocal, remoteOwnsSection } = resolveSectionPreferLocal({
    localChanged: baseExpenses ? !stableEqual(localExpenses, baseExpenses) : null,
    remoteChanged: baseExpenses ? !stableEqual(remoteExpenses, baseExpenses) : null,
    localIsNewer,
    localDirty,
    hasLocalDirtyInfo,
  });

  const res = mergeByIdThreeWay(localExpenses, remoteExpenses, baseExpenses, {
    preferLocal,
    remoteOwnsSection,
  });

  res.merged.sort((a, b) => {
    const dateCmp = (a.date || '').localeCompare(b.date || '');
    if (dateCmp !== 0) return dateCmp;
    return compareIso(a.createdAt, b.createdAt);
  });

  return {
    merged: res.merged,
    localAdded: res.localOnlyCount,
    remoteAdded: res.remoteOnlyCount,
    localDeleted: res.localDeletedCount,
    remoteDeleted: res.remoteDeletedCount,
  };
}

function mergeJournals(
  localJournal: JournalEntry[],
  remoteJournal: JournalEntry[],
  baseJournal: JournalEntry[] | undefined,
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): {
  merged: JournalEntry[];
  localAdded: number;
  remoteAdded: number;
  localDeleted: number;
  remoteDeleted: number;
} {
  const { preferLocal, remoteOwnsSection } = resolveSectionPreferLocal({
    localChanged: baseJournal ? !stableEqual(localJournal, baseJournal) : null,
    remoteChanged: baseJournal ? !stableEqual(remoteJournal, baseJournal) : null,
    localIsNewer,
    localDirty,
    hasLocalDirtyInfo,
  });

  const res = mergeByIdThreeWay(localJournal, remoteJournal, baseJournal, {
    preferLocal: hasLocalDirtyInfo && localDirty && !baseJournal ? true : preferLocal,
    remoteOwnsSection,
  });

  res.merged.sort((a, b) => compareIso(b.createdAt, a.createdAt));
  return {
    merged: res.merged,
    localAdded: res.localOnlyCount,
    remoteAdded: res.remoteOnlyCount,
    localDeleted: res.localDeletedCount,
    remoteDeleted: res.remoteDeletedCount,
  };
}

function mergeVaultDocuments(
  localDocs: VaultDocument[],
  remoteDocs: VaultDocument[],
  baseDocs: VaultDocument[] | undefined,
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): {
  merged: VaultDocument[];
  localAdded: number;
  remoteAdded: number;
  localDeleted: number;
  remoteDeleted: number;
  preservedBlobs: number;
} {
  const { preferLocal, remoteOwnsSection } = resolveSectionPreferLocal({
    localChanged: baseDocs ? !stableEqual(localDocs, baseDocs) : null,
    remoteChanged: baseDocs ? !stableEqual(remoteDocs, baseDocs) : null,
    localIsNewer,
    localDirty,
    hasLocalDirtyInfo,
  });

  let preservedBlobs = 0;

  const res = mergeByIdThreeWay(localDocs, remoteDocs, baseDocs, {
    preferLocal,
    remoteOwnsSection,
    combineBoth: (localDoc, remoteDoc, baseDoc) => {
      const winner = deepClone(preferLocal ? localDoc : remoteDoc);
      const other = preferLocal ? remoteDoc : localDoc;
      // Preserve a valid blobKey attachment unless the winning side explicitly removed an existing base blobKey
      const winnerRemovedBaseBlob = Boolean(baseDoc?.blobKey && !winner.blobKey);
      if (!winner.blobKey && other.blobKey && !winnerRemovedBaseBlob) {
        winner.blobKey = other.blobKey;
        if (!winner.mimeType && other.mimeType) winner.mimeType = other.mimeType;
        if (!winner.createdAt && other.createdAt) winner.createdAt = other.createdAt;
        preservedBlobs += 1;
      }
      return winner;
    },
  });

  return {
    merged: res.merged,
    localAdded: res.localOnlyCount,
    remoteAdded: res.remoteOnlyCount,
    localDeleted: res.localDeletedCount,
    remoteDeleted: res.remoteDeletedCount,
    preservedBlobs,
  };
}

function mergeChecklistSections(
  localSections: ChecklistSection[],
  remoteSections: ChecklistSection[],
  baseSections: ChecklistSection[] | undefined,
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): {
  merged: ChecklistSection[];
  localAddedItems: number;
  remoteAddedItems: number;
  localDeletedItems: number;
  remoteDeletedItems: number;
  checkDiffs: number;
} {
  const { preferLocal, remoteOwnsSection } = resolveSectionPreferLocal({
    localChanged: baseSections ? !stableEqual(localSections, baseSections) : null,
    remoteChanged: baseSections ? !stableEqual(remoteSections, baseSections) : null,
    localIsNewer,
    localDirty,
    hasLocalDirtyInfo,
  });

  let localAddedItems = 0;
  let remoteAddedItems = 0;
  let localDeletedItems = 0;
  let remoteDeletedItems = 0;
  let checkDiffs = 0;

  const mergeItems = (
    localItems: ChecklistItem[],
    remoteItems: ChecklistItem[],
    baseItems: ChecklistItem[] | undefined
  ): ChecklistItem[] => {
    const itemsRes = mergeByIdThreeWay(localItems, remoteItems, baseItems, {
      preferLocal,
      remoteOwnsSection,
      combineBoth: (l, r, b) => {
        if (remoteOwnsSection && !b) {
          if (l.checked !== r.checked) checkDiffs += 1;
          return deepClone(r);
        }
        const winner = deepClone(preferLocal ? l : r);
        if (l.checked !== r.checked) {
          checkDiffs += 1;
          winner.checked = mergeBooleanThreeWay(
            Boolean(l.checked),
            Boolean(r.checked),
            b ? Boolean(b.checked) : undefined,
            preferLocal
          );
        }
        return winner;
      },
    });
    localAddedItems += itemsRes.localOnlyCount;
    remoteAddedItems += itemsRes.remoteOnlyCount;
    localDeletedItems += itemsRes.localDeletedCount;
    remoteDeletedItems += itemsRes.remoteDeletedCount;
    return itemsRes.merged;
  };

  const secRes = mergeByIdThreeWay(localSections, remoteSections, baseSections, {
    preferLocal,
    remoteOwnsSection,
    combineBoth: (lSec, rSec, bSec) => {
      const lHeader = { title: lSec.title, subtitle: lSec.subtitle };
      const rHeader = { title: rSec.title, subtitle: rSec.subtitle };
      const bHeader = bSec ? { title: bSec.title, subtitle: bSec.subtitle } : null;
      let headerSource = preferLocal ? lSec : rSec;
      if (bHeader) {
        const lHeadChanged = !stableEqual(lHeader, bHeader);
        const rHeadChanged = !stableEqual(rHeader, bHeader);
        if (lHeadChanged && !rHeadChanged) headerSource = lSec;
        else if (!lHeadChanged && rHeadChanged) headerSource = rSec;
      }
      const next = deepClone(headerSource);
      next.items = mergeItems(lSec.items, rSec.items, bSec?.items);
      return next;
    },
  });

  // Count items from wholly added/deleted sections
  const baseSecMap = baseSections ? new Map(baseSections.map((s) => [s.id, s])) : null;
  const localSecMap = new Map(localSections.map((s) => [s.id, s]));
  const remoteSecMap = new Map(remoteSections.map((s) => [s.id, s]));
  for (const sec of secRes.merged) {
    const inL = localSecMap.has(sec.id);
    const inR = remoteSecMap.has(sec.id);
    if (inL && !inR && !baseSecMap?.has(sec.id)) {
      localAddedItems += sec.items.length;
    } else if (inR && !inL && !baseSecMap?.has(sec.id)) {
      remoteAddedItems += sec.items.length;
    }
  }
  if (baseSections) {
    const mergedIds = new Set(secRes.merged.map((s) => s.id));
    for (const bSec of baseSections) {
      if (!mergedIds.has(bSec.id)) {
        if (!localSecMap.has(bSec.id)) localDeletedItems += bSec.items.length;
        else if (!remoteSecMap.has(bSec.id)) remoteDeletedItems += bSec.items.length;
      }
    }
  }

  return {
    merged: secRes.merged,
    localAddedItems,
    remoteAddedItems,
    localDeletedItems,
    remoteDeletedItems,
    checkDiffs,
  };
}

function mergeAlternatives(
  localAlts: ActivityAlternative[] | undefined,
  remoteAlts: ActivityAlternative[] | undefined,
  baseAlts: ActivityAlternative[] | undefined,
  preferLocal: boolean,
  remoteOwnsSection: boolean
): ActivityAlternative[] | undefined {
  if (!localAlts?.length && !remoteAlts?.length) return undefined;
  const res = mergeByIdThreeWay(
    localAlts ?? [],
    remoteAlts ?? [],
    baseAlts,
    { preferLocal, remoteOwnsSection }
  );
  return res.merged.length > 0 ? res.merged : undefined;
}

function mergeActivities(
  localActivities: Activity[],
  remoteActivities: Activity[],
  baseActivities: Activity[] | undefined,
  preferLocal: boolean,
  remoteOwnsSection: boolean
): {
  merged: Activity[];
  localAdded: number;
  remoteAdded: number;
  localDeleted: number;
  remoteDeleted: number;
  modifiedCount: number;
} {
  const res = mergeByIdThreeWay(localActivities, remoteActivities, baseActivities, {
    preferLocal,
    remoteOwnsSection,
    combineBoth: (l, r, b) => {
      if (remoteOwnsSection && !b) {
        return deepClone(r);
      }

      const winner = deepClone(preferLocal ? l : r);
      const mergedAlts = mergeAlternatives(
        l.alternatives,
        r.alternatives,
        b?.alternatives,
        preferLocal,
        remoteOwnsSection
      );
      if (mergedAlts) {
        winner.alternatives = mergedAlts;
      } else {
        delete winner.alternatives;
      }

      if (l.completed !== r.completed) {
        winner.completed = mergeBooleanThreeWay(
          Boolean(l.completed),
          Boolean(r.completed),
          b ? Boolean(b.completed) : undefined,
          preferLocal
        );
      }

      if (l.activeAlternativeId !== r.activeAlternativeId) {
        if (b) {
          const lAltChanged = l.activeAlternativeId !== b.activeAlternativeId;
          const rAltChanged = r.activeAlternativeId !== b.activeAlternativeId;
          if (lAltChanged && !rAltChanged) {
            winner.activeAlternativeId = l.activeAlternativeId;
          } else if (!lAltChanged && rAltChanged) {
            winner.activeAlternativeId = r.activeAlternativeId;
          } else {
            winner.activeAlternativeId = preferLocal
              ? l.activeAlternativeId
              : r.activeAlternativeId;
          }
        } else {
          winner.activeAlternativeId = preferLocal
            ? l.activeAlternativeId
            : r.activeAlternativeId;
        }
      }

      return winner;
    },
  });

  return {
    merged: res.merged,
    localAdded: res.localOnlyCount,
    remoteAdded: res.remoteOnlyCount,
    localDeleted: res.localDeletedCount,
    remoteDeleted: res.remoteDeletedCount,
    modifiedCount: res.modifiedCount,
  };
}

function mergeDailyCarry(
  localItems: DailyCarryItem[],
  remoteItems: DailyCarryItem[],
  baseItems: DailyCarryItem[] | undefined,
  preferLocal: boolean,
  remoteOwnsSection: boolean
): DailyCarryItem[] {
  const res = mergeByIdThreeWay(localItems, remoteItems, baseItems, {
    preferLocal,
    remoteOwnsSection,
    combineBoth: (l, r, b) => {
      if (remoteOwnsSection && !b) {
        return deepClone(r);
      }
      const winner = deepClone(preferLocal ? l : r);
      if (l.checked !== r.checked) {
        winner.checked = mergeBooleanThreeWay(
          Boolean(l.checked),
          Boolean(r.checked),
          b ? Boolean(b.checked) : undefined,
          preferLocal
        );
      }
      return winner;
    },
  });
  return res.merged;
}

function extractDayHeader(day: TripDay) {
  return {
    date: day.date,
    weekday: day.weekday,
    title: day.title,
    subtitle: day.subtitle,
    pace: day.pace,
    departTimeLabel: day.departTimeLabel,
    hotelId: day.hotelId,
  };
}

function mergeDays(
  localDays: TripDay[],
  remoteDays: TripDay[],
  baseDays: TripDay[] | undefined,
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): {
  merged: TripDay[];
  localAddedActs: number;
  remoteAddedActs: number;
  localDeletedActs: number;
  remoteDeletedActs: number;
  localAddedMeals: number;
  remoteAddedMeals: number;
} {
  const { preferLocal, remoteOwnsSection } = resolveSectionPreferLocal({
    localChanged: baseDays ? !stableEqual(localDays, baseDays) : null,
    remoteChanged: baseDays ? !stableEqual(remoteDays, baseDays) : null,
    localIsNewer,
    localDirty,
    hasLocalDirtyInfo,
  });

  const hasBase = baseDays !== undefined;
  const lMap = new Map<number, TripDay>(localDays.map((d) => [d.dayNumber, d]));
  const rMap = new Map<number, TripDay>(remoteDays.map((d) => [d.dayNumber, d]));
  const bMap = hasBase ? new Map<number, TripDay>(baseDays.map((d) => [d.dayNumber, d])) : null;
  const allDayNumbers = Array.from(new Set([...lMap.keys(), ...rMap.keys()])).sort((a, b) => a - b);

  let localAddedActs = 0;
  let remoteAddedActs = 0;
  let localDeletedActs = 0;
  let remoteDeletedActs = 0;
  let localAddedMeals = 0;
  let remoteAddedMeals = 0;

  const merged: TripDay[] = [];

  for (const dayNumber of allDayNumbers) {
    const lDay = lMap.get(dayNumber);
    const rDay = rMap.get(dayNumber);
    const bDay = bMap?.get(dayNumber);

    if (lDay && !rDay) {
      if (hasBase && bDay) {
        const localChanged = !stableEqual(lDay, bDay);
        if (!localChanged || remoteOwnsSection || !preferLocal) {
          remoteDeletedActs += lDay.activities.length;
          continue;
        }
      }
      localAddedActs += lDay.activities.length;
      localAddedMeals += lDay.meals.length;
      merged.push(deepClone(lDay));
      continue;
    }

    if (rDay && !lDay) {
      if (hasBase && bDay) {
        const remoteChanged = !stableEqual(rDay, bDay);
        if (!remoteChanged || preferLocal) {
          localDeletedActs += rDay.activities.length;
          continue;
        }
      }
      remoteAddedActs += rDay.activities.length;
      remoteAddedMeals += rDay.meals.length;
      merged.push(deepClone(rDay));
      continue;
    }

    const local = lDay!;
    const remote = rDay!;

    // Pick day header fields via 3-way comparison when baseDay is available
    let headerSource = preferLocal ? local : remote;
    if (bDay) {
      const lHeaderChanged = !stableEqual(extractDayHeader(local), extractDayHeader(bDay));
      const rHeaderChanged = !stableEqual(extractDayHeader(remote), extractDayHeader(bDay));
      if (lHeaderChanged && !rHeaderChanged) headerSource = local;
      else if (!lHeaderChanged && rHeaderChanged) headerSource = remote;
    }
    const nextDay = deepClone(headerSource);

    const acts = mergeActivities(
      local.activities,
      remote.activities,
      bDay?.activities,
      preferLocal,
      remoteOwnsSection
    );
    localAddedActs += acts.localAdded;
    remoteAddedActs += acts.remoteAdded;
    localDeletedActs += acts.localDeleted;
    remoteDeletedActs += acts.remoteDeleted;
    nextDay.activities = acts.merged;

    nextDay.dailyCarry = mergeDailyCarry(
      local.dailyCarry,
      remote.dailyCarry,
      bDay?.dailyCarry,
      preferLocal,
      remoteOwnsSection
    );

    const meals = mergeByIdThreeWay<TripMeal>(
      local.meals,
      remote.meals,
      bDay?.meals,
      { preferLocal, remoteOwnsSection }
    );
    localAddedMeals += meals.localOnlyCount;
    remoteAddedMeals += meals.remoteOnlyCount;
    nextDay.meals = meals.merged;

    if (local.alerts?.length || remote.alerts?.length || bDay?.alerts?.length) {
      const alertsRes = mergeByIdThreeWay(
        local.alerts ?? [],
        remote.alerts ?? [],
        bDay?.alerts,
        { preferLocal, remoteOwnsSection }
      );
      nextDay.alerts = alertsRes.merged;
    }

    if (bDay) {
      const lNoteChanged = (local.dayNotes ?? '') !== (bDay.dayNotes ?? '');
      const rNoteChanged = (remote.dayNotes ?? '') !== (bDay.dayNotes ?? '');
      if (lNoteChanged && !rNoteChanged) {
        nextDay.dayNotes = local.dayNotes;
      } else if (!lNoteChanged && rNoteChanged) {
        nextDay.dayNotes = remote.dayNotes;
      } else {
        nextDay.dayNotes = preferLocal ? local.dayNotes : remote.dayNotes;
      }
    } else {
      const localNote = local.dayNotes?.trim() ?? '';
      const remoteNote = remote.dayNotes?.trim() ?? '';
      if (!localNote && remoteNote) {
        nextDay.dayNotes = remote.dayNotes;
      } else if (localNote && !remoteNote) {
        nextDay.dayNotes = local.dayNotes;
      }
    }

    merged.push(nextDay);
  }

  return {
    merged,
    localAddedActs,
    remoteAddedActs,
    localDeletedActs,
    remoteDeletedActs,
    localAddedMeals,
    remoteAddedMeals,
  };
}

export interface SmartMergeOutcome {
  mergedTrip: Trip;
  localSummary: string[];
  remoteSummary: string[];
  mergePreviewSummary: string[];
}

export function mergeTripsSmart(
  localTrip: Trip,
  remoteTrip: Trip,
  localDirtySections?: TripDirtySection[],
  baseTrip?: Trip | null
): SmartMergeOutcome {
  const dirtySet = new Set<TripDirtySection>(localDirtySections ?? []);
  const hasLocalDirtyInfo = dirtySet.size > 0;
  const base = baseTrip ?? undefined;
  const diffSections = detectChangedSections(localTrip, remoteTrip);
  const localIsNewer = compareIso(localTrip.updatedAt, remoteTrip.updatedAt) >= 0;
  const newer = localIsNewer ? localTrip : remoteTrip;

  const mergedTrip: Trip = deepClone(newer);

  // 0. Budget & Meta (3-way when baseTrip is available, else dirty-aware fallback)
  if (base) {
    const localBudgetChanged = !stableEqual(localTrip.currency, base.currency);
    const remoteBudgetChanged = !stableEqual(remoteTrip.currency, base.currency);
    if (localBudgetChanged && !remoteBudgetChanged) {
      mergedTrip.currency = deepClone(localTrip.currency);
    } else if (!localBudgetChanged && remoteBudgetChanged) {
      mergedTrip.currency = deepClone(remoteTrip.currency);
    } else if (localBudgetChanged && remoteBudgetChanged) {
      const preferLocalBudget = hasLocalDirtyInfo && !dirtySet.has('budget') ? false : localIsNewer;
      mergedTrip.currency = deepClone(preferLocalBudget ? localTrip.currency : remoteTrip.currency);
    }

    const baseMeta = extractMetaSlice(base);
    const localMetaChanged = !stableEqual(extractMetaSlice(localTrip), baseMeta);
    const remoteMetaChanged = !stableEqual(extractMetaSlice(remoteTrip), baseMeta);
    if (localMetaChanged && !remoteMetaChanged) {
      applyMetaSlice(mergedTrip, localTrip);
    } else if (!localMetaChanged && remoteMetaChanged) {
      applyMetaSlice(mergedTrip, remoteTrip);
    } else if (localMetaChanged && remoteMetaChanged) {
      const preferLocalMeta = hasLocalDirtyInfo && !dirtySet.has('meta') ? false : localIsNewer;
      applyMetaSlice(mergedTrip, preferLocalMeta ? localTrip : remoteTrip);
    }
  } else {
    if (hasLocalDirtyInfo && !dirtySet.has('budget') && !stableEqual(localTrip.currency, remoteTrip.currency)) {
      mergedTrip.currency = deepClone(remoteTrip.currency);
    }
    if (hasLocalDirtyInfo && !dirtySet.has('meta') && !stableEqual(extractMetaSlice(localTrip), extractMetaSlice(remoteTrip))) {
      applyMetaSlice(mergedTrip, remoteTrip);
    }
  }

  // 1. Expenses
  const expensesRes = mergeExpenses(
    localTrip.expenses,
    remoteTrip.expenses,
    base?.expenses,
    localIsNewer,
    dirtySet.has('expenses'),
    hasLocalDirtyInfo
  );
  mergedTrip.expenses = expensesRes.merged;

  // 2. Journal
  const journalRes = mergeJournals(
    localTrip.journal,
    remoteTrip.journal,
    base?.journal,
    localIsNewer,
    dirtySet.has('journal'),
    hasLocalDirtyInfo
  );
  mergedTrip.journal = journalRes.merged;

  // 3. Vault
  const vaultDirty = dirtySet.has('vault');
  const vaultPolicy = resolveSectionPreferLocal({
    localChanged: base ? !stableEqual(localTrip.vault, base.vault) : null,
    remoteChanged: base ? !stableEqual(remoteTrip.vault, base.vault) : null,
    localIsNewer,
    localDirty: vaultDirty,
    hasLocalDirtyInfo,
  });
  const flightsRes = mergeByIdThreeWay(
    localTrip.vault.flights,
    remoteTrip.vault.flights,
    base?.vault.flights,
    vaultPolicy
  );
  const hotelsRes = mergeByIdThreeWay(
    localTrip.vault.hotels,
    remoteTrip.vault.hotels,
    base?.vault.hotels,
    vaultPolicy
  );
  const bookingsRes = mergeByIdThreeWay(
    localTrip.vault.bookings,
    remoteTrip.vault.bookings,
    base?.vault.bookings,
    vaultPolicy
  );
  const docsRes = mergeVaultDocuments(
    localTrip.vault.documents,
    remoteTrip.vault.documents,
    base?.vault.documents,
    localIsNewer,
    vaultDirty,
    hasLocalDirtyInfo
  );
  mergedTrip.vault = {
    flights: flightsRes.merged,
    hotels: hotelsRes.merged,
    bookings: bookingsRes.merged,
    documents: docsRes.merged,
  };

  // 4. Checklists
  const checklistsDirty = dirtySet.has('checklists');
  const preTripRes = mergeChecklistSections(
    localTrip.checklists.preTrip,
    remoteTrip.checklists.preTrip,
    base?.checklists.preTrip,
    localIsNewer,
    checklistsDirty,
    hasLocalDirtyInfo
  );
  const packingRes = mergeChecklistSections(
    localTrip.checklists.packing,
    remoteTrip.checklists.packing,
    base?.checklists.packing,
    localIsNewer,
    checklistsDirty,
    hasLocalDirtyInfo
  );
  mergedTrip.checklists = {
    preTrip: preTripRes.merged,
    packing: packingRes.merged,
  };

  // 5. Days (activities, dailyCarry, meals, alerts, dayNotes) & Wishlist
  const itineraryDirty = dirtySet.has('itinerary');
  const daysRes = mergeDays(
    localTrip.days,
    remoteTrip.days,
    base?.days,
    localIsNewer,
    itineraryDirty,
    hasLocalDirtyInfo
  );
  mergedTrip.days = daysRes.merged;

  const localWishlist = localTrip.wishlist ?? [];
  const remoteWishlist = remoteTrip.wishlist ?? [];
  const baseWishlist = base ? (base.wishlist ?? []) : undefined;
  const wishlistPolicy = resolveSectionPreferLocal({
    localChanged: baseWishlist !== undefined ? !stableEqual(localWishlist, baseWishlist) : null,
    remoteChanged: baseWishlist !== undefined ? !stableEqual(remoteWishlist, baseWishlist) : null,
    localIsNewer,
    localDirty: itineraryDirty,
    hasLocalDirtyInfo,
  });
  const wishlistRes = mergeByIdThreeWay<WishlistItem>(
    localWishlist,
    remoteWishlist,
    baseWishlist,
    wishlistPolicy
  );
  mergedTrip.wishlist = wishlistRes.merged;

  // Ensure merged timestamp is the latest of both sides and now
  const maxMs = Math.max(
    Date.parse(localTrip.updatedAt) || 0,
    Date.parse(remoteTrip.updatedAt) || 0,
    Date.now()
  );
  mergedTrip.updatedAt = new Date(maxMs).toISOString();

  // 6. Human-readable Chinese summaries
  const localSummary: string[] = [];
  const remoteSummary: string[] = [];
  const mergePreviewSummary: string[] = [];

  const localChangedSections = base ? detectChangedSections(base, localTrip) : Array.from(dirtySet);
  const remoteChangedSections = base
    ? detectChangedSections(base, remoteTrip)
    : diffSections.filter((s) => !dirtySet.has(s));

  if (localChangedSections.length > 0) {
    const names = localChangedSections.map((s) => SECTION_LABELS[s]);
    localSummary.push(`本机修改了 ${names.join('、')}`);
  }
  if (expensesRes.localAdded > 0) localSummary.push(`本机新增 ${expensesRes.localAdded} 笔支出`);
  if (expensesRes.localDeleted > 0) localSummary.push(`本机删除 ${expensesRes.localDeleted} 笔支出`);
  if (journalRes.localAdded > 0) localSummary.push(`本机新增 ${journalRes.localAdded} 条随手记`);
  if (daysRes.localAddedActs > 0) localSummary.push(`本机新增 ${daysRes.localAddedActs} 个行程活动`);
  if (daysRes.localDeletedActs > 0) localSummary.push(`本机删除 ${daysRes.localDeletedActs} 个行程活动`);
  if (daysRes.localAddedMeals > 0) localSummary.push(`本机新增 ${daysRes.localAddedMeals} 条餐饮安排`);
  if (wishlistRes.localOnlyCount > 0) localSummary.push(`本机新增 ${wishlistRes.localOnlyCount} 条待定灵感`);
  if (wishlistRes.localDeletedCount > 0) localSummary.push(`本机删除 ${wishlistRes.localDeletedCount} 条待定灵感`);
  const localChecklistAdded = preTripRes.localAddedItems + packingRes.localAddedItems;
  const localChecklistDeleted = preTripRes.localDeletedItems + packingRes.localDeletedItems;
  if (localChecklistAdded > 0) localSummary.push(`本机新增 ${localChecklistAdded} 项清单`);
  if (localChecklistDeleted > 0) localSummary.push(`本机删除 ${localChecklistDeleted} 项清单`);
  if (docsRes.localAdded > 0) localSummary.push(`本机新增 ${docsRes.localAdded} 份票夹凭证`);
  if (localSummary.length === 0) {
    localSummary.push(
      diffSections.length > 0
        ? `本机与远端在 ${diffSections.map((s) => SECTION_LABELS[s]).join('、')} 存在差异`
        : '本机版本存在较新时间戳'
    );
  }

  if (remoteChangedSections.length > 0) {
    remoteSummary.push(`远端更新了 ${remoteChangedSections.map((s) => SECTION_LABELS[s]).join('、')}`);
  }
  if (expensesRes.remoteAdded > 0) remoteSummary.push(`远端新增 ${expensesRes.remoteAdded} 笔支出`);
  if (expensesRes.remoteDeleted > 0) remoteSummary.push(`远端删除 ${expensesRes.remoteDeleted} 笔支出`);
  if (journalRes.remoteAdded > 0) remoteSummary.push(`远端新增 ${journalRes.remoteAdded} 条随手记`);
  if (daysRes.remoteAddedActs > 0) remoteSummary.push(`远端新增 ${daysRes.remoteAddedActs} 个行程活动`);
  if (daysRes.remoteDeletedActs > 0) remoteSummary.push(`远端删除 ${daysRes.remoteDeletedActs} 个行程活动`);
  if (daysRes.remoteAddedMeals > 0) remoteSummary.push(`远端新增 ${daysRes.remoteAddedMeals} 条餐饮安排`);
  if (wishlistRes.remoteOnlyCount > 0) remoteSummary.push(`远端新增 ${wishlistRes.remoteOnlyCount} 条待定灵感`);
  if (wishlistRes.remoteDeletedCount > 0) remoteSummary.push(`远端删除 ${wishlistRes.remoteDeletedCount} 条待定灵感`);
  const remoteChecklistAdded = preTripRes.remoteAddedItems + packingRes.remoteAddedItems;
  const remoteChecklistDeleted = preTripRes.remoteDeletedItems + packingRes.remoteDeletedItems;
  if (remoteChecklistAdded > 0) remoteSummary.push(`远端新增 ${remoteChecklistAdded} 项清单`);
  if (remoteChecklistDeleted > 0) remoteSummary.push(`远端删除 ${remoteChecklistDeleted} 项清单`);
  if (docsRes.remoteAdded > 0) remoteSummary.push(`远端新增 ${docsRes.remoteAdded} 份票夹凭证`);
  if (remoteSummary.length === 0) {
    remoteSummary.push(
      diffSections.length > 0
        ? `远端同步了 ${diffSections.map((s) => SECTION_LABELS[s]).join('、')} 的更新`
        : '远端版本存在较新时间戳'
    );
  }

  const totalAddedExpenses = expensesRes.localAdded + expensesRes.remoteAdded;
  const totalAddedJournals = journalRes.localAdded + journalRes.remoteAdded;
  const totalAddedActs = daysRes.localAddedActs + daysRes.remoteAddedActs;
  const totalAddedWishlist = wishlistRes.localOnlyCount + wishlistRes.remoteOnlyCount;
  const totalAddedChecklist = localChecklistAdded + remoteChecklistAdded;
  const totalDeleted =
    expensesRes.localDeleted +
    expensesRes.remoteDeleted +
    journalRes.localDeleted +
    journalRes.remoteDeleted +
    daysRes.localDeletedActs +
    daysRes.remoteDeletedActs +
    wishlistRes.localDeletedCount +
    wishlistRes.remoteDeletedCount +
    localChecklistDeleted +
    remoteChecklistDeleted +
    docsRes.localDeleted +
    docsRes.remoteDeleted +
    flightsRes.localDeletedCount +
    flightsRes.remoteDeletedCount +
    hotelsRes.localDeletedCount +
    hotelsRes.remoteDeletedCount +
    bookingsRes.localDeletedCount +
    bookingsRes.remoteDeletedCount;

  const preservedParts: string[] = [];
  if (totalAddedExpenses > 0) preservedParts.push(`双方新增的 ${totalAddedExpenses} 笔支出`);
  if (totalAddedJournals > 0) preservedParts.push(`${totalAddedJournals} 条随手记`);
  if (totalAddedActs > 0) preservedParts.push(`${totalAddedActs} 个行程活动`);
  if (totalAddedWishlist > 0) preservedParts.push(`${totalAddedWishlist} 条待定灵感`);
  if (totalAddedChecklist > 0) preservedParts.push(`${totalAddedChecklist} 项清单`);

  if (preservedParts.length > 0) {
    mergePreviewSummary.push(`无损保留${preservedParts.join('、')}`);
  }
  if (base && totalDeleted > 0) {
    mergePreviewSummary.push(`基于上次同步快照尊重双方删除的 ${totalDeleted} 项记录，不会复活已删条目`);
  }
  if (preTripRes.checkDiffs + packingRes.checkDiffs > 0 || diffSections.includes('checklists')) {
    mergePreviewSummary.push(
      base
        ? '基于上次同步快照三方合并清单勾选状态（支持正确同步取消勾选）'
        : '按板块最新状态合并双方清单勾选'
    );
  }
  if (diffSections.includes('itinerary')) {
    mergePreviewSummary.push('合并每日行程活动、备选方案与随身物品状态');
  }
  if (docsRes.preservedBlobs > 0 || docsRes.localAdded + docsRes.remoteAdded > 0) {
    mergePreviewSummary.push('保留全部票夹凭证及离线二维码图片关联');
  }
  if (mergePreviewSummary.length === 0) {
    mergePreviewSummary.push(
      base
        ? '基于上次同步快照执行三方合并，保留双方有效修改'
        : '以较新版本为基底并保留双方各板块新增条目'
    );
  }

  return {
    mergedTrip,
    localSummary,
    remoteSummary,
    mergePreviewSummary,
  };
}
