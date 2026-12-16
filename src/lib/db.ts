import type {
  Activity,
  ActivityAlternative,
  ActivityCategory,
  ChecklistSection,
  Trip,
  TripCoordinates,
  TripDay,
  VaultBooking,
  VaultDocument,
  VaultFlight,
  VaultHotel,
  WishlistItem,
} from '../types/trip';

const DB_NAME = 'travel-plan-db';
const DB_VERSION = 2;
const STORE_TRIPS = 'trips';
const STORE_BLOBS = 'blobs';
const STORE_SYNC_BASES = 'syncBases';

// Shared per-trip write serializer so UI mutations and workspace sync never interleave writes.
const tripWriteQueues = new Map<string, Promise<void>>();

export function enqueueTripWrite<T>(tripId: string, task: () => Promise<T>): Promise<T> {
  const prev = tripWriteQueues.get(tripId) ?? Promise.resolve();
  const resultPromise = prev.then(task);
  const tail = resultPromise.then(
    () => undefined,
    () => undefined
  );
  const wrappedTail = tail.finally(() => {
    if (tripWriteQueues.get(tripId) === wrappedTail) {
      tripWriteQueues.delete(tripId);
    }
  });
  tripWriteQueues.set(tripId, wrappedTail);
  return resultPromise;
}

export async function waitForPendingTripWrites(tripId?: string): Promise<void> {
  if (tripId) {
    const pending = tripWriteQueues.get(tripId);
    if (pending) await pending;
    return;
  }
  while (tripWriteQueues.size > 0) {
    const snapshot = Array.from(tripWriteQueues.values());
    await Promise.all(snapshot);
  }
}

export interface StoredBlobRecord {
  key: string;
  blob: Blob;
  mimeType: string;
  name?: string;
  createdAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_TRIPS)) {
        db.createObjectStore(STORE_TRIPS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_SYNC_BASES)) {
        db.createObjectStore(STORE_SYNC_BASES, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('IndexedDB open failed'));
    };
  });
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function getAllTrips(): Promise<Trip[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_TRIPS, 'readonly');
  const store = tx.objectStore(STORE_TRIPS);
  const rawTrips = await reqToPromise<unknown[]>(store.getAll());
  const trips = rawTrips
    .filter(isPlainObject)
    .map((raw) => normalizeTripObject(raw));
  return trips.sort((a, b) => {
    const order: Record<Trip['status'], number> = { active: 0, upcoming: 1, archived: 2 };
    const oa = order[a.status] ?? 1;
    const ob = order[b.status] ?? 1;
    if (oa !== ob) return oa - ob;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

export async function getTripById(id: string): Promise<Trip | undefined> {
  const db = await openDB();
  const tx = db.transaction(STORE_TRIPS, 'readonly');
  const raw = await reqToPromise<unknown>(tx.objectStore(STORE_TRIPS).get(id));
  if (!isPlainObject(raw)) return undefined;
  return normalizeTripObject(raw);
}

export async function saveTrip(
  trip: Trip,
  options?: { preserveUpdatedAt?: boolean }
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_TRIPS, 'readwrite');
  const next: Trip = options?.preserveUpdatedAt
    ? { ...trip, updatedAt: trip.updatedAt || new Date().toISOString() }
    : { ...trip, updatedAt: new Date().toISOString() };
  tx.objectStore(STORE_TRIPS).put(next);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save trip'));
  });
}

export async function deleteTrip(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_TRIPS, 'readwrite');
  tx.objectStore(STORE_TRIPS).delete(id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete trip'));
  });
}

export async function saveBlob(record: StoredBlobRecord): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  tx.objectStore(STORE_BLOBS).put(record);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save blob'));
  });
}

export async function getBlob(key: string): Promise<StoredBlobRecord | undefined> {
  const db = await openDB();
  const tx = db.transaction(STORE_BLOBS, 'readonly');
  return reqToPromise<StoredBlobRecord | undefined>(tx.objectStore(STORE_BLOBS).get(key));
}

export async function getAllBlobs(): Promise<StoredBlobRecord[]> {
  const db = await openDB();
  const tx = db.transaction(STORE_BLOBS, 'readonly');
  return reqToPromise<StoredBlobRecord[]>(tx.objectStore(STORE_BLOBS).getAll());
}

