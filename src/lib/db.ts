import type {
  Activity,
  ActivityAlternative,
  ActivityCategory,
  BookingStatus,
  ChecklistSection,
  ExpenseCategory,
  PaymentMethod,
  TransportMode,
  Trip,
  TripCoordinates,
  TripDay,
  VaultBooking,
  VaultDocument,
  VaultFlight,
  VaultHotel,
  WishlistItem,
} from '../types/trip';
import { nextMonotonicTimestamp } from './ios';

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
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open blocked by another tab'));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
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

function waitForTx(tx: IDBTransaction, fallbackMessage: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(fallbackMessage));
    tx.onabort = () => reject(tx.error ?? new Error(`${fallbackMessage} (aborted)`));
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
    ? { ...trip, updatedAt: trip.updatedAt || nextMonotonicTimestamp() }
    : { ...trip, updatedAt: nextMonotonicTimestamp(trip.updatedAt) };
  tx.objectStore(STORE_TRIPS).put(next);
  await waitForTx(tx, 'Failed to save trip');
}

export async function deleteTrip(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_TRIPS, 'readwrite');
  tx.objectStore(STORE_TRIPS).delete(id);
  await waitForTx(tx, 'Failed to delete trip');
}

export async function saveBlob(record: StoredBlobRecord): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  tx.objectStore(STORE_BLOBS).put(record);
  await waitForTx(tx, 'Failed to save blob');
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
  await waitForTx(tx, 'Failed to delete blob');
}

/**
 * Deletes a voucher blob ONLY after pending trip writes finish and no trip in
 * IndexedDB still references that blobKey (safe for duplicated trip copies).
 */
export async function deleteBlobIfUnreferenced(key: string): Promise<boolean> {
  if (!key) return false;
  await waitForPendingTripWrites();
  const allTrips = await getAllTrips();
  for (const trip of allTrips) {
    for (const doc of trip.vault?.documents ?? []) {
      if (doc.blobKey === key) {
        return false;
      }
    }
  }
  await deleteBlob(key);
  return true;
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
  await waitForTx(tx, 'Failed to save sync base');
}

export async function deleteSyncBase(tripId: string): Promise<void> {
  if (!tripId) return;
  const db = await openDB();
  const tx = db.transaction(STORE_SYNC_BASES, 'readwrite');
  tx.objectStore(STORE_SYNC_BASES).delete(tripId);
  await waitForTx(tx, 'Failed to delete sync base');
}

export async function clearAllTripsAndBlobs(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction([STORE_TRIPS, STORE_BLOBS, STORE_SYNC_BASES], 'readwrite');
  tx.objectStore(STORE_TRIPS).clear();
  tx.objectStore(STORE_BLOBS).clear();
  tx.objectStore(STORE_SYNC_BASES).clear();
  await waitForTx(tx, 'Failed to clear trips and blobs');
}

export async function replaceAllTripsAndBlobs(
  trips: Trip[],
  blobs: StoredBlobRecord[]
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction([STORE_TRIPS, STORE_BLOBS, STORE_SYNC_BASES], 'readwrite');
  const tripStore = tx.objectStore(STORE_TRIPS);
  const blobStore = tx.objectStore(STORE_BLOBS);
  const syncBaseStore = tx.objectStore(STORE_SYNC_BASES);

  tripStore.clear();
  blobStore.clear();
  syncBaseStore.clear();

  for (const trip of trips) {
    tripStore.put(trip);
  }
  for (const blob of blobs) {
    blobStore.put(blob);
  }
  await waitForTx(tx, 'Failed to atomically replace trips and blobs');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asOptionalEnum<T extends string>(value: unknown, valid: ReadonlySet<string>): T | undefined {
  return typeof value === 'string' && valid.has(value) ? (value as T) : undefined;
}

function omitUndefined<T extends object>(obj: T): T {
  const out = {} as T;
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      (out as Record<string, unknown>)[k] = v;
    }
  }
  return out;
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

const VALID_TRANSPORT_MODES: ReadonlySet<string> = new Set<TransportMode>([
  'flight',
  'car',
  'bus',
  'subway',
  'train',
  'ferry',
  'walk',
]);

const VALID_BOOKING_STATUSES: ReadonlySet<string> = new Set<BookingStatus>([
  'confirmed',
  'pending',
  'planned',
  'optional',
  'info',
]);

