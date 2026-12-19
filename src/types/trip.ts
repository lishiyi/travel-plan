export type TripStatus = 'upcoming' | 'active' | 'archived';
export type DayPace = 'early' | 'relaxed' | 'transit';
export type AlertLevel = 'info' | 'warning' | 'critical';
export type ActivityCategory =
  | 'transport'
  | 'sightseeing'
  | 'activity'
  | 'hotel'
  | 'meal'
  | 'shopping'
  | 'free'
  | 'tip';
export type TransportMode = 'flight' | 'car' | 'bus' | 'subway' | 'train' | 'ferry' | 'walk';
export type BookingStatus = 'confirmed' | 'pending' | 'planned' | 'optional' | 'info';
export type DailyCarryGroup = 'verify' | 'wear' | 'bag' | 'optional';
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type MealStatus = 'confirmed' | 'pending' | 'recommended' | 'alternative';
export type ExpenseCategory =
  | 'flight'
  | 'hotel'
  | 'transport'
  | 'food'
  | 'activity'
  | 'shopping'
  | 'tips'
  | 'gear'
  | 'other';
export type PaymentMethod = 'card' | 'cash' | 'prepaid' | 'points';
export type ExpenseStatus = 'prepaid' | 'spent' | 'planned';

export interface MealOption {
  name: string;
  description: string;
  mapQuery?: string;
  priceRange?: string;
  status?: MealStatus;
  confirmationCode?: string;
  address?: string;
  phone?: string;
  dressCode?: string;
  bookedUnder?: string;
  partySize?: number;
  notes?: string;
}

export interface ActivityAlternative {
  id: string;
  label: string;
  title: string;
  location?: string;
  mapQuery?: string;
  category?: ActivityCategory;
  transportMode?: TransportMode;
  bookingStatus?: BookingStatus;
  confirmationCode?: string;
  costNote?: string;
  summary: string;
  details?: string[];
  links?: Array<{ label: string; url: string }>;
}

export interface Activity {
  id: string;
  time: string;
  endTime?: string;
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
  completed?: boolean;
  planLabel?: string;
  alternatives?: ActivityAlternative[];
  activeAlternativeId?: string;
}

export interface TripCoordinates {
  lat: number;
  lon: number;
  label?: string;
}

export interface WishlistItem {
  id: string;
  title: string;
  category: ActivityCategory;
  area?: string;
  location?: string;
  mapQuery?: string;
  costNote?: string;
  summary?: string;
  note?: string;
  links?: Array<{ label: string; url: string }>;
  createdAt?: string;
}

