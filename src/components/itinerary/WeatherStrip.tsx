import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Droplets,
  MapPin,
  RefreshCw,
  Snowflake,
  Sun,
  Umbrella,
  WifiOff,
} from 'lucide-react';
import type { Activity, TripCoordinates } from '../../types/trip';
import {
  fetchAndCacheTripWeather,
  formatWeatherCacheAge,
  getDefaultWeatherQuery,
  loadCachedTripWeather,
  resolveWeatherVisual,
  shouldAutoRefreshWeather,
  type TripWeatherCacheEntry,
  type WeatherIconName,
} from '../../lib/weather';
import { BottomSheet } from '../ui/BottomSheet';

const RAIN_ALT_KEYWORD_RE = /雨|室内|防雨|rain|indoor|museum|馆/i;

const WEATHER_ICON_MAP: Record<WeatherIconName, React.ComponentType<{ className?: string }>> = {
  sun: Sun,
  'partly-cloudy': CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  storm: CloudLightning,
  snow: Snowflake,
};

const WEATHER_ICON_COLOR: Record<WeatherIconName, string> = {
  sun: 'text-amber-500 dark:text-amber-400',
  'partly-cloudy': 'text-amber-500 dark:text-amber-400',
  cloudy: 'text-slate-500 dark:text-slate-400',
  fog: 'text-slate-400 dark:text-slate-400',
  drizzle: 'text-sky-500 dark:text-sky-400',
  rain: 'text-sky-600 dark:text-sky-400',
  storm: 'text-indigo-600 dark:text-indigo-400',
  snow: 'text-cyan-500 dark:text-cyan-300',
};

export interface RainyAlternativeMatch {
  activityId: string;
  altId: string;
}

