import React, { useEffect, useMemo, useState } from 'react';
import {
  BedDouble,
  Check,
  ExternalLink,
  MapPin,
  Navigation,
  Route,
  Utensils,
} from 'lucide-react';
import type { MapAppPreference, TripDay, VaultHotel } from '../../types/trip';
import { buildDirectionsUrl, buildMultiStopRouteUrl } from '../../lib/ios';
import { collectDayRouteStops } from '../../lib/itinerary';
import { BottomSheet } from '../ui/BottomSheet';

export interface DayRouteSheetProps {
  open: boolean;
  onClose: () => void;
  day: TripDay;
  dayHotel?: VaultHotel;
  mapApp: MapAppPreference;
}

export const DayRouteSheet: React.FC<DayRouteSheetProps> = ({
  open,
  onClose,
  day,
  dayHotel,
  mapApp,
}) => {
  const [includeHotelStart, setIncludeHotelStart] = useState(false);

  useEffect(() => {
    setIncludeHotelStart(false);
  }, [day.dayNumber]);

  const hasValidHotel = Boolean(dayHotel && (dayHotel.mapQuery || dayHotel.address)?.trim());

  const stops = useMemo(
    () => collectDayRouteStops(day, dayHotel, hasValidHotel && includeHotelStart),
    [day, dayHotel, hasValidHotel, includeHotelStart]
  );

  const multiStop = useMemo(
    () =>
      buildMultiStopRouteUrl(
        stops.map((s) => s.query),
        mapApp
      ),
    [stops, mapApp]
  );

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="今日全路线预览"
      subtitle={`Day ${day.dayNumber} · ${day.date} · 共 ${stops.length} 个定位站点`}
    >
      <div className="space-y-4">
        {/* Optional Hotel Starting Point Toggle */}
        {hasValidHotel && dayHotel && (
          <div className="p-3 rounded-2xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-teal-500/12 text-teal-700 dark:bg-teal-400/18 dark:text-teal-300 shrink-0 flex items-center justify-center">
                <BedDouble className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-[#14181F] dark:text-[#F3F4F6]">
                  从当晚酒店出发
                </p>
                <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] truncate">
                  {dayHotel.name}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeHotelStart}
              aria-label="从当晚酒店出发"
              onClick={() => setIncludeHotelStart((prev) => !prev)}
              className="shrink-0 min-w-[52px] min-h-[44px] flex items-center justify-end"
            >
              <span
                className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
                  includeHotelStart
                    ? 'bg-[var(--accent-btn)]'
                    : 'bg-black/15 dark:bg-white/20'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform ${
                    includeHotelStart ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          </div>
        )}

        {/* Ordered Stop List with Per-Leg Directions */}
        {stops.length < 2 ? (
          <div className="surface-card rounded-2xl p-6 text-center space-y-2">
            <Route className="w-6 h-6 mx-auto text-[#5B6472] dark:text-[#9CA3AF]" />
            <p className="text-sm font-semibold text-[#14181F] dark:text-[#F3F4F6]">
              当日可定位站点不足 2 个
            </p>
            <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF]">
              为至少 2 条活动填写地点或导航词后，即可一键串联今日全路线。
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            {stops.map((stop, idx) => {
              const nextStop = stops[idx + 1];
              return (
                <React.Fragment key={stop.id}>
                  <div
                    className={`p-3 rounded-2xl surface-card flex items-start gap-3 ${
                      stop.completed ? 'opacity-70' : ''
                    }`}
                  >
                    <span
                      className={`mt-0.5 w-7 h-7 rounded-full shrink-0 text-xs font-bold tabular-nums flex items-center justify-center ${
                        stop.isHotelStart
                          ? 'bg-teal-600 text-white dark:bg-teal-500'
                          : stop.completed
                            ? 'bg-emerald-600 text-white dark:bg-emerald-500'
                            : 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      }`}
                    >
                      {stop.completed ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : idx + 1}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold tabular-nums text-[var(--accent-text)]">
                          {stop.time}
                        </span>
                        {stop.isHotelStart && (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-teal-500/12 text-teal-700 dark:text-teal-300">
                            酒店起点
                          </span>
                        )}
                        {stop.isMeal && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-orange-500/12 text-orange-700 dark:bg-orange-400/18 dark:text-orange-300">
                            <Utensils className="w-3 h-3 shrink-0" />
                            {stop.mealLabel || '餐饮'}
                          </span>
                        )}
                        {stop.completed && (
                          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                            已完成
                          </span>
                        )}
                        {stop.isUsingAlternative && stop.activeLabel && (
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)]">
                            {stop.activeLabel}
                          </span>
                        )}
                      </div>
                      <p
                        className={`text-[14px] font-semibold leading-snug text-[#14181F] dark:text-[#F3F4F6] ${
                          stop.completed ? 'line-through' : ''
                        }`}
                      >
                        {stop.title}
                      </p>
                      <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 shrink-0 opacity-75" />
                        <span className="truncate">{stop.query}</span>
                      </p>
                    </div>
                  </div>

                  {nextStop && (
                    <div className="flex items-center justify-between gap-2 pl-6 pr-1">
                      <div
                        aria-hidden="true"
                        className="h-7 border-l-2 border-dashed border-black/15 dark:border-white/20"
                      />
                      <a
                        href={buildDirectionsUrl(stop.query, nextStop.query, mapApp)}
                        target={mapApp === 'google' ? '_blank' : undefined}
                        rel="noopener noreferrer"
                        aria-label={`导航第 ${idx + 1} 站到第 ${idx + 2} 站`}
                        className="min-h-[44px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/25 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-transform"
                      >
                        <Navigation className="w-3.5 h-3.5 shrink-0" />
                        导航此段
                      </a>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        )}

        {/* Primary Multi-Stop Route CTA */}
        {multiStop && (
          <div className="pt-2 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2">
            <a
              href={multiStop.url}
              target={multiStop.forcedGoogle || mapApp === 'google' ? '_blank' : undefined}
              rel="noopener noreferrer"
              className="w-full min-h-[48px] px-4 rounded-2xl bg-[var(--accent-btn)] text-white text-sm font-semibold shadow-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-transform"
            >
              <Route className="w-4 h-4 shrink-0" />
              <span>在地图中打开今日全路线（{multiStop.stopCount} 站）</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-90" />
            </a>
            {(multiStop.forcedGoogle || multiStop.truncatedCount > 0) && (
              <div className="space-y-0.5 text-center text-xs text-[#5B6472] dark:text-[#9CA3AF]">
                {multiStop.forcedGoogle && <p>多站点路线将使用 Google 地图打开</p>}
                {multiStop.truncatedCount > 0 && (
                  <p>
                    已串联前 {multiStop.stopCount} 站（另有 {multiStop.truncatedCount}{' '}
                    站可按上方分段按钮导航）
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
