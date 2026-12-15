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

/**
 * Lightweight section-level diff between two snapshots of the same Trip.
 * Used by AppContext to auto-tag local dirty sections without touching individual tabs.
 */
export function detectChangedSections(prev: Trip, next: Trip): TripDirtySection[] {
  const changed: TripDirtySection[] = [];
  if (!stableEqual(prev.days, next.days)) changed.push('itinerary');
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

function mergeByIdUnion<T extends { id: string }>(
  localList: T[],
  remoteList: T[],
  preferLocalOnConflict: boolean
): { merged: T[]; localOnlyCount: number; remoteOnlyCount: number; modifiedCount: number } {
  const localMap = new Map<string, T>(localList.map((item) => [item.id, item]));
  const remoteMap = new Map<string, T>(remoteList.map((item) => [item.id, item]));
  const primary = preferLocalOnConflict ? localList : remoteList;
  const secondary = preferLocalOnConflict ? remoteList : localList;

  const seen = new Set<string>();
  const merged: T[] = [];
  let localOnlyCount = 0;
  let remoteOnlyCount = 0;
  let modifiedCount = 0;

  for (const item of primary) {
    seen.add(item.id);
    const localItem = localMap.get(item.id);
    const remoteItem = remoteMap.get(item.id);
    if (localItem && remoteItem) {
      if (!stableEqual(localItem, remoteItem)) {
        modifiedCount += 1;
      }
      merged.push(deepClone(preferLocalOnConflict ? localItem : remoteItem));
    } else if (localItem) {
      localOnlyCount += 1;
      merged.push(deepClone(localItem));
    } else if (remoteItem) {
      remoteOnlyCount += 1;
      merged.push(deepClone(remoteItem));
    }
  }

  for (const item of secondary) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (localMap.has(item.id) && !remoteMap.has(item.id)) {
      localOnlyCount += 1;
    } else if (remoteMap.has(item.id) && !localMap.has(item.id)) {
      remoteOnlyCount += 1;
    }
    merged.push(deepClone(item));
  }

  return { merged, localOnlyCount, remoteOnlyCount, modifiedCount };
}