export async function deleteBlob(key: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  tx.objectStore(STORE_BLOBS).delete(key);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete blob'));
  });
}

export async function getSyncBase(tripId: string): Promise<Trip | null> {
  if (!tripId) return null;
  const db = await openDB();
  const tx = db.transaction(STORE_SYNC_BASES, 'readonly');
  const raw = await reqToPromise<unknown>(tx.objectStore(STORE_SYNC_BASES).get(tripId));
  if (!isPlainObject(raw)) return null;
  return normalizeTripObject(raw);
}

export async function saveSyncBase(trip: Trip): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_SYNC_BASES, 'readwrite');
  const normalized = normalizeTripObject(trip);
  tx.objectStore(STORE_SYNC_BASES).put({
    ...normalized,
    updatedAt: trip.updatedAt || normalized.updatedAt,
  });
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save sync base'));
  });
}

export async function deleteSyncBase(tripId: string): Promise<void> {
  if (!tripId) return;
  const db = await openDB();
  const tx = db.transaction(STORE_SYNC_BASES, 'readwrite');
  tx.objectStore(STORE_SYNC_BASES).delete(tripId);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete sync base'));
  });
}

export async function clearAllTripsAndBlobs(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction([STORE_TRIPS, STORE_BLOBS, STORE_SYNC_BASES], 'readwrite');
  tx.objectStore(STORE_TRIPS).clear();
  tx.objectStore(STORE_BLOBS).clear();
  tx.objectStore(STORE_SYNC_BASES).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear trips and blobs'));
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function toLinkArray(value: unknown): Array<{ label: string; url: string }> {
  if (!Array.isArray(value)) return [];
  return value.filter(isPlainObject).map((link) => ({
    label: asString(link.label),
    url: asString(link.url),
  }));
}

function normalizeAlternative(raw: Record<string, unknown>, idx: number): ActivityAlternative {
  return {
    ...(raw as unknown as ActivityAlternative),
    id: asString(raw.id, `alt-${idx + 1}`),
    label: asString(raw.label, `备选 ${idx + 1}`),
    title: asString(raw.title),
    summary: asString(raw.summary),
    details: toStringArray(raw.details),
    links: toLinkArray(raw.links),
  };
}

function normalizeActivity(raw: Record<string, unknown>, idx: number): Activity {
  return {
    ...(raw as unknown as Activity),
    id: asString(raw.id, `act-${idx + 1}`),
    time: asString(raw.time),
    title: asString(raw.title),
    category: (asString(raw.category) || 'activity') as Activity['category'],
    summary: asString(raw.summary),
    details: toStringArray(raw.details),
    links: toLinkArray(raw.links),
    alternatives: Array.isArray(raw.alternatives)
      ? raw.alternatives.filter(isPlainObject).map(normalizeAlternative)
      : [],
  };
}

function normalizeDay(raw: Record<string, unknown>, idx: number): TripDay {
  const pace: TripDay['pace'] =
    raw.pace === 'early' || raw.pace === 'relaxed' || raw.pace === 'transit'
      ? raw.pace
      : 'relaxed';

  return {
    ...(raw as unknown as TripDay),
    dayNumber:
      typeof raw.dayNumber === 'number' && Number.isFinite(raw.dayNumber)
        ? raw.dayNumber
        : idx + 1,
    date: asString(raw.date),
    weekday: asString(raw.weekday),
    title: asString(raw.title, `Day ${idx + 1}`),
    pace,
    alerts: Array.isArray(raw.alerts)
      ? raw.alerts.filter(isPlainObject).map((al, aIdx) => ({
          ...(al as unknown as NonNullable<TripDay['alerts']>[number]),
          id: asString(al.id, `alert-${idx + 1}-${aIdx + 1}`),
          level:
            al.level === 'info' || al.level === 'warning' || al.level === 'critical'
              ? al.level
              : 'info',
          title: asString(al.title),
          body: asString(al.body),
        }))
      : [],
    activities: Array.isArray(raw.activities)
      ? raw.activities.filter(isPlainObject).map(normalizeActivity)
      : [],
    dailyCarry: Array.isArray(raw.dailyCarry)
      ? raw.dailyCarry.filter(isPlainObject).map((c, cIdx) => ({
          ...(c as unknown as TripDay['dailyCarry'][number]),
          id: asString(c.id, `carry-${idx + 1}-${cIdx + 1}`),
          group:
            c.group === 'verify' ||
            c.group === 'wear' ||
            c.group === 'bag' ||
            c.group === 'optional'
              ? c.group
              : 'bag',
          text: asString(c.text),
          checked: Boolean(c.checked),
        }))
      : [],
    meals: Array.isArray(raw.meals)
      ? raw.meals.filter(isPlainObject).map((m, mIdx) => ({
          ...(m as unknown as TripDay['meals'][number]),
          id: asString(m.id, `meal-${idx + 1}-${mIdx + 1}`),
          type:
            m.type === 'breakfast' ||
            m.type === 'lunch' ||
            m.type === 'dinner' ||
            m.type === 'snack'
              ? m.type
              : 'lunch',
          title: asString(m.title),
          status:
            m.status === 'confirmed' ||
            m.status === 'pending' ||
            m.status === 'recommended' ||
            m.status === 'alternative'
              ? m.status
              : 'recommended',
          options: Array.isArray(m.options)
            ? m.options.filter(isPlainObject).map((o) => ({
                ...(o as unknown as NonNullable<TripDay['meals'][number]['options']>[number]),
                name: asString(o.name),
                description: asString(o.description),
              }))
            : [],
        }))
      : [],
  };
}

function normalizeChecklistSections(raw: unknown): ChecklistSection[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isPlainObject).map((sec, sIdx) => ({
    ...(sec as unknown as ChecklistSection),
    id: asString(sec.id, `sec-${sIdx + 1}`),
    title: asString(sec.title),
    items: Array.isArray(sec.items)
      ? sec.items.filter(isPlainObject).map((it, iIdx) => ({
          ...(it as unknown as ChecklistSection['items'][number]),
          id: asString(it.id, `item-${sIdx + 1}-${iIdx + 1}`),
          text: asString(it.text),
          checked: Boolean(it.checked),
        }))
      : [],
  }));
}