const VALID_EXPENSE_CATEGORIES: ReadonlySet<string> = new Set<ExpenseCategory>([
  'flight',
  'hotel',
  'transport',
  'food',
  'activity',
  'shopping',
  'tips',
  'gear',
  'other',
]);

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set<PaymentMethod>([
  'card',
  'cash',
  'prepaid',
  'points',
]);

const VALID_PRIORITIES: ReadonlySet<string> = new Set(['critical', 'normal']);

function normalizeAlternative(raw: Record<string, unknown>, idx: number): ActivityAlternative {
  return omitUndefined<ActivityAlternative>({
    id: asString(raw.id, `alt-${idx + 1}`),
    label: asString(raw.label, `备选 ${idx + 1}`),
    title: asString(raw.title),
    location: asOptionalString(raw.location),
    mapQuery: asOptionalString(raw.mapQuery),
    category: asOptionalEnum<ActivityCategory>(raw.category, VALID_ACTIVITY_CATEGORIES),
    transportMode: asOptionalEnum<TransportMode>(raw.transportMode, VALID_TRANSPORT_MODES),
    bookingStatus: asOptionalEnum<BookingStatus>(raw.bookingStatus, VALID_BOOKING_STATUSES),
    confirmationCode: asOptionalString(raw.confirmationCode),
    costNote: asOptionalString(raw.costNote),
    summary: asString(raw.summary),
    details: toStringArray(raw.details),
    links: toLinkArray(raw.links),
  });
}

function normalizeActivity(raw: Record<string, unknown>, idx: number): Activity {
  return omitUndefined<Activity>({
    id: asString(raw.id, `act-${idx + 1}`),
    time: asString(raw.time),
    endTime: asOptionalString(raw.endTime),
    title: asString(raw.title),
    location: asOptionalString(raw.location),
    mapQuery: asOptionalString(raw.mapQuery),
    category: asOptionalEnum<ActivityCategory>(raw.category, VALID_ACTIVITY_CATEGORIES) ?? 'activity',
    transportMode: asOptionalEnum<TransportMode>(raw.transportMode, VALID_TRANSPORT_MODES),
    bookingStatus: asOptionalEnum<BookingStatus>(raw.bookingStatus, VALID_BOOKING_STATUSES),
    confirmationCode: asOptionalString(raw.confirmationCode),
    costNote: asOptionalString(raw.costNote),
    summary: asString(raw.summary),
    details: toStringArray(raw.details),
    links: toLinkArray(raw.links),
    completed: asOptionalBoolean(raw.completed),
    planLabel: asOptionalString(raw.planLabel),
    alternatives: Array.isArray(raw.alternatives)
      ? raw.alternatives.filter(isPlainObject).map(normalizeAlternative)
      : [],
    activeAlternativeId: asOptionalString(raw.activeAlternativeId),
  });
}

