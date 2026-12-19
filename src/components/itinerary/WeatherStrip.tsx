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
import { resolveActivityView } from '../../lib/itinerary';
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
    const useCustom = Boolean(existing?.isCustomQuery && existing.query?.trim());
    const effectiveQuery = useCustom ? existing!.query.trim() : defaultQuery;
    if (
      !effectiveQuery ||
      !shouldAutoRefreshWeather(existing, effectiveQuery, tripStartDate, tripEndDate, timezone)
    ) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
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
      const useCustom = Boolean(cache?.isCustomQuery && cache.query?.trim());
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
      const isDefaultMatch =
        Boolean(defaultQuery.trim()) &&
        trimmed.toLowerCase() === defaultQuery.trim().toLowerCase();
      const next = await fetchAndCacheTripWeather({
        tripId,
        destination,
        timezone,
        coordinates: isDefaultMatch ? coordinates : undefined,
        customQuery: isDefaultMatch ? undefined : trimmed,
      });
      if (mountedRef.current) {
        setCache(next);
        setCitySheetOpen(false);
        onNotify?.(
          isDefaultMatch
            ? `已更新默认城市「${next.resolvedName}」天气缓存`
            : `已切换天气城市为「${next.resolvedName}」`,
          'success'
        );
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
  const isCustomCity = Boolean(
    cache?.isCustomQuery || (cache?.query && cache.query.trim() !== defaultQuery)
  );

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
      const activeView = resolveActivityView(act);
      // Skip if the currently active plan (primary or already-selected alternative) is already rain/indoor safe
      const activeIsRainSafe =
        RAIN_ALT_KEYWORD_RE.test(activeView.activeLabel) ||
        RAIN_ALT_KEYWORD_RE.test(activeView.title) ||
        Boolean(act.planLabel && !activeView.isUsingAlternative && RAIN_ALT_KEYWORD_RE.test(act.planLabel));
      if (activeIsRainSafe) continue;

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
  const cacheAgeText = cache ? formatWeatherCacheAge(cache.fetchedAt) : '';
  const cacheStatusLabel = cache
    ? isOnline
      ? `更新于 ${cacheAgeText}`
      : `离线缓存 · ${cacheAgeText}`
    : !isOnline
      ? '离线暂无缓存'
      : '等待联网获取';
  const sheetSubtitle = cache
    ? `${displayCity} · ${isOnline ? '上次更新' : '离线缓存'}：${cacheAgeText}`
    : '仅存本地天气缓存，不修改行程数据';

  return (
    <>
      {forecast && visual ? (
        <section
          id="day-weather-strip"
          aria-label="当日天气与晴雨备选联动"
          className="surface-card rounded-2xl overflow-hidden"
        >
          <div className="min-h-[44px] px-3 py-1 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <span
                className="w-8 h-8 rounded-lg bg-black/[0.04] dark:bg-white/[0.07] flex items-center justify-center shrink-0"
                title={visual.label}
              >
                <WeatherIcon className={`w-4 h-4 ${iconToneCls}`} />
              </span>
              <span className="text-sm font-bold tabular-nums text-[#14181F] dark:text-[#F3F4F6] whitespace-nowrap">
                {forecast.tempMin}°/{forecast.tempMax}°
              </span>
              <span
                className={`inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0 ${
                  highPrecip
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25'
                    : 'bg-black/[0.045] dark:bg-white/[0.08] text-[#5B6472] dark:text-[#9CA3AF]'
                }`}
              >
                <Droplets className="w-3 h-3 shrink-0" />
                {forecast.precipProbMax}%
              </span>
              {!isOnline && (
                <WifiOff
                  className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                  aria-label="离线缓存"
                />
              )}
            </div>

            <div className="shrink-0 flex items-center gap-0.5">
              <button
                type="button"
                onClick={openCitySheet}
                className="min-h-[44px] px-1.5 rounded-xl inline-flex items-center gap-1 text-xs font-medium text-[#14181F]/80 dark:text-[#D1D5DB] active:bg-black/[0.05] dark:active:bg-white/[0.08]"
                title="查看天气状态或修改查询城市"
              >
                <MapPin className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
                <span className="truncate max-w-[92px]">{displayCity}</span>
              </button>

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
          </div>

          {/* Rainy Plan B Linkage Bar */}
          {rainyPlanState && (
            <div className="px-3 py-2 border-t border-black/[0.06] dark:border-white/[0.08] bg-sky-500/[0.06] dark:bg-sky-400/[0.08] flex items-center justify-between gap-2 flex-wrap">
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
      ) : (
        <div
          id="day-weather-strip"
          aria-label="当日天气与城市设置"
          className="flex items-center"
        >
          <button
            type="button"
            onClick={openCitySheet}
            className="min-h-[44px] h-[44px] inline-flex items-center max-w-full active:scale-[0.98] transition-transform"
            title="查看天气说明或修改查询城市"
          >
            <span className="inline-flex items-center gap-1.5 max-w-full px-3 py-1.5 rounded-full bg-black/[0.04] dark:bg-white/[0.07] border border-black/[0.06] dark:border-white/[0.09] text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              {!isOnline && !cache ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0 opacity-80" />
              ) : (
                <CloudSun className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
              )}
              <span className="font-semibold text-[#14181F] dark:text-[#E5E7EB] truncate max-w-[110px]">
                {displayCity}
              </span>
              <span aria-hidden="true" className="opacity-60">
                ·
              </span>
              {!isOnline && !cache ? (
                <span className="truncate">离线无缓存</span>
              ) : cache?.currentTemp !== undefined ? (
                <span className="tabular-nums font-medium text-[#14181F] dark:text-[#E5E7EB] shrink-0">
                  {!isOnline ? '离线 · ' : ''}实况 {cache.currentTemp}°
                </span>
              ) : (
                <span className="truncate">16天内预报</span>
              )}
              {loading && (
                <RefreshCw className="w-3 h-3 shrink-0 animate-spin text-[var(--accent-text)]" />
              )}
            </span>
          </button>
        </div>
      )}

      {/* Weather Status & Lightweight City Override Sheet */}
      <BottomSheet
        open={citySheetOpen}
        onClose={() => setCitySheetOpen(false)}
        title="天气与查询城市"
        subtitle={sheetSubtitle}
      >
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-black/[0.035] dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              {forecast && visual ? (
                <div className="flex items-center gap-1.5 flex-wrap text-xs font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                  <WeatherIcon className={`w-4 h-4 shrink-0 ${iconToneCls}`} />
                  <span>{visual.label}</span>
                  <span className="tabular-nums">
                    {forecast.tempMin}°/{forecast.tempMax}°
                  </span>
                  <span className="text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                    · 降水 {forecast.precipProbMax}%
                  </span>
                </div>
              ) : !isOnline && !cache ? (
                <p className="text-xs font-medium text-[#14181F] dark:text-[#E5E7EB] flex items-center gap-1.5">
                  <WifiOff className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  离线暂无天气缓存 · 联网后自动获取
                </p>
              ) : (
                <p className="text-xs leading-snug text-[#14181F] dark:text-[#E5E7EB]">
                  {cache?.currentTemp !== undefined && (
                    <span className="font-semibold tabular-nums">当前实况 {cache.currentTemp}° · </span>
                  )}
                  临近出发 16 天内自动拉取逐日预报
                </p>
              )}
              <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] tabular-nums">
                {displayCity} · {cacheStatusLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loading}
              aria-label="立即刷新天气缓存"
              className="shrink-0 min-h-[44px] px-3 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] text-xs font-semibold text-[#14181F] dark:text-[#E5E7EB] inline-flex items-center gap-1.5 active:opacity-80 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[var(--accent-text)]' : ''}`} />
              刷新
            </button>
          </div>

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
        </div>
      </BottomSheet>
    </>
  );
};
