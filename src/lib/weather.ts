import type { TripCoordinates } from '../types/trip';
import { getTodayDateInTimezone } from './ios';

const WEATHER_CACHE_STORAGE_KEY = 'tp_weather_cache_v1';
const MAX_CACHED_TRIPS = 20;
const FETCH_TIMEOUT_MS = 6000;
const AUTO_REFRESH_MAX_AGE_MS = 3 * 60 * 60 * 1000; // 3 hours

export interface DailyWeatherForecast {
  date: string; // YYYY-MM-DD
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  precipProbMax: number;
}

export interface TripWeatherCacheEntry {
  tripId: string;
  query: string;
  isCustomQuery?: boolean;
  resolvedName: string;
  lat: number;
  lon: number;
  fetchedAt: string; // ISO string
  days: Record<string, DailyWeatherForecast>;
  currentTemp?: number;
  currentCode?: number;
}

export type WeatherIconName =
  | 'sun'
  | 'partly-cloudy'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'storm'
  | 'snow';

export interface WeatherVisual {
  label: string;
  iconName: WeatherIconName;
  isRainy: boolean;
}

type WeatherCacheStore = Record<string, TripWeatherCacheEntry>;

function isValidForecast(item: unknown): item is DailyWeatherForecast {
  if (!item || typeof item !== 'object') return false;
  const f = item as Record<string, unknown>;
  return (
    typeof f.date === 'string' &&
    typeof f.weatherCode === 'number' &&
    Number.isFinite(f.weatherCode) &&
    typeof f.tempMax === 'number' &&
    Number.isFinite(f.tempMax) &&
    typeof f.tempMin === 'number' &&
    Number.isFinite(f.tempMin) &&
    typeof f.precipProbMax === 'number' &&
    Number.isFinite(f.precipProbMax)
  );
}

function isValidCacheEntry(entry: unknown): entry is TripWeatherCacheEntry {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as Record<string, unknown>;
  if (
    typeof e.tripId !== 'string' ||
    typeof e.query !== 'string' ||
    typeof e.resolvedName !== 'string' ||
    typeof e.lat !== 'number' ||
    !Number.isFinite(e.lat) ||
    typeof e.lon !== 'number' ||
    !Number.isFinite(e.lon) ||
    typeof e.fetchedAt !== 'string' ||
    !e.days ||
    typeof e.days !== 'object'
  ) {
    return false;
  }
  return true;
}

