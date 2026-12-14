import type { Trip } from '../types/trip';

const DB_NAME = 'travel-plan-db';
const DB_VERSION = 1;
const STORE_TRIPS = 'trips';
const STORE_BLOBS = 'blobs';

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
  const trips = await reqToPromise<Trip[]>(store.getAll());
  return trips.sort((a, b) => {
    const order = { active: 0, upcoming: 1, archived: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export async function getTripById(id: string): Promise<Trip | undefined> {
  const db = await openDB();
  const tx = db.transaction(STORE_TRIPS, 'readonly');
  return reqToPromise<Trip | undefined>(tx.objectStore(STORE_TRIPS).get(id));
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

export async function clearAllTripsAndBlobs(): Promise<void> {
  const db = await openDB();
  const tx = db.transaction([STORE_TRIPS, STORE_BLOBS], 'readwrite');
  tx.objectStore(STORE_TRIPS).clear();
  tx.objectStore(STORE_BLOBS).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear trips and blobs'));
  });
}

export function validateTripObject(input: unknown): { valid: true; trip: Trip } | { valid: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'JSON 根节点必须是行程对象' };
  }
  const obj = input as Record<string, unknown>;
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
  if (!obj.currency || typeof obj.currency !== 'object') {
    return { valid: false, error: '缺少 currency 汇率配置' };
  }

  const now = new Date().toISOString();
  const normalized: Trip = {
    ...(obj as unknown as Trip),
    status: obj.status === 'active' || obj.status === 'archived' || obj.status === 'upcoming' ? obj.status : 'upcoming',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    checklists: {
      preTrip: Array.isArray((obj.checklists as Trip['checklists'] | undefined)?.preTrip)
        ? (obj.checklists as Trip['checklists']).preTrip
        : [],
      packing: Array.isArray((obj.checklists as Trip['checklists'] | undefined)?.packing)
        ? (obj.checklists as Trip['checklists']).packing
        : [],
    },
    vault: {
      flights: Array.isArray((obj.vault as Trip['vault'] | undefined)?.flights)
        ? (obj.vault as Trip['vault']).flights
        : [],
      hotels: Array.isArray((obj.vault as Trip['vault'] | undefined)?.hotels)
        ? (obj.vault as Trip['vault']).hotels
        : [],
      bookings: Array.isArray((obj.vault as Trip['vault'] | undefined)?.bookings)
        ? (obj.vault as Trip['vault']).bookings
        : [],
      documents: Array.isArray((obj.vault as Trip['vault'] | undefined)?.documents)
        ? (obj.vault as Trip['vault']).documents
        : [],
    },
    guide: {
      tips: Array.isArray((obj.guide as Trip['guide'] | undefined)?.tips)
        ? (obj.guide as Trip['guide']).tips
        : [],
      phraseCards: Array.isArray((obj.guide as Trip['guide'] | undefined)?.phraseCards)
        ? (obj.guide as Trip['guide']).phraseCards
        : [],
      emergency: {
        insurance: (obj.guide as Trip['guide'] | undefined)?.emergency?.insurance,
        contacts: Array.isArray((obj.guide as Trip['guide'] | undefined)?.emergency?.contacts)
          ? (obj.guide as Trip['guide']).emergency.contacts
          : [],
      },
    },
    expenses: Array.isArray(obj.expenses) ? (obj.expenses as Trip['expenses']) : [],
    journal: Array.isArray(obj.journal) ? (obj.journal as Trip['journal']) : [],
  };

  return { valid: true, trip: normalized };
}