interface WeatherStripProps {
  tripId: string;
  destination: string;
  timezone?: string;
  coordinates?: TripCoordinates;
  tripStartDate: string;
  tripEndDate: string;
  dayDate: string;
  dayActivities: Activity[];
  onSwitchRainyAlternatives: (matches: RainyAlternativeMatch[]) => void;
  onLocateActivity: (activityId: string) => void;
  onNotify?: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export const WeatherStrip: React.FC<WeatherStripProps> = ({
  tripId,
  destination,
  timezone,
  coordinates,
  tripStartDate,
  tripEndDate,
  dayDate,
  dayActivities,
  onSwitchRainyAlternatives,
  onLocateActivity,
  onNotify,
}) => {
  const [cache, setCache] = useState<TripWeatherCacheEntry | null>(() =>
    loadCachedTripWeather(tripId)
  );
  const [loading, setLoading] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [citySheetOpen, setCitySheetOpen] = useState(false);
  const [cityInput, setCityInput] = useState('');
  const [cityError, setCityError] = useState('');
  const mountedRef = useRef(true);

  const defaultQuery = useMemo(
    () => getDefaultWeatherQuery(destination, coordinates),
    [destination, coordinates]
  );

  // Sync cache synchronously when switching trips
  useEffect(() => {
    setCache(loadCachedTripWeather(tripId));
  }, [tripId]);

  useEffect(() => {
    mountedRef.current = true;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Auto-refresh on mount / trip change when online & stale (silently swallows errors)
  useEffect(() => {
    const existing = loadCachedTripWeather(tripId);
    const effectiveQuery = existing?.query?.trim() || defaultQuery;
    if (!effectiveQuery || !shouldAutoRefreshWeather(existing, effectiveQuery, tripStartDate, tripEndDate)) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    const useCustom = Boolean(existing?.query?.trim() && existing.query.trim() !== defaultQuery);
    fetchAndCacheTripWeather({
      tripId,
      destination,
      timezone,
      coordinates: useCustom ? undefined : coordinates,
      customQuery: useCustom ? existing?.query : undefined,
      signal: controller.signal,
    })
      .then((next) => {
        if (!cancelled && mountedRef.current) {
          setCache(next);
        }
      })
      .catch(() => {
        // Silent fallback on auto-refresh: never show error red text offline or on flaky Wi-Fi
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
      setLoading(false);
    };
  }, [tripId, destination, timezone, coordinates, defaultQuery, tripStartDate, tripEndDate]);

  const handleManualRefresh = async () => {
    if (loading) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      onNotify?.('当前处于离线模式，已保留本地天气缓存', 'default');
      return;
    }
    setLoading(true);
    try {
      const useCustom = Boolean(cache?.query?.trim() && cache.query.trim() !== defaultQuery);
      const next = await fetchAndCacheTripWeather({
        tripId,
        destination,
        timezone,
        coordinates: useCustom ? undefined : coordinates,
        customQuery: useCustom ? cache?.query : undefined,
      });
      if (mountedRef.current) {
        setCache(next);
        onNotify?.(`已更新「${next.resolvedName}」天气缓存`, 'success');
      }
    } catch {
      if (mountedRef.current) {
        onNotify?.('天气刷新超时，已保留当前离线缓存', 'default');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const openCitySheet = () => {
    setCityInput(cache?.query || defaultQuery || destination);
    setCityError('');
    setCitySheetOpen(true);
  };

  const handleSaveCustomCity = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cityInput.trim();
    if (!trimmed) {
      setCityError('请输入城市名（如 Kyoto 或 东京）');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setCityError('当前处于离线模式，请联网后再切换天气城市');
      return;
    }
    setCityError('');
    setLoading(true);
    try {
      const next = await fetchAndCacheTripWeather({
        tripId,
        destination,
        timezone,
        customQuery: trimmed,
      });
      if (mountedRef.current) {
        setCache(next);
        setCitySheetOpen(false);
        onNotify?.(`已切换天气城市为「${next.resolvedName}」`, 'success');
      }
    } catch (err) {
      if (mountedRef.current) {
        setCityError(
          err instanceof Error ? `${err.message}，可尝试英文城市名` : '未找到该城市，请换个名称重试'
        );
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleResetDefaultCity = async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setCityError('当前处于离线模式，请联网后再恢复默认城市');
      return;
    }
    setCityError('');
    setLoading(true);
    try {
      const next = await fetchAndCacheTripWeather({
        tripId,
        destination,
        timezone,
        coordinates,
      });
      if (mountedRef.current) {
        setCache(next);
        setCitySheetOpen(false);
        onNotify?.(`已恢复默认城市「${next.resolvedName}」`, 'success');
      }
    } catch {
      if (mountedRef.current) {
        setCityError('恢复默认城市失败，请稍后重试');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const forecast = cache?.days?.[dayDate] ?? null;
  const visual = forecast ? resolveWeatherVisual(forecast.weatherCode) : null;
  const WeatherIcon = visual ? WEATHER_ICON_MAP[visual.iconName] : CloudSun;
  const iconToneCls = visual ? WEATHER_ICON_COLOR[visual.iconName] : 'text-[var(--accent-text)]';
  const displayCity = cache?.resolvedName || defaultQuery || destination;
  const isCustomCity = Boolean(cache?.query && cache.query.trim() !== defaultQuery);

  // Rainy Plan B linkage analysis
  const rainyPlanState = useMemo(() => {
    if (!forecast || !visual) return null;
    const isWetDay = forecast.precipProbMax >= 50 || visual.isRainy;
    if (!isWetDay) return null;

    const activitiesWithAlts = dayActivities.filter(
      (a) => Array.isArray(a.alternatives) && a.alternatives.length > 0
    );
    if (activitiesWithAlts.length === 0) return null;

    const rainyMatches: RainyAlternativeMatch[] = [];
    for (const act of activitiesWithAlts) {
      const alts = act.alternatives ?? [];
      const rainAlt = alts.find(
        (alt) => RAIN_ALT_KEYWORD_RE.test(alt.label) || RAIN_ALT_KEYWORD_RE.test(alt.title)
      );
      if (rainAlt && act.activeAlternativeId !== rainAlt.id) {
        rainyMatches.push({ activityId: act.id, altId: rainAlt.id });
      }
    }

    return {
      precipProbMax: forecast.precipProbMax,
      rainyMatches,
      allAltCount: activitiesWithAlts.length,
      firstAltActivityId: activitiesWithAlts[0].id,
    };
  }, [forecast, visual, dayActivities]);

  const highPrecip = (forecast?.precipProbMax ?? 0) >= 50;

  return (
    <>
      <section
        id="day-weather-strip"
        aria-label="当日天气与晴雨备选联动"
        className="surface-card rounded-2xl overflow-hidden"
      >
        {forecast && visual ? (
          <div className="px-3.5 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] flex items-center justify-center shrink-0">
                <WeatherIcon className={`w-5 h-5 ${iconToneCls}`} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-sm font-bold text-[#14181F] dark:text-[#F3F4F6]">
                    {visual.label}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6]">
                    {forecast.tempMin}° / {forecast.tempMax}°
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                      highPrecip
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25'
                        : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <Droplets className="w-3 h-3 shrink-0" />
                    {forecast.precipProbMax}%
                  </span>
                </div>
                <div className="flex items-center gap-1 text-xs text-[#5B6472] dark:text-[#9CA3AF] -my-1.5">
                  <button
                    type="button"
                    onClick={openCitySheet}
                    className="min-h-[44px] inline-flex items-center gap-1 text-left font-medium text-[#14181F]/80 dark:text-[#D1D5DB] active:opacity-70 truncate max-w-[140px]"
                    title="点击修改天气查询城市"
                  >
                    <MapPin className="w-3 h-3 shrink-0 text-[var(--accent-text)]" />
                    <span className="truncate">{displayCity}</span>
                  </button>
                  <span aria-hidden="true">·</span>
                  <span className="truncate tabular-nums">
                    {!isOnline ? '离线缓存 ' : '离线缓存 '}
                    {formatWeatherCacheAge(cache!.fetchedAt)}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loading}
              aria-label="刷新天气缓存"
              className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center text-[#5B6472] dark:text-[#9CA3AF] active:bg-black/[0.05] dark:active:bg-white/[0.08] shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[var(--accent-text)]' : ''}`} />
            </button>
          </div>
        ) : !isOnline && !cache ? (
          <div className="px-3.5 py-1 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2 text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              <WifiOff className="w-4 h-4 shrink-0 opacity-75" />
              <span className="truncate">离线暂无天气缓存 · 联网后自动获取</span>
            </div>
            <button
              type="button"
              onClick={handleManualRefresh}
              aria-label="刷新天气缓存"
              className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center text-[#5B6472] dark:text-[#9CA3AF] shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="px-3.5 py-1 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 flex items-center gap-1.5 text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              <button
                type="button"
                onClick={openCitySheet}
                className="min-h-[44px] inline-flex items-center gap-1 font-semibold text-[#14181F] dark:text-[#E5E7EB] shrink-0 active:opacity-70"
                title="点击修改天气查询城市"
              >
                <CloudSun className="w-4 h-4 shrink-0 text-[var(--accent-text)]" />
                <span className="max-w-[96px] truncate">{displayCity}</span>
              </button>
              <span aria-hidden="true" className="shrink-0">
                ·
              </span>
              <span className="min-w-0 truncate">
                {cache?.currentTemp !== undefined ? (
                  <>
                    <span className="font-semibold text-[#14181F] dark:text-[#E5E7EB] tabular-nums">
                      当前实况 {cache.currentTemp}°
                    </span>
                    <span> · 临近出发 16 天内自动拉取逐日预报</span>
                  </>
                ) : (
                  '临近出发 16 天内自动拉取逐日预报'
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loading}
              aria-label="刷新天气缓存"
              className="min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center text-[#5B6472] dark:text-[#9CA3AF] active:bg-black/[0.05] dark:active:bg-white/[0.08] shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[var(--accent-text)]' : ''}`} />
            </button>
          </div>
        )}

        {/* Rainy Plan B Linkage Bar */}
        {rainyPlanState && (
          <div className="px-3.5 py-2 border-t border-black/[0.06] dark:border-white/[0.08] bg-sky-500/[0.06] dark:bg-sky-400/[0.08] flex items-center justify-between gap-2 flex-wrap">
            <div className="min-w-0 flex-1 flex items-center gap-1.5 text-xs text-sky-900 dark:text-sky-200">
              <Umbrella className="w-3.5 h-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
              <span className="leading-snug">
                {rainyPlanState.rainyMatches.length > 0 ? (
                  <>
                    降水概率 <strong className="tabular-nums">{rainyPlanState.precipProbMax}%</strong> ·
                    检测到 <strong className="tabular-nums">{rainyPlanState.rainyMatches.length}</strong>{' '}
                    个活动含雨天备选
                  </>
                ) : (
                  <>
                    降水概率 <strong className="tabular-nums">{rainyPlanState.precipProbMax}%</strong> ·
                    当日有 <strong className="tabular-nums">{rainyPlanState.allAltCount}</strong>{' '}
                    个活动含备选方案
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {rainyPlanState.rainyMatches.length > 0 ? (
                <>
                  <button
                    type="button"
                    id="weather-switch-rain-plan-btn"
                    onClick={() => onSwitchRainyAlternatives(rainyPlanState.rainyMatches)}
                    className="min-h-[44px] px-3 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold active:opacity-85"
                  >
                    一键切至雨天备选
                  </button>
                  <button
                    type="button"
                    onClick={() => onLocateActivity(rainyPlanState.rainyMatches[0].activityId)}
                    className="min-h-[44px] px-2.5 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB] active:opacity-80"
                  >
                    定位
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onLocateActivity(rainyPlanState.firstAltActivityId)}
                  className="min-h-[44px] px-3 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB] active:opacity-80"
                >
                  查看备选
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Lightweight City Override Sheet */}
      <BottomSheet
        open={citySheetOpen}
        onClose={() => setCitySheetOpen(false)}
        title="修改天气查询城市"
        subtitle="仅存本地天气缓存，不修改行程数据"
      >
        <form onSubmit={handleSaveCustomCity} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="weather-city-input"
              className="block text-xs font-semibold text-[#5B6472] dark:text-[#9CA3AF]"
            >
              城市名（支持中文或英文，如 Kyoto、Cancun、京都）
            </label>
            <input
              id="weather-city-input"
              type="text"
              value={cityInput}
              onChange={(e) => {
                setCityInput(e.target.value);
                if (cityError) setCityError('');
              }}
              placeholder="输入目的地城市名"
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.07] border border-black/[0.08] dark:border-white/[0.12] text-base text-[#14181F] dark:text-[#F3F4F6] placeholder:text-[#5B6472]/60 dark:placeholder:text-[#9CA3AF]/60 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            {cityError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{cityError}</p>
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            {isCustomCity && (
              <button
                type="button"
                disabled={loading}
                onClick={handleResetDefaultCity}
                className="min-h-[44px] px-3.5 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB] disabled:opacity-50"
              >
                恢复默认
              </button>
            )}
            <button
              type="submit"
              disabled={loading}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold disabled:opacity-60 flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  查询中...
                </>
              ) : (
                '查询并更新缓存'
              )}
            </button>
          </div>
        </form>
      </BottomSheet>
    </>
  );
};