function mergeExpenses(
  localExpenses: TripExpense[],
  remoteExpenses: TripExpense[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): { merged: TripExpense[]; localAdded: number; remoteAdded: number } {
  const preferLocal = hasLocalDirtyInfo ? (localDirty ? localIsNewer : false) : localIsNewer;
  const { merged, localOnlyCount, remoteOnlyCount } = mergeByIdUnion(
    localExpenses,
    remoteExpenses,
    preferLocal
  );

  merged.sort((a, b) => {
    const dateCmp = (a.date || '').localeCompare(b.date || '');
    if (dateCmp !== 0) return dateCmp;
    return compareIso(a.createdAt, b.createdAt);
  });

  return { merged, localAdded: localOnlyCount, remoteAdded: remoteOnlyCount };
}

function mergeJournals(
  localJournal: JournalEntry[],
  remoteJournal: JournalEntry[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): { merged: JournalEntry[]; localAdded: number; remoteAdded: number } {
  const preferLocal = hasLocalDirtyInfo ? (localDirty ? true : false) : localIsNewer;
  const { merged, localOnlyCount, remoteOnlyCount } = mergeByIdUnion(
    localJournal,
    remoteJournal,
    preferLocal
  );

  merged.sort((a, b) => compareIso(b.createdAt, a.createdAt));
  return { merged, localAdded: localOnlyCount, remoteAdded: remoteOnlyCount };
}

function mergeVaultDocuments(
  localDocs: VaultDocument[],
  remoteDocs: VaultDocument[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): { merged: VaultDocument[]; localAdded: number; remoteAdded: number; preservedBlobs: number } {
  const localMap = new Map<string, VaultDocument>(localDocs.map((d) => [d.id, d]));
  const remoteMap = new Map<string, VaultDocument>(remoteDocs.map((d) => [d.id, d]));
  const preferLocal = hasLocalDirtyInfo ? (localDirty ? localIsNewer : false) : localIsNewer;
  const primary = preferLocal ? localDocs : remoteDocs;
  const secondary = preferLocal ? remoteDocs : localDocs;

  const seen = new Set<string>();
  const merged: VaultDocument[] = [];
  let localAdded = 0;
  let remoteAdded = 0;
  let preservedBlobs = 0;

  const combineDoc = (localDoc: VaultDocument, remoteDoc: VaultDocument): VaultDocument => {
    const base = deepClone(preferLocal ? localDoc : remoteDoc);
    const other = preferLocal ? remoteDoc : localDoc;
    // Never lose a valid blobKey attachment due to the other device not uploading/having it
    if (!base.blobKey && other.blobKey) {
      base.blobKey = other.blobKey;
      if (!base.mimeType && other.mimeType) base.mimeType = other.mimeType;
      if (!base.createdAt && other.createdAt) base.createdAt = other.createdAt;
      preservedBlobs += 1;
    }
    return base;
  };

  for (const doc of primary) {
    seen.add(doc.id);
    const l = localMap.get(doc.id);
    const r = remoteMap.get(doc.id);
    if (l && r) {
      merged.push(combineDoc(l, r));
    } else if (l) {
      localAdded += 1;
      merged.push(deepClone(l));
    } else if (r) {
      remoteAdded += 1;
      merged.push(deepClone(r));
    }
  }

  for (const doc of secondary) {
    if (seen.has(doc.id)) continue;
    seen.add(doc.id);
    if (localMap.has(doc.id) && !remoteMap.has(doc.id)) {
      localAdded += 1;
    } else if (remoteMap.has(doc.id) && !localMap.has(doc.id)) {
      remoteAdded += 1;
    }
    merged.push(deepClone(doc));
  }

  return { merged, localAdded, remoteAdded, preservedBlobs };
}

function mergeChecklistSections(
  localSections: ChecklistSection[],
  remoteSections: ChecklistSection[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): { merged: ChecklistSection[]; localAddedItems: number; remoteAddedItems: number; checkDiffs: number } {
  const localSecMap = new Map<string, ChecklistSection>(localSections.map((s) => [s.id, s]));
  const remoteSecMap = new Map<string, ChecklistSection>(remoteSections.map((s) => [s.id, s]));
  const remoteOwnsSection = hasLocalDirtyInfo && !localDirty;
  const preferLocalOrder = !remoteOwnsSection && (localDirty || localIsNewer);
  const primary = preferLocalOrder ? localSections : remoteSections;
  const secondary = preferLocalOrder ? remoteSections : localSections;

  const seenSec = new Set<string>();
  const merged: ChecklistSection[] = [];
  let localAddedItems = 0;
  let remoteAddedItems = 0;
  let checkDiffs = 0;

  const mergeItems = (localItems: ChecklistItem[], remoteItems: ChecklistItem[]): ChecklistItem[] => {
    const lMap = new Map<string, ChecklistItem>(localItems.map((i) => [i.id, i]));
    const rMap = new Map<string, ChecklistItem>(remoteItems.map((i) => [i.id, i]));
    const first = preferLocalOrder ? localItems : remoteItems;
    const second = preferLocalOrder ? remoteItems : localItems;
    const seen = new Set<string>();
    const out: ChecklistItem[] = [];

    for (const item of first) {
      seen.add(item.id);
      const l = lMap.get(item.id);
      const r = rMap.get(item.id);
      if (l && r) {
        if (remoteOwnsSection) {
          // Local did not touch checklists -> remote owns all checklist changes
          if (l.checked !== r.checked) checkDiffs += 1;
          out.push(deepClone(r));
        } else {
          // Local touched checklists (or no dirty metadata available) -> never drop checks
          const base = deepClone(localIsNewer ? l : r);
          if (l.checked !== r.checked) {
            checkDiffs += 1;
            base.checked = Boolean(l.checked || r.checked);
          }
          out.push(base);
        }
      } else if (l) {
        localAddedItems += 1;
        out.push(deepClone(l));
      } else if (r) {
        remoteAddedItems += 1;
        out.push(deepClone(r));
      }
    }

    for (const item of second) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (lMap.has(item.id) && !rMap.has(item.id)) {
        localAddedItems += 1;
      } else if (rMap.has(item.id) && !lMap.has(item.id)) {
        remoteAddedItems += 1;
      }
      out.push(deepClone(item));
    }

    return out;
  };

  for (const sec of primary) {
    seenSec.add(sec.id);
    const lSec = localSecMap.get(sec.id);
    const rSec = remoteSecMap.get(sec.id);
    if (lSec && rSec) {
      const base = deepClone(remoteOwnsSection ? rSec : localIsNewer ? lSec : rSec);
      base.items = mergeItems(lSec.items, rSec.items);
      merged.push(base);
    } else if (lSec) {
      localAddedItems += lSec.items.length;
      merged.push(deepClone(lSec));
    } else if (rSec) {
      remoteAddedItems += rSec.items.length;
      merged.push(deepClone(rSec));
    }
  }

  for (const sec of secondary) {
    if (seenSec.has(sec.id)) continue;
    seenSec.add(sec.id);
    if (localSecMap.has(sec.id) && !remoteSecMap.has(sec.id)) {
      localAddedItems += sec.items.length;
    } else if (remoteSecMap.has(sec.id) && !localSecMap.has(sec.id)) {
      remoteAddedItems += sec.items.length;
    }
    merged.push(deepClone(sec));
  }

  return { merged, localAddedItems, remoteAddedItems, checkDiffs };
}

function mergeAlternatives(
  localAlts: ActivityAlternative[] | undefined,
  remoteAlts: ActivityAlternative[] | undefined,
  preferLocal: boolean
): ActivityAlternative[] | undefined {
  if (!localAlts?.length && !remoteAlts?.length) return undefined;
  return mergeByIdUnion(localAlts ?? [], remoteAlts ?? [], preferLocal).merged;
}

function mergeActivities(
  localActivities: Activity[],
  remoteActivities: Activity[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): { merged: Activity[]; localAdded: number; remoteAdded: number; modifiedCount: number } {
  const lMap = new Map<string, Activity>(localActivities.map((a) => [a.id, a]));
  const rMap = new Map<string, Activity>(remoteActivities.map((a) => [a.id, a]));
  const remoteOwnsSection = hasLocalDirtyInfo && !localDirty;
  const preferLocal = !remoteOwnsSection && localIsNewer;
  const first = preferLocal ? localActivities : remoteActivities;
  const second = preferLocal ? remoteActivities : localActivities;

  const seen = new Set<string>();
  const merged: Activity[] = [];
  let localAdded = 0;
  let remoteAdded = 0;
  let modifiedCount = 0;

  const combineActivity = (l: Activity, r: Activity): Activity => {
    if (!stableEqual(l, r)) modifiedCount += 1;

    // Local did not touch itinerary -> take remote activity verbatim
    if (remoteOwnsSection) {
      return deepClone(r);
    }

    const base = deepClone(localIsNewer ? l : r);
    const mergedAlts = mergeAlternatives(l.alternatives, r.alternatives, localIsNewer);
    if (mergedAlts) {
      base.alternatives = mergedAlts;
    }

    // Preserve completion check if either side checked it when local modified itinerary
    if (l.completed !== r.completed) {
      base.completed = localIsNewer ? Boolean(l.completed) : Boolean(l.completed || r.completed);
    }

    // Preserve slot-level activeAlternativeId when local explicitly switched plan
    if (l.activeAlternativeId !== r.activeAlternativeId) {
      if (localIsNewer) {
        base.activeAlternativeId = l.activeAlternativeId;
      } else if (l.activeAlternativeId && !r.activeAlternativeId) {
        base.activeAlternativeId = l.activeAlternativeId;
      }
    }

    return base;
  };

  for (const act of first) {
    seen.add(act.id);
    const l = lMap.get(act.id);
    const r = rMap.get(act.id);
    if (l && r) {
      merged.push(combineActivity(l, r));
    } else if (l) {
      localAdded += 1;
      merged.push(deepClone(l));
    } else if (r) {
      remoteAdded += 1;
      merged.push(deepClone(r));
    }
  }

  for (const act of second) {
    if (seen.has(act.id)) continue;
    seen.add(act.id);
    if (lMap.has(act.id) && !rMap.has(act.id)) {
      localAdded += 1;
    } else if (rMap.has(act.id) && !lMap.has(act.id)) {
      remoteAdded += 1;
    }
    merged.push(deepClone(act));
  }

  return { merged, localAdded, remoteAdded, modifiedCount };
}

function mergeDailyCarry(
  localItems: DailyCarryItem[],
  remoteItems: DailyCarryItem[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): DailyCarryItem[] {
  const lMap = new Map<string, DailyCarryItem>(localItems.map((i) => [i.id, i]));
  const rMap = new Map<string, DailyCarryItem>(remoteItems.map((i) => [i.id, i]));
  const remoteOwnsSection = hasLocalDirtyInfo && !localDirty;
  const first = !remoteOwnsSection && localIsNewer ? localItems : remoteItems;
  const second = !remoteOwnsSection && localIsNewer ? remoteItems : localItems;

  const seen = new Set<string>();
  const out: DailyCarryItem[] = [];

  for (const item of first) {
    seen.add(item.id);
    const l = lMap.get(item.id);
    const r = rMap.get(item.id);
    if (l && r) {
      if (remoteOwnsSection) {
        out.push(deepClone(r));
      } else {
        const base = deepClone(localIsNewer ? l : r);
        base.checked = Boolean(l.checked || r.checked);
        out.push(base);
      }
    } else if (l) {
      out.push(deepClone(l));
    } else if (r) {
      out.push(deepClone(r));
    }
  }

  for (const item of second) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(deepClone(item));
  }

  return out;
}

function mergeDays(
  localDays: TripDay[],
  remoteDays: TripDay[],
  localIsNewer: boolean,
  localDirty: boolean,
  hasLocalDirtyInfo: boolean
): { merged: TripDay[]; localAddedActs: number; remoteAddedActs: number; localAddedMeals: number; remoteAddedMeals: number } {
  const lMap = new Map<number, TripDay>(localDays.map((d) => [d.dayNumber, d]));
  const rMap = new Map<number, TripDay>(remoteDays.map((d) => [d.dayNumber, d]));
  const allDayNumbers = Array.from(new Set([...lMap.keys(), ...rMap.keys()])).sort((a, b) => a - b);
  const remoteOwnsSection = hasLocalDirtyInfo && !localDirty;

  let localAddedActs = 0;
  let remoteAddedActs = 0;
  let localAddedMeals = 0;
  let remoteAddedMeals = 0;

  const merged: TripDay[] = allDayNumbers.map((dayNumber) => {
    const lDay = lMap.get(dayNumber);
    const rDay = rMap.get(dayNumber);
    if (lDay && !rDay) {
      localAddedActs += lDay.activities.length;
      localAddedMeals += lDay.meals.length;
      return deepClone(lDay);
    }
    if (rDay && !lDay) {
      remoteAddedActs += rDay.activities.length;
      remoteAddedMeals += rDay.meals.length;
      return deepClone(rDay);
    }

    const local = lDay!;
    const remote = rDay!;
    const base = deepClone(remoteOwnsSection ? remote : localIsNewer ? local : remote);

    const acts = mergeActivities(
      local.activities,
      remote.activities,
      localIsNewer,
      localDirty,
      hasLocalDirtyInfo
    );
    localAddedActs += acts.localAdded;
    remoteAddedActs += acts.remoteAdded;
    base.activities = acts.merged;

    base.dailyCarry = mergeDailyCarry(
      local.dailyCarry,
      remote.dailyCarry,
      localIsNewer,
      localDirty,
      hasLocalDirtyInfo
    );

    const meals = mergeByIdUnion<TripMeal>(
      local.meals,
      remote.meals,
      remoteOwnsSection ? false : localIsNewer
    );
    localAddedMeals += meals.localOnlyCount;
    remoteAddedMeals += meals.remoteOnlyCount;
    base.meals = meals.merged;

    const localNote = local.dayNotes?.trim() ?? '';
    const remoteNote = remote.dayNotes?.trim() ?? '';
    if (!localNote && remoteNote) {
      base.dayNotes = remote.dayNotes;
    } else if (localNote && !remoteNote) {
      base.dayNotes = local.dayNotes;
    }

    return base;
  });

  return { merged, localAddedActs, remoteAddedActs, localAddedMeals, remoteAddedMeals };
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
  localDirtySections?: TripDirtySection[]
): SmartMergeOutcome {
  const dirtySet = new Set<TripDirtySection>(localDirtySections ?? []);
  const hasLocalDirtyInfo = dirtySet.size > 0;
  const diffSections = detectChangedSections(localTrip, remoteTrip);
  const localIsNewer = compareIso(localTrip.updatedAt, remoteTrip.updatedAt) >= 0;
  const newer = localIsNewer ? localTrip : remoteTrip;

  const mergedTrip: Trip = deepClone(newer);

  // If local did not mark budget/meta dirty, adopt remote's budget/meta cleanly
  if (hasLocalDirtyInfo && !dirtySet.has('budget') && !stableEqual(localTrip.currency, remoteTrip.currency)) {
    mergedTrip.currency = deepClone(remoteTrip.currency);
  }
  if (hasLocalDirtyInfo && !dirtySet.has('meta') && !stableEqual(extractMetaSlice(localTrip), extractMetaSlice(remoteTrip))) {
    mergedTrip.title = remoteTrip.title;
    mergedTrip.subtitle = remoteTrip.subtitle;
    mergedTrip.destination = remoteTrip.destination;
    mergedTrip.accentColor = remoteTrip.accentColor;
    mergedTrip.startDate = remoteTrip.startDate;
    mergedTrip.endDate = remoteTrip.endDate;
    mergedTrip.timezone = remoteTrip.timezone;
    mergedTrip.homeTimezone = remoteTrip.homeTimezone;
    mergedTrip.status = remoteTrip.status;
    mergedTrip.overview = remoteTrip.overview ? deepClone(remoteTrip.overview) : undefined;
    mergedTrip.guide = deepClone(remoteTrip.guide);
  }

  // 1. Expenses
  const expensesRes = mergeExpenses(
    localTrip.expenses,
    remoteTrip.expenses,
    localIsNewer,
    dirtySet.has('expenses'),
    hasLocalDirtyInfo
  );
  mergedTrip.expenses = expensesRes.merged;

  // 2. Journal
  const journalRes = mergeJournals(
    localTrip.journal,
    remoteTrip.journal,
    localIsNewer,
    dirtySet.has('journal'),
    hasLocalDirtyInfo
  );
  mergedTrip.journal = journalRes.merged;

  // 3. Vault
  const vaultDirty = dirtySet.has('vault');
  const preferLocalVault = hasLocalDirtyInfo ? (vaultDirty ? localIsNewer : false) : localIsNewer;
  const flightsRes = mergeByIdUnion(localTrip.vault.flights, remoteTrip.vault.flights, preferLocalVault);
  const hotelsRes = mergeByIdUnion(localTrip.vault.hotels, remoteTrip.vault.hotels, preferLocalVault);
  const bookingsRes = mergeByIdUnion(localTrip.vault.bookings, remoteTrip.vault.bookings, preferLocalVault);
  const docsRes = mergeVaultDocuments(
    localTrip.vault.documents,
    remoteTrip.vault.documents,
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
    localIsNewer,
    checklistsDirty,
    hasLocalDirtyInfo
  );
  const packingRes = mergeChecklistSections(
    localTrip.checklists.packing,
    remoteTrip.checklists.packing,
    localIsNewer,
    checklistsDirty,
    hasLocalDirtyInfo
  );
  mergedTrip.checklists = {
    preTrip: preTripRes.merged,
    packing: packingRes.merged,
  };

  // 5. Days (activities, dailyCarry, meals, dayNotes)
  const daysRes = mergeDays(
    localTrip.days,
    remoteTrip.days,
    localIsNewer,
    dirtySet.has('itinerary'),
    hasLocalDirtyInfo
  );
  mergedTrip.days = daysRes.merged;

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

  if (dirtySet.size > 0) {
    const names = Array.from(dirtySet).map((s) => SECTION_LABELS[s]);
    localSummary.push(`本机修改了 ${names.join('、')}`);
  }
  if (expensesRes.localAdded > 0) localSummary.push(`本机新增 ${expensesRes.localAdded} 笔支出`);
  if (journalRes.localAdded > 0) localSummary.push(`本机新增 ${journalRes.localAdded} 条随手记`);
  if (daysRes.localAddedActs > 0) localSummary.push(`本机新增 ${daysRes.localAddedActs} 个行程活动`);
  if (daysRes.localAddedMeals > 0) localSummary.push(`本机新增 ${daysRes.localAddedMeals} 条餐饮安排`);
  if (preTripRes.localAddedItems + packingRes.localAddedItems > 0) {
    localSummary.push(`本机新增 ${preTripRes.localAddedItems + packingRes.localAddedItems} 项清单`);
  }
  if (docsRes.localAdded > 0) localSummary.push(`本机新增 ${docsRes.localAdded} 份票夹凭证`);
  if (localSummary.length === 0) {
    localSummary.push(
      diffSections.length > 0
        ? `本机与远端在 ${diffSections.map((s) => SECTION_LABELS[s]).join('、')} 存在差异`
        : '本机版本存在较新时间戳'
    );
  }

  const remoteOnlySections = diffSections.filter((s) => !dirtySet.has(s));
  if (remoteOnlySections.length > 0) {
    remoteSummary.push(`远端更新了 ${remoteOnlySections.map((s) => SECTION_LABELS[s]).join('、')}`);
  }
  if (expensesRes.remoteAdded > 0) remoteSummary.push(`远端新增 ${expensesRes.remoteAdded} 笔支出`);
  if (journalRes.remoteAdded > 0) remoteSummary.push(`远端新增 ${journalRes.remoteAdded} 条随手记`);
  if (daysRes.remoteAddedActs > 0) remoteSummary.push(`远端新增 ${daysRes.remoteAddedActs} 个行程活动`);
  if (daysRes.remoteAddedMeals > 0) remoteSummary.push(`远端新增 ${daysRes.remoteAddedMeals} 条餐饮安排`);
  if (preTripRes.remoteAddedItems + packingRes.remoteAddedItems > 0) {
    remoteSummary.push(`远端新增 ${preTripRes.remoteAddedItems + packingRes.remoteAddedItems} 项清单`);
  }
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
  const totalAddedChecklist =
    preTripRes.localAddedItems +
    preTripRes.remoteAddedItems +
    packingRes.localAddedItems +
    packingRes.remoteAddedItems;

  const preservedParts: string[] = [];
  if (totalAddedExpenses > 0) preservedParts.push(`双方新增的 ${totalAddedExpenses} 笔支出`);
  if (totalAddedJournals > 0) preservedParts.push(`${totalAddedJournals} 条随手记`);
  if (totalAddedActs > 0) preservedParts.push(`${totalAddedActs} 个行程活动`);
  if (totalAddedChecklist > 0) preservedParts.push(`${totalAddedChecklist} 项清单`);

  if (preservedParts.length > 0) {
    mergePreviewSummary.push(`无损保留${preservedParts.join('、')}`);
  }
  if (preTripRes.checkDiffs + packingRes.checkDiffs > 0 || diffSections.includes('checklists')) {
    mergePreviewSummary.push('合并双方清单勾选状态，避免勾选丢失');
  }
  if (diffSections.includes('itinerary')) {
    mergePreviewSummary.push('合并每日行程活动、备选方案与随身物品状态');
  }
  if (docsRes.preservedBlobs > 0 || docsRes.localAdded + docsRes.remoteAdded > 0) {
    mergePreviewSummary.push('保留全部票夹凭证及离线二维码图片关联');
  }
  if (mergePreviewSummary.length === 0) {
    mergePreviewSummary.push('以较新版本为基底并保留双方各板块新增条目');
  }

  return {
    mergedTrip,
    localSummary,
    remoteSummary,
    mergePreviewSummary,
  };
}