export interface Trip {
  id: string;
  schemaVersion: '1.0.0';
  title: string;
  subtitle?: string;
  destination: string;
  coordinates?: TripCoordinates;
  accentColor?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  timezone: string;
  homeTimezone?: string;
  status: TripStatus;
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
  overview?: {
    strategy?: string;
    pacingNote?: string;
    highlights?: string[];
    travelersCount?: number;
  };
  currency: {
    baseCurrency: string;
    localCurrency: string;
    secondaryCurrency?: string;
    ratesFromBase: Record<string, number>; // e.g., base=USD: { USD: 1, MXN: 20, CNY: 7.25 }
    budgetTotal?: number;
    budgetByCategory?: Partial<Record<ExpenseCategory, number>>;
  };
  days: Array<{
    dayNumber: number;
    date: string;
    weekday: string;
    title: string;
    subtitle?: string;
    pace: DayPace;
    departTimeLabel?: string;
    alerts?: Array<{ id: string; level: AlertLevel; title: string; body: string }>;
    activities: Activity[];
    dailyCarry: Array<{
      id: string;
      group: DailyCarryGroup;
      text: string;
      note?: string;
      checked: boolean;
    }>;
    meals: Array<{
      id: string;
      type: MealType;
      title: string;
      status: MealStatus;
      time?: string;
      partySize?: number;
      confirmationCode?: string;
      bookedUnder?: string;
      address?: string;
      mapQuery?: string;
      phone?: string;
      dressCode?: string;
      priceRange?: string;
      notes?: string;
      options?: MealOption[];
    }>;
    hotelId?: string;
    dayNotes?: string;
  }>;
  checklists: {
    preTrip: Array<{
      id: string;
      title: string;
      subtitle?: string;
      items: Array<{
        id: string;
        text: string;
        note?: string;
        tag?: string;
        priority?: 'critical' | 'normal';
        checked: boolean;
      }>;
    }>;
    packing: Array<{
      id: string;
      title: string;
      subtitle?: string;
      items: Array<{
        id: string;
        text: string;
        note?: string;
        tag?: string;
        priority?: 'critical' | 'normal';
        checked: boolean;
      }>;
    }>;
  };
  vault: {
    flights: Array<{
      id: string;
      direction: 'outbound' | 'inbound' | 'connecting';
      date: string;
      airline?: string;
      flightNumber: string;
      confirmationCode: string;
      fromAirport: string;
      toAirport: string;
      departTime: string;
      arriveTime: string;
      terminal?: string;
      arrivalTerminal?: string;
      gate?: string;
      seat?: string;
      boardingTime?: string;
      checkInCounter?: string;
      baggageClaim?: string;
      timeDiffNote?: string;
      notes?: string[];
    }>;
    hotels: Array<{
      id: string;
      name: string;
      brandProgram?: string;
      checkIn: string;
      checkOut: string;
      nights: number;
      address: string;
      mapQuery?: string;
      confirmationCode?: string;
      roomType?: string;
      loyaltyNumber?: string;
      status: 'confirmed' | 'pending';
      perks?: string[];
      warnings?: string[];
      copyTemplates?: Array<{ label: string; text: string }>;
      contactEmail?: string;
      contactPhone?: string;
    }>;
    bookings: Array<{
      id: string;
      type: 'transfer' | 'tour' | 'ticket' | 'car' | 'other';
      transportMode?: TransportMode;
      title: string;
      date: string;
      time?: string;
      status: BookingStatus;
      confirmationCode?: string;
      paidAmount?: string;
      pickupPoint?: string;
      instructions?: string[];
      requiredItems?: string[];
      contacts?: Array<{
        label: string;
        phone?: string;
        whatsapp?: string;
        email?: string;
        url?: string;
      }>;
    }>;
    documents: Array<{
      id: string;
      title: string;
      category: 'qr' | 'boarding' | 'voucher' | 'insurance' | 'other';
      note?: string;
      mimeType?: string;
      blobKey?: string;
      createdAt?: string;
    }>;
  };
  guide: {
    tips: Array<{
      id: string;
      title: string;
      priority?: 'critical' | 'normal';
      points: string[];
    }>;
    phraseCards: Array<{
      id: string;
      label: string;
      localText: string;
      phonetic?: string;
      translation: string;
      context?: string;
      urgent?: boolean;
    }>;
    emergency: {
      insurance?: {
        provider: string;
        policyInfo?: string;
        coveragePeriod?: string;
        coverageSummary?: string;
        hotline?: string;
      };
      contacts: Array<{ label: string; number: string; note?: string }>;
    };
  };
  expenses: Array<{
    id: string;
    date: string;
    dayNumber?: number;
    title: string;
    category: ExpenseCategory;
    amount: number;
    currency: string;
    amountInBase: number;
    paidBy?: string;
    paymentMethod?: PaymentMethod;
    status: ExpenseStatus;
    note?: string;
    createdAt?: string;
  }>;
  journal: Array<{
    id: string;
    date: string;
    dayNumber?: number;
    title?: string;
    content: string;
    rating?: number;
    tags?: string[];
    createdAt: string;
  }>;
  wishlist?: WishlistItem[];
}