const VALID_ACTIVITY_CATEGORIES: ReadonlySet<string> = new Set<ActivityCategory>([
  'transport',
  'sightseeing',
  'activity',
  'hotel',
  'meal',
  'shopping',
  'free',
  'tip',
]);

function normalizeCoordinates(raw: unknown): TripCoordinates | undefined {
  if (!isPlainObject(raw)) return undefined;
  const lat = raw.lat;
  const lon = raw.lon;
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return undefined;
  }
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : undefined;
  return label ? { lat, lon, label } : { lat, lon };
}

function normalizeWishlist(raw: unknown): WishlistItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isPlainObject).map((w, idx) => {
    const rawCategory = asString(w.category);
    const category: ActivityCategory = VALID_ACTIVITY_CATEGORIES.has(rawCategory)
      ? (rawCategory as ActivityCategory)
      : 'sightseeing';
    return {
      ...(w as unknown as WishlistItem),
      id: asString(w.id, `wish-${idx + 1}`),
      title: asString(w.title),
      category,
      links: toLinkArray(w.links),
    };
  });
}

function normalizeCurrency(raw: unknown): Trip['currency'] {
  const cur = isPlainObject(raw) ? raw : {};
  const baseCurrency = asString(cur.baseCurrency, 'USD').trim() || 'USD';
  const localCurrency = asString(cur.localCurrency, baseCurrency).trim() || baseCurrency;
  const ratesFromBase: Record<string, number> = {};
  if (isPlainObject(cur.ratesFromBase)) {
    for (const [k, v] of Object.entries(cur.ratesFromBase)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        ratesFromBase[k] = v;
      }
    }
  }
  if (!ratesFromBase[baseCurrency]) {
    ratesFromBase[baseCurrency] = 1;
  }
  return {
    ...(cur as unknown as Trip['currency']),
    baseCurrency,
    localCurrency,
    ratesFromBase,
  };
}

/**
 * Deeply normalizes a trip object so every nested array and sub-structure expected
 * by the UI is guaranteed to have a safe shape (preventing .map/.filter/.length crashes).
 */