function readWeatherStore(): WeatherCacheStore {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: WeatherCacheStore = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!isValidCacheEntry(v)) continue;
      const validDays: Record<string, DailyWeatherForecast> = {};
      for (const [dayKey, dayVal] of Object.entries(v.days)) {
        if (isValidForecast(dayVal)) {
          validDays[dayKey] = dayVal;
        }
      }
      out[k] = {
        ...v,
        days: validDays,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeWeatherStore(store: WeatherCacheStore): void {
  try {
    const entries = Object.entries(store);
    if (entries.length > MAX_CACHED_TRIPS) {
      entries.sort((a, b) => {
        const ta = Date.parse(a[1].fetchedAt) || 0;
        const tb = Date.parse(b[1].fetchedAt) || 0;
        return tb - ta;
      });
      const trimmed: WeatherCacheStore = {};
      for (const [k, v] of entries.slice(0, MAX_CACHED_TRIPS)) {
        trimmed[k] = v;
      }
      localStorage.setItem(WEATHER_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(WEATHER_CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore localStorage quota or private-mode errors
  }
}

export function getDefaultWeatherQuery(
  destination: string,
  coordinates?: TripCoordinates
): string {
  const coordLabel = coordinates?.label?.trim();
  if (coordLabel) return coordLabel;
  return destination.trim();
}

export function loadCachedTripWeather(tripId: string): TripWeatherCacheEntry | null {
  if (!tripId) return null;
  const store = readWeatherStore();
  return store[tripId] ?? null;
}

export function saveCachedTripWeather(entry: TripWeatherCacheEntry): void {
  if (!entry.tripId) return;
  const store = readWeatherStore();
  store[entry.tripId] = entry;
  writeWeatherStore(store);
}

export function clearCachedTripWeather(tripId: string): void {
  if (!tripId) return;
  const store = readWeatherStore();
  if (!(tripId in store)) return;
  delete store[tripId];
  writeWeatherStore(store);
}

async function fetchJsonWithSignal<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    signal,
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`天气服务响应异常 (${res.status})`);
  }
  return (await res.json()) as T;
}

interface OpenMeteoGeoResult {
  results?: Array<{
    name?: string;
    latitude?: number;
    longitude?: number;
    admin1?: string;
    country?: string;
  }>;
}

interface OpenMeteoForecastResult {
  current?: {
    temperature_2m?: number;
    weather_code?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: Array<number | null>;
  };
}

async function geocodeCity(
  query: string,
  signal: AbortSignal
): Promise<{ lat: number; lon: number; resolvedName: string }> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error('缺少目的地名称');
  }

  const trySearch = async (term: string) => {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      term
    )}&count=1&language=zh&format=json`;
    const data = await fetchJsonWithSignal<OpenMeteoGeoResult>(url, signal);
    const hit = data.results?.[0];
    if (
      hit &&
      typeof hit.latitude === 'number' &&
      Number.isFinite(hit.latitude) &&
      typeof hit.longitude === 'number' &&
      Number.isFinite(hit.longitude)
    ) {
      return {
        lat: hit.latitude,
        lon: hit.longitude,
        resolvedName: hit.name?.trim() || term,
      };
    }
    return null;
  };

  const direct = await trySearch(trimmed);
  if (direct) return direct;

  // Fallback: split on common delimiters and try first city token (and last token if composite like "日本 · 京都")
  const tokens = trimmed
    .split(/[,，·/\-]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (tokens.length > 0 && tokens[0] !== trimmed) {
    const firstHit = await trySearch(tokens[0]);
    if (firstHit) return firstHit;
  }
  if (tokens.length > 1) {
    const lastToken = tokens[tokens.length - 1];
    if (lastToken !== trimmed && lastToken !== tokens[0]) {
      const lastHit = await trySearch(lastToken);
      if (lastHit) return lastHit;
    }
  }

  throw new Error(`未找到「${trimmed}」的地理坐标`);
}

export async function fetchAndCacheTripWeather(params: {
  tripId: string;
  destination: string;
  timezone?: string;
  coordinates?: TripCoordinates;
  customQuery?: string;
  signal?: AbortSignal;
}): Promise<TripWeatherCacheEntry> {
  const controller = new AbortController();
  const externalSignal = params.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timeoutId = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const custom = params.customQuery?.trim();
    const hasValidCoords =
      !custom &&
      params.coordinates &&
      Number.isFinite(params.coordinates.lat) &&
      Number.isFinite(params.coordinates.lon);

    let lat: number;
    let lon: number;
    let resolvedName: string;
    let query: string;

    if (hasValidCoords && params.coordinates) {
      lat = params.coordinates.lat;
      lon = params.coordinates.lon;
      resolvedName = params.coordinates.label?.trim() || params.destination.trim();
      query = getDefaultWeatherQuery(params.destination, params.coordinates);
    } else {
      query = custom || params.destination.trim();
      const geo = await geocodeCity(query, controller.signal);
      lat = geo.lat;
      lon = geo.lon;
      resolvedName = geo.resolvedName;
    }

    const tz = encodeURIComponent(params.timezone?.trim() || 'auto');
    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&current=temperature_2m,weather_code&timezone=${tz}&forecast_days=16`;

    const forecastData = await fetchJsonWithSignal<OpenMeteoForecastResult>(
      forecastUrl,
      controller.signal
    );

    const days: Record<string, DailyWeatherForecast> = {};
    const times = forecastData.daily?.time ?? [];
    const codes = forecastData.daily?.weather_code ?? [];
    const maxTemps = forecastData.daily?.temperature_2m_max ?? [];
    const minTemps = forecastData.daily?.temperature_2m_min ?? [];
    const precips = forecastData.daily?.precipitation_probability_max ?? [];

    for (let i = 0; i < times.length; i += 1) {
      const dateStr = times[i];
      const code = codes[i];
      const tMax = maxTemps[i];
      const tMin = minTemps[i];
      if (
        typeof dateStr !== 'string' ||
        typeof code !== 'number' ||
        typeof tMax !== 'number' ||
        typeof tMin !== 'number'
      ) {
        continue;
      }
      const rawPrecip = precips[i];
      const precipProbMax =
        typeof rawPrecip === 'number' && Number.isFinite(rawPrecip)
          ? Math.max(0, Math.min(100, Math.round(rawPrecip)))
          : 0;
      days[dateStr] = {
        date: dateStr,
        weatherCode: code,
        tempMax: Math.round(tMax),
        tempMin: Math.round(tMin),
        precipProbMax,
      };
    }

    const currentTemp =
      typeof forecastData.current?.temperature_2m === 'number' &&
      Number.isFinite(forecastData.current.temperature_2m)
        ? Math.round(forecastData.current.temperature_2m)
        : undefined;
    const currentCode =
      typeof forecastData.current?.weather_code === 'number' &&
      Number.isFinite(forecastData.current.weather_code)
        ? forecastData.current.weather_code
        : undefined;

    const entry: TripWeatherCacheEntry = {
      tripId: params.tripId,
      query,
      ...(custom ? { isCustomQuery: true } : {}),
      resolvedName,
      lat,
      lon,
      fetchedAt: new Date().toISOString(),
      days,
      ...(currentTemp !== undefined ? { currentTemp } : {}),
      ...(currentCode !== undefined ? { currentCode } : {}),
    };

    saveCachedTripWeather(entry);
    return entry;
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function getLocalTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shouldAutoRefreshWeather(
  cache: TripWeatherCacheEntry | null,
  expectedQuery: string,
  _tripStartDate: string,
  tripEndDate: string,
  timezone?: string
): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }

  // Skip automatic network requests for past/ended trips (evaluated in destination timezone when known)
  const todayYmd = timezone?.trim() ? getTodayDateInTimezone(timezone.trim()) : getLocalTodayYmd();
  if (tripEndDate && tripEndDate < todayYmd) {
    return false;
  }

  if (!cache) return true;

  const normalizedExpected = expectedQuery.trim();
  if (normalizedExpected && cache.query.trim() !== normalizedExpected) {
    return true;
  }

  const fetchedMs = Date.parse(cache.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return true;

  return Date.now() - fetchedMs > AUTO_REFRESH_MAX_AGE_MS;
}