function normalizeDay(raw: Record<string, unknown>, idx: number): TripDay {
  const pace: TripDay['pace'] =
    raw.pace === 'early' || raw.pace === 'relaxed' || raw.pace === 'transit'
      ? raw.pace
      : 'relaxed';

  return omitUndefined<TripDay>({
    dayNumber:
      typeof raw.dayNumber === 'number' && Number.isFinite(raw.dayNumber)
        ? raw.dayNumber
        : idx + 1,
    date: asString(raw.date),
    weekday: asString(raw.weekday),
    title: asString(raw.title, `Day ${idx + 1}`),
    subtitle: asOptionalString(raw.subtitle),
    pace,
    departTimeLabel: asOptionalString(raw.departTimeLabel),
    alerts: Array.isArray(raw.alerts)
      ? raw.alerts.filter(isPlainObject).map((al, aIdx) => ({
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
      ? raw.dailyCarry.filter(isPlainObject).map((c, cIdx) =>
          omitUndefined<TripDay['dailyCarry'][number]>({
            id: asString(c.id, `carry-${idx + 1}-${cIdx + 1}`),
            group:
              c.group === 'verify' ||
              c.group === 'wear' ||
              c.group === 'bag' ||
              c.group === 'optional'
                ? c.group
                : 'bag',
            text: asString(c.text),
            note: asOptionalString(c.note),
            checked: Boolean(c.checked),
          })
        )
      : [],
    meals: Array.isArray(raw.meals)
      ? raw.meals.filter(isPlainObject).map((m, mIdx) =>
          omitUndefined<TripDay['meals'][number]>({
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
            time: asOptionalString(m.time),
            partySize: asOptionalNumber(m.partySize),
            confirmationCode: asOptionalString(m.confirmationCode),
            bookedUnder: asOptionalString(m.bookedUnder),
            address: asOptionalString(m.address),
            mapQuery: asOptionalString(m.mapQuery),
            phone: asOptionalString(m.phone),
            dressCode: asOptionalString(m.dressCode),
            priceRange: asOptionalString(m.priceRange),
            notes: asOptionalString(m.notes),
            options: Array.isArray(m.options)
              ? m.options.filter(isPlainObject).map((o) =>
                  omitUndefined<NonNullable<TripDay['meals'][number]['options']>[number]>({
                    name: asString(o.name),
                    description: asString(o.description),
                    mapQuery: asOptionalString(o.mapQuery),
                    priceRange: asOptionalString(o.priceRange),
                    status:
                      o.status === 'confirmed' ||
                      o.status === 'pending' ||
                      o.status === 'recommended' ||
                      o.status === 'alternative'
                        ? o.status
                        : undefined,
                    confirmationCode: asOptionalString(o.confirmationCode),
                    address: asOptionalString(o.address),
                    phone: asOptionalString(o.phone),
                    dressCode: asOptionalString(o.dressCode),
                    bookedUnder: asOptionalString(o.bookedUnder),
                    partySize: asOptionalNumber(o.partySize),
                    notes: asOptionalString(o.notes),
                  })
                )
              : [],
          })
        )
      : [],
    hotelId: asOptionalString(raw.hotelId),
    dayNotes: asOptionalString(raw.dayNotes),
  });
}

function normalizeChecklistSections(raw: unknown): ChecklistSection[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isPlainObject).map((sec, sIdx) =>
    omitUndefined<ChecklistSection>({
      id: asString(sec.id, `sec-${sIdx + 1}`),
      title: asString(sec.title),
      subtitle: asOptionalString(sec.subtitle),
      items: Array.isArray(sec.items)
        ? sec.items.filter(isPlainObject).map((it, iIdx) =>
            omitUndefined<ChecklistSection['items'][number]>({
              id: asString(it.id, `item-${sIdx + 1}-${iIdx + 1}`),
              text: asString(it.text),
              note: asOptionalString(it.note),
              tag: asOptionalString(it.tag),
              priority: asOptionalEnum<'critical' | 'normal'>(it.priority, VALID_PRIORITIES),
              checked: Boolean(it.checked),
            })
          )
        : [],
    })
  );
}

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
  return raw.filter(isPlainObject).map((w, idx) =>
    omitUndefined<WishlistItem>({
      id: asString(w.id, `wish-${idx + 1}`),
      title: asString(w.title),
      category: asOptionalEnum<ActivityCategory>(w.category, VALID_ACTIVITY_CATEGORIES) ?? 'sightseeing',
      area: asOptionalString(w.area),
      location: asOptionalString(w.location),
      mapQuery: asOptionalString(w.mapQuery),
      costNote: asOptionalString(w.costNote),
      summary: asOptionalString(w.summary),
      note: asOptionalString(w.note),
      links: toLinkArray(w.links),
      createdAt: asOptionalString(w.createdAt),
    })
  );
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

  let budgetByCategory: Partial<Record<ExpenseCategory, number>> | undefined;
  if (isPlainObject(cur.budgetByCategory)) {
    const cleaned: Partial<Record<ExpenseCategory, number>> = {};
    for (const [k, v] of Object.entries(cur.budgetByCategory)) {
      if (VALID_EXPENSE_CATEGORIES.has(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        cleaned[k as ExpenseCategory] = v;
      }
    }
    if (Object.keys(cleaned).length > 0) {
      budgetByCategory = cleaned;
    }
  }

  return omitUndefined<Trip['currency']>({
    baseCurrency,
    localCurrency,
    secondaryCurrency: asOptionalString(cur.secondaryCurrency),
    ratesFromBase,
    budgetTotal: asOptionalNumber(cur.budgetTotal),
    budgetByCategory,
  });
}

/**
 * Deeply normalizes a trip object so every nested array and sub-structure expected
 * by the UI is guaranteed to have a safe shape (preventing .map/.filter/.length/.trim crashes).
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
    ? rawVault.flights.filter(isPlainObject).map((f, idx) =>
        omitUndefined<VaultFlight>({
          id: asString(f.id, `flt-${idx + 1}`),
          direction:
            f.direction === 'outbound' || f.direction === 'inbound' || f.direction === 'connecting'
              ? f.direction
              : 'outbound',
          date: asString(f.date),
          airline: asOptionalString(f.airline),
          flightNumber: asString(f.flightNumber),
          confirmationCode: asString(f.confirmationCode),
          fromAirport: asString(f.fromAirport),
          toAirport: asString(f.toAirport),
          departTime: asString(f.departTime),
          arriveTime: asString(f.arriveTime),
          terminal: asOptionalString(f.terminal),
          arrivalTerminal: asOptionalString(f.arrivalTerminal),
          gate: asOptionalString(f.gate),
          seat: asOptionalString(f.seat),
          boardingTime: asOptionalString(f.boardingTime),
          checkInCounter: asOptionalString(f.checkInCounter),
          baggageClaim: asOptionalString(f.baggageClaim),
          timeDiffNote: asOptionalString(f.timeDiffNote),
          notes: toStringArray(f.notes),
        })
      )
    : [];

  const hotels: VaultHotel[] = Array.isArray(rawVault.hotels)
    ? rawVault.hotels.filter(isPlainObject).map((h, idx) =>
        omitUndefined<VaultHotel>({
          id: asString(h.id, `hotel-${idx + 1}`),
          name: asString(h.name),
          brandProgram: asOptionalString(h.brandProgram),
          checkIn: asString(h.checkIn),
          checkOut: asString(h.checkOut),
          nights: typeof h.nights === 'number' && Number.isFinite(h.nights) ? h.nights : 1,
          address: asString(h.address),
          mapQuery: asOptionalString(h.mapQuery),
          confirmationCode: asOptionalString(h.confirmationCode),
          roomType: asOptionalString(h.roomType),
          loyaltyNumber: asOptionalString(h.loyaltyNumber),
          status: h.status === 'confirmed' || h.status === 'pending' ? h.status : 'confirmed',
          perks: toStringArray(h.perks),
          warnings: toStringArray(h.warnings),
          copyTemplates: Array.isArray(h.copyTemplates)
            ? h.copyTemplates.filter(isPlainObject).map((tpl) => ({
                label: asString(tpl.label),
                text: asString(tpl.text),
              }))
            : [],
          contactEmail: asOptionalString(h.contactEmail),
          contactPhone: asOptionalString(h.contactPhone),
        })
      )
    : [];

  const bookings: VaultBooking[] = Array.isArray(rawVault.bookings)
    ? rawVault.bookings.filter(isPlainObject).map((b, idx) =>
        omitUndefined<VaultBooking>({
          id: asString(b.id, `booking-${idx + 1}`),
          type:
            b.type === 'transfer' ||
            b.type === 'tour' ||
            b.type === 'ticket' ||
            b.type === 'car' ||
            b.type === 'other'
              ? b.type
              : 'other',
          transportMode: asOptionalEnum<TransportMode>(b.transportMode, VALID_TRANSPORT_MODES),
          title: asString(b.title),
          date: asString(b.date),
          time: asOptionalString(b.time),
          status: asOptionalEnum<BookingStatus>(b.status, VALID_BOOKING_STATUSES) ?? 'confirmed',
          confirmationCode: asOptionalString(b.confirmationCode),
          paidAmount: asOptionalString(b.paidAmount),
          pickupPoint: asOptionalString(b.pickupPoint),
          instructions: toStringArray(b.instructions),
          requiredItems: toStringArray(b.requiredItems),
          contacts: Array.isArray(b.contacts)
            ? b.contacts.filter(isPlainObject).map((c) =>
                omitUndefined<NonNullable<VaultBooking['contacts']>[number]>({
                  label: asString(c.label),
                  phone: asOptionalString(c.phone),
                  whatsapp: asOptionalString(c.whatsapp),
                  email: asOptionalString(c.email),
                  url: asOptionalString(c.url),
                })
              )
            : [],
        })
      )
    : [];

  const documents: VaultDocument[] = Array.isArray(rawVault.documents)
    ? rawVault.documents.filter(isPlainObject).map((d, idx) =>
        omitUndefined<VaultDocument>({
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
          note: asOptionalString(d.note),
          mimeType: asOptionalString(d.mimeType),
          blobKey: asOptionalString(d.blobKey),
          createdAt: asOptionalString(d.createdAt),
        })
      )
    : [];

  const tips = Array.isArray(rawGuide.tips)
    ? rawGuide.tips.filter(isPlainObject).map((t, idx) =>
        omitUndefined<Trip['guide']['tips'][number]>({
          id: asString(t.id, `tip-${idx + 1}`),
          title: asString(t.title),
          priority: asOptionalEnum<'critical' | 'normal'>(t.priority, VALID_PRIORITIES),
          points: toStringArray(t.points),
        })
      )
    : [];

  const phraseCards = Array.isArray(rawGuide.phraseCards)
    ? rawGuide.phraseCards.filter(isPlainObject).map((p, idx) =>
        omitUndefined<Trip['guide']['phraseCards'][number]>({
          id: asString(p.id, `phrase-${idx + 1}`),
          label: asString(p.label),
          localText: asString(p.localText),
          phonetic: asOptionalString(p.phonetic),
          translation: asString(p.translation),
          context: asOptionalString(p.context),
          urgent: asOptionalBoolean(p.urgent),
        })
      )
    : [];

  const emergencyContacts = Array.isArray(rawEmergency.contacts)
    ? rawEmergency.contacts.filter(isPlainObject).map((c) =>
        omitUndefined<Trip['guide']['emergency']['contacts'][number]>({
          label: asString(c.label),
          number: asString(c.number),
          note: asOptionalString(c.note),
        })
      )
    : [];

  const insurance = isPlainObject(rawEmergency.insurance)
    ? omitUndefined<NonNullable<Trip['guide']['emergency']['insurance']>>({
        provider: asString(rawEmergency.insurance.provider),
        policyInfo: asOptionalString(rawEmergency.insurance.policyInfo),
        coveragePeriod: asOptionalString(rawEmergency.insurance.coveragePeriod),
        coverageSummary: asOptionalString(rawEmergency.insurance.coverageSummary),
        hotline: asOptionalString(rawEmergency.insurance.hotline),
      })
    : undefined;

  const expenses: Trip['expenses'] = Array.isArray(obj.expenses)
    ? obj.expenses.filter(isPlainObject).map((e, idx) =>
        omitUndefined<Trip['expenses'][number]>({
          id: asString(e.id, `exp-${idx + 1}`),
          date: asString(e.date),
          dayNumber: asOptionalNumber(e.dayNumber),
          title: asString(e.title),
          category: asOptionalEnum<ExpenseCategory>(e.category, VALID_EXPENSE_CATEGORIES) ?? 'other',
          amount: typeof e.amount === 'number' && Number.isFinite(e.amount) ? e.amount : 0,
          currency: asString(e.currency, 'USD'),
          amountInBase:
            typeof e.amountInBase === 'number' && Number.isFinite(e.amountInBase)
              ? e.amountInBase
              : 0,
          paidBy: asOptionalString(e.paidBy),
          paymentMethod: asOptionalEnum<PaymentMethod>(e.paymentMethod, VALID_PAYMENT_METHODS),
          status:
            e.status === 'prepaid' || e.status === 'spent' || e.status === 'planned'
              ? e.status
              : 'spent',
          note: asOptionalString(e.note),
          createdAt: asOptionalString(e.createdAt),
        })
      )
    : [];

  const journal: Trip['journal'] = Array.isArray(obj.journal)
    ? obj.journal.filter(isPlainObject).map((j, idx) =>
        omitUndefined<Trip['journal'][number]>({
          id: asString(j.id, `jrn-${idx + 1}`),
          date: asString(j.date),
          dayNumber: asOptionalNumber(j.dayNumber),
          title: asOptionalString(j.title),
          content: asString(j.content),
          rating: asOptionalNumber(j.rating),
          tags: toStringArray(j.tags),
          createdAt: asString(j.createdAt, now),
        })
      )
    : [];

  return omitUndefined<Trip>({
    id: asString(obj.id),
    schemaVersion: '1.0.0',
    title: asString(obj.title),
    subtitle: asOptionalString(obj.subtitle),
    destination: asString(obj.destination),
    coordinates: normalizeCoordinates(obj.coordinates),
    accentColor: asOptionalString(obj.accentColor),
    startDate: asString(obj.startDate),
    endDate: asString(obj.endDate),
    timezone: asString(obj.timezone),
    homeTimezone: asOptionalString(obj.homeTimezone),
    status:
      obj.status === 'active' || obj.status === 'archived' || obj.status === 'upcoming'
        ? obj.status
        : 'upcoming',
    isDemo: asOptionalBoolean(obj.isDemo),
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : now,
    overview: rawOverview
      ? omitUndefined<NonNullable<Trip['overview']>>({
          strategy: asOptionalString(rawOverview.strategy),
          pacingNote: asOptionalString(rawOverview.pacingNote),
          highlights: toStringArray(rawOverview.highlights),
          travelersCount: asOptionalNumber(rawOverview.travelersCount),
        })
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
      emergency: omitUndefined<Trip['guide']['emergency']>({
        insurance,
        contacts: emergencyContacts,
      }),
    },
    expenses,
    journal,
  });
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