export function normalizeTripObject(input: Record<string, unknown> | Trip): Trip {
  const obj = input as Record<string, unknown>;
  const now = new Date().toISOString();

  const rawOverview = isPlainObject(obj.overview) ? obj.overview : null;
  const rawChecklists = isPlainObject(obj.checklists) ? obj.checklists : {};
  const rawVault = isPlainObject(obj.vault) ? obj.vault : {};
  const rawGuide = isPlainObject(obj.guide) ? obj.guide : {};
  const rawEmergency = isPlainObject(rawGuide.emergency) ? rawGuide.emergency : {};

  const days = Array.isArray(obj.days)
    ? obj.days.filter(isPlainObject).map(normalizeDay)
    : [];

  const flights: VaultFlight[] = Array.isArray(rawVault.flights)
    ? rawVault.flights.filter(isPlainObject).map((f, idx) => ({
        ...(f as unknown as VaultFlight),
        id: asString(f.id, `flt-${idx + 1}`),
        direction:
          f.direction === 'outbound' || f.direction === 'inbound' || f.direction === 'connecting'
            ? f.direction
            : 'outbound',
        date: asString(f.date),
        flightNumber: asString(f.flightNumber),
        confirmationCode: asString(f.confirmationCode),
        fromAirport: asString(f.fromAirport),
        toAirport: asString(f.toAirport),
        departTime: asString(f.departTime),
        arriveTime: asString(f.arriveTime),
        notes: toStringArray(f.notes),
      }))
    : [];

  const hotels: VaultHotel[] = Array.isArray(rawVault.hotels)
    ? rawVault.hotels.filter(isPlainObject).map((h, idx) => ({
        ...(h as unknown as VaultHotel),
        id: asString(h.id, `hotel-${idx + 1}`),
        name: asString(h.name),
        checkIn: asString(h.checkIn),
        checkOut: asString(h.checkOut),
        nights: typeof h.nights === 'number' && Number.isFinite(h.nights) ? h.nights : 1,
        address: asString(h.address),
        status: h.status === 'confirmed' || h.status === 'pending' ? h.status : 'confirmed',
        perks: toStringArray(h.perks),
        warnings: toStringArray(h.warnings),
        copyTemplates: Array.isArray(h.copyTemplates)
          ? h.copyTemplates.filter(isPlainObject).map((tpl) => ({
              label: asString(tpl.label),
              text: asString(tpl.text),
            }))
          : [],
      }))
    : [];

  const bookings: VaultBooking[] = Array.isArray(rawVault.bookings)
    ? rawVault.bookings.filter(isPlainObject).map((b, idx) => ({
        ...(b as unknown as VaultBooking),
        id: asString(b.id, `booking-${idx + 1}`),
        type:
          b.type === 'transfer' ||
          b.type === 'tour' ||
          b.type === 'ticket' ||
          b.type === 'car' ||
          b.type === 'other'
            ? b.type
            : 'other',
        title: asString(b.title),
        date: asString(b.date),
        status:
          b.status === 'confirmed' ||
          b.status === 'pending' ||
          b.status === 'planned' ||
          b.status === 'optional' ||
          b.status === 'info'
            ? b.status
            : 'confirmed',
        instructions: toStringArray(b.instructions),
        requiredItems: toStringArray(b.requiredItems),
        contacts: Array.isArray(b.contacts)
          ? b.contacts.filter(isPlainObject).map((c) => ({
              ...(c as unknown as NonNullable<VaultBooking['contacts']>[number]),
              label: asString(c.label),
            }))
          : [],
      }))
    : [];

  const documents: VaultDocument[] = Array.isArray(rawVault.documents)
    ? rawVault.documents.filter(isPlainObject).map((d, idx) => ({
        ...(d as unknown as VaultDocument),
        id: asString(d.id, `doc-${idx + 1}`),
        title: asString(d.title),
        category:
          d.category === 'qr' ||
          d.category === 'boarding' ||
          d.category === 'voucher' ||
          d.category === 'insurance' ||
          d.category === 'other'
            ? d.category
            : 'other',
      }))
    : [];

  const tips = Array.isArray(rawGuide.tips)
    ? rawGuide.tips.filter(isPlainObject).map((t, idx) => ({
        ...(t as unknown as Trip['guide']['tips'][number]),
        id: asString(t.id, `tip-${idx + 1}`),
        title: asString(t.title),
        points: toStringArray(t.points),
      }))
    : [];

  const phraseCards = Array.isArray(rawGuide.phraseCards)
    ? rawGuide.phraseCards.filter(isPlainObject).map((p, idx) => ({
        ...(p as unknown as Trip['guide']['phraseCards'][number]),
        id: asString(p.id, `phrase-${idx + 1}`),
        label: asString(p.label),
        localText: asString(p.localText),
        translation: asString(p.translation),
      }))
    : [];

  const emergencyContacts = Array.isArray(rawEmergency.contacts)
    ? rawEmergency.contacts.filter(isPlainObject).map((c) => ({
        ...(c as unknown as Trip['guide']['emergency']['contacts'][number]),
        label: asString(c.label),
        number: asString(c.number),
      }))
    : [];

  const insurance = isPlainObject(rawEmergency.insurance)
    ? {
        ...(rawEmergency.insurance as unknown as NonNullable<Trip['guide']['emergency']['insurance']>),
        provider: asString(rawEmergency.insurance.provider),
      }
    : undefined;

  const expenses: Trip['expenses'] = Array.isArray(obj.expenses)
    ? obj.expenses.filter(isPlainObject).map((e, idx) => ({
        ...(e as unknown as Trip['expenses'][number]),
        id: asString(e.id, `exp-${idx + 1}`),
        date: asString(e.date),
        title: asString(e.title),
        category: (asString(e.category) || 'other') as Trip['expenses'][number]['category'],
        amount: typeof e.amount === 'number' && Number.isFinite(e.amount) ? e.amount : 0,
        currency: asString(e.currency, 'USD'),
        amountInBase:
          typeof e.amountInBase === 'number' && Number.isFinite(e.amountInBase)
            ? e.amountInBase
            : 0,
        status:
          e.status === 'prepaid' || e.status === 'spent' || e.status === 'planned'
            ? e.status
            : 'spent',
      }))
    : [];

  const journal: Trip['journal'] = Array.isArray(obj.journal)
    ? obj.journal.filter(isPlainObject).map((j, idx) => ({
        ...(j as unknown as Trip['journal'][number]),
        id: asString(j.id, `jrn-${idx + 1}`),
        date: asString(j.date),
        content: asString(j.content),
        createdAt: asString(j.createdAt, now),
        tags: toStringArray(j.tags),
      }))
    : [];

  return {
    ...(obj as unknown as Trip),
    schemaVersion: '1.0.0',
    coordinates: normalizeCoordinates(obj.coordinates),
    status:
      obj.status === 'active' || obj.status === 'archived' || obj.status === 'upcoming'
        ? obj.status
        : 'upcoming',
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
    overview: rawOverview
      ? {
          ...(rawOverview as unknown as NonNullable<Trip['overview']>),
          highlights: toStringArray(rawOverview.highlights),
        }
      : undefined,
    currency: normalizeCurrency(obj.currency),
    days,
    wishlist: normalizeWishlist(obj.wishlist),
    checklists: {
      preTrip: normalizeChecklistSections(rawChecklists.preTrip),
      packing: normalizeChecklistSections(rawChecklists.packing),
    },
    vault: {
      flights,
      hotels,
      bookings,
      documents,
    },
    guide: {
      tips,
      phraseCards,
      emergency: {
        insurance,
        contacts: emergencyContacts,
      },
    },
    expenses,
    journal,
  };
}

export function validateTripObject(input: unknown): { valid: true; trip: Trip } | { valid: false; error: string } {
  if (!isPlainObject(input)) {
    return { valid: false, error: 'JSON 根节点必须是行程对象' };
  }
  const obj = input;
  const requiredStrings = ['id', 'title', 'destination', 'startDate', 'endDate', 'timezone'];
  for (const field of requiredStrings) {
    if (typeof obj[field] !== 'string' || !(obj[field] as string).trim()) {
      return { valid: false, error: `缺少必填字段或格式错误：${field}` };
    }
  }
  if (obj.schemaVersion !== '1.0.0') {
    return { valid: false, error: `不支持的 schemaVersion：${String(obj.schemaVersion ?? '空')}（需要 1.0.0）` };
  }
  if (!Array.isArray(obj.days) || obj.days.length === 0) {
    return { valid: false, error: 'days 必须包含至少一天行程' };
  }
  if (!isPlainObject(obj.currency)) {
    return { valid: false, error: '缺少 currency 汇率配置' };
  }

  const normalized = normalizeTripObject(obj);
  if (normalized.days.length === 0) {
    return { valid: false, error: 'days 必须包含至少一天有效行程' };
  }

  return { valid: true, trip: normalized };
}