export function resolveWeatherVisual(code: number): WeatherVisual {
  if (code === 0) {
    return { label: '晴朗', iconName: 'sun', isRainy: false };
  }
  if (code === 1) {
    return { label: '大部晴朗', iconName: 'partly-cloudy', isRainy: false };
  }
  if (code === 2) {
    return { label: '多云', iconName: 'partly-cloudy', isRainy: false };
  }
  if (code === 3) {
    return { label: '阴天', iconName: 'cloudy', isRainy: false };
  }
  if (code === 45 || code === 48) {
    return { label: '有雾', iconName: 'fog', isRainy: false };
  }
  if (code === 51 || code === 53 || code === 55) {
    return { label: '毛毛雨', iconName: 'drizzle', isRainy: true };
  }
  if (code === 56 || code === 57) {
    return { label: '冻毛毛雨', iconName: 'drizzle', isRainy: true };
  }
  if (code === 61) {
    return { label: '小雨', iconName: 'rain', isRainy: true };
  }
  if (code === 63) {
    return { label: '中雨', iconName: 'rain', isRainy: true };
  }
  if (code === 65) {
    return { label: '大雨', iconName: 'rain', isRainy: true };
  }
  if (code === 66 || code === 67) {
    return { label: '冻雨', iconName: 'rain', isRainy: true };
  }
  if (code === 71 || code === 73 || code === 75 || code === 77) {
    return { label: '降雪', iconName: 'snow', isRainy: false };
  }
  if (code === 80 || code === 81 || code === 82) {
    return { label: '阵雨', iconName: 'rain', isRainy: true };
  }
  if (code === 85 || code === 86) {
    return { label: '阵雪', iconName: 'snow', isRainy: false };
  }
  if (code === 95 || code === 96 || code === 99) {
    return { label: '雷暴', iconName: 'storm', isRainy: true };
  }
  return { label: '多云', iconName: 'cloudy', isRainy: false };
}

export function formatWeatherCacheAge(fetchedAt: string): string {
  const ts = Date.parse(fetchedAt);
  if (!Number.isFinite(ts)) return '已缓存';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 2) return '刚刚更新';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}小时前`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}天前`;
}