export type TripDay = Trip['days'][number];
export type TripActivity = TripDay['activities'][number];
export type DailyCarryItem = TripDay['dailyCarry'][number];
export type TripMeal = TripDay['meals'][number];
export type ChecklistSection = Trip['checklists']['preTrip'][number];
export type ChecklistItem = ChecklistSection['items'][number];
export type VaultFlight = Trip['vault']['flights'][number];
export type VaultHotel = Trip['vault']['hotels'][number];
export type VaultBooking = Trip['vault']['bookings'][number];
export type VaultDocument = Trip['vault']['documents'][number];
export type GuideTip = Trip['guide']['tips'][number];
export type PhraseCard = Trip['guide']['phraseCards'][number];
export type TripExpense = Trip['expenses'][number];
export type JournalEntry = Trip['journal'][number];

export interface EncryptedTripEnvelope {
  format: 'travel-plan-encrypted';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string; // base64
  iv: string;   // base64
  ciphertext: string; // base64
  hint?: string;
  exportedAt: string;
}

export type ThemeMode = 'system' | 'light' | 'dark';
export type MapAppPreference = 'apple' | 'google';
export type ColorStyleMode = 'vibrant' | 'minimal';
export type ThemePaletteId = 'trip' | 'caribbean' | 'kyoto' | 'sunset' | 'rainforest' | 'aurora';

export interface AppPreferences {
  theme: ThemeMode;
  mapApp: MapAppPreference;
  colorStyle: ColorStyleMode;
  paletteId: ThemePaletteId;
}

export interface GitHubSyncConfig {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  token: string;
  encryptBeforePush: boolean;
}

export interface WorkspaceBlobMeta {
  path: string;
  mimeType: string;
  name?: string;
  createdAt: string;
  size: number;
  encrypted?: boolean;
}

export interface WorkspaceManifest {
  format: 'travel-plan-workspace';
  version: 1;
  updatedAt: string;
  activeTripId: string | null;
  preferences: AppPreferences;
  preferencesUpdatedAt: string;
  deletedTrips: Record<string, string>;
  tripPaths: Record<string, string>;
  blobs: Record<string, WorkspaceBlobMeta>;
}

export interface WorkspaceBackupBundle {
  format: 'travel-plan-workspace-backup';
  version: 1;
  exportedAt: string;
  activeTripId: string | null;
  preferences: AppPreferences;
  trips: Trip[];
  blobs: Array<{
    key: string;
    mimeType: string;
    name?: string;
    createdAt: string;
    dataBase64: string;
  }>;
}

export type TripDirtySection =
  | 'itinerary'
  | 'checklists'
  | 'vault'
  | 'expenses'
  | 'journal'
  | 'budget'
  | 'meta';

export type ConflictResolutionChoice = 'merge' | 'local' | 'remote';

export interface TripConflictItem {
  tripId: string;
  title: string;
  localUpdatedAt: string;
  remoteUpdatedAt: string;
  localSummary: string[];
  remoteSummary: string[];
  mergePreviewSummary: string[];
  localTrip: Trip;
  remoteTrip: Trip;
  mergedTrip: Trip;
  remotePath: string;
  remoteSha: string;
}

export interface WorkspaceSyncLocalMeta {
  preferencesUpdatedAt: string;
  deletedTrips: Record<string, string>;
  tripPaths: Record<string, string>;
  lastSyncedAt?: string;
  lastSyncSummary?: string;
  syncedTripUpdatedAt?: Record<string, string>;
  syncedTripShas?: Record<string, string>;
  lastSyncedPreferencesAt?: string;
  dirtySections?: Record<string, TripDirtySection[]>;
  lastMigratedPlaintextCount?: number;
  hasEverSyncedPlaintext?: boolean;
}

export interface WorkspaceSyncResult {
  pushedTrips: number;
  pulledTrips: number;
  mergedTrips?: number;
  deletedLocalTrips: number;
  deletedRemoteTrips: number;
  uploadedBlobs: number;
  downloadedBlobs: number;
  migratedPlaintextCount?: number;
  skippedUnwritableCount?: number;
  casRemergedTrips?: number;
  prefsDirection: 'pushed' | 'pulled' | 'unchanged';
  syncedAt: string;
  summary: string;
}
