import type { VaultFlight } from '../types/trip';

export interface ZonedNowParts {
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:mm
  weekdayShort: string;
  minutesOfDay: number;
  offsetMinutes: number;
}

export interface DualTimezoneSnapshot {
  dest: ZonedNowParts;
  home: ZonedNowParts | null;
  hasDiff: boolean;
  diffHoursLabel: string;
  homeDayDeltaLabel: string;
}

export type CountdownTone = 'normal' | 'soon' | 'live' | 'passed';

export interface ActivityCountdown {
  label: string;
  tone: CountdownTone;
}

export interface NextUpActivityCandidate {
  id: string;
  time: string;
  endTime?: string;
  completed?: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}


function parseDateStrToUtcMs(dateStr: string): number | null {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  return Date.UTC(year, month - 1, day);
}

function formatOffsetDiffHours(diffMinutes: number): string {
  const sign = diffMinutes > 0 ? '+' : '-';
  const absHours = Math.abs(diffMinutes) / 60;
  const formatted = Number(absHours.toFixed(2)).toString();
  return `${sign}${formatted}h`;
}

export function getZonedNowParts(
  timezone: string,
  now: Date = new Date()
): ZonedNowParts | null {
  const tz = timezone?.trim();
  if (!tz) return null;
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;

  try {
    const partsFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });

    const parts = partsFormatter.formatToParts(now);
    const getNum = (type: Intl.DateTimeFormatPartTypes): number => {
      const found = parts.find((p) => p.type === type)?.value;
      return found ? Number.parseInt(found, 10) : Number.NaN;
    };

    const year = getNum('year');
    const month = getNum('month');
    const day = getNum('day');
    let hour = getNum('hour');
    const minute = getNum('minute');
    const second = getNum('second');

    if (
      !Number.isFinite(year) ||
      !Number.isFinite(month) ||
      !Number.isFinite(day) ||
      !Number.isFinite(hour) ||
      !Number.isFinite(minute) ||
      !Number.isFinite(second)
    ) {
      return null;
    }

    // Some older JS runtimes may emit 24 for midnight even with h23
    if (hour === 24) hour = 0;

    const zonedAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
    const actualUtcMs = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds()
    );
    const offsetMinutes = Math.round((zonedAsUtcMs - actualUtcMs) / 60000);

    const weekdayShort = new Intl.DateTimeFormat('zh-CN', {
      timeZone: tz,
      weekday: 'short',
    }).format(now);

    return {
      dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
      timeStr: `${pad2(hour)}:${pad2(minute)}`,
      weekdayShort,
      minutesOfDay: hour * 60 + minute,
      offsetMinutes,
    };
  } catch {
    return null;
  }
}

export function getDualTimezoneSnapshot(
  destTz?: string,
  homeTz?: string,
  now: Date = new Date()
): DualTimezoneSnapshot | null {
  if (!destTz) return null;
  const dest = getZonedNowParts(destTz, now);
  if (!dest) return null;

  const home = homeTz ? getZonedNowParts(homeTz, now) : null;
  if (!home || home.offsetMinutes === dest.offsetMinutes) {
    return {
      dest,
      home,
      hasDiff: false,
      diffHoursLabel: '',
      homeDayDeltaLabel: '',
    };
  }

  const diffMinutes = home.offsetMinutes - dest.offsetMinutes;
  const diffHoursLabel = formatOffsetDiffHours(diffMinutes);

  let homeDayDeltaLabel = '';
  const destDayMs = parseDateStrToUtcMs(dest.dateStr);
  const homeDayMs = parseDateStrToUtcMs(home.dateStr);
  if (destDayMs !== null && homeDayMs !== null) {
    const deltaDays = Math.round((homeDayMs - destDayMs) / 86400000);
    if (deltaDays < 0) {
      homeDayDeltaLabel = `${deltaDays}天`;
    } else if (deltaDays > 0) {
      homeDayDeltaLabel = `+${deltaDays}天`;
    }
  }

  return {
    dest,
    home,
    hasDiff: true,
    diffHoursLabel,
    homeDayDeltaLabel,
  };
}

function getEffectiveEndMinutes(startMin: number, rawEndMin: number | null): number | null {
  if (rawEndMin === null) return null;
  return rawEndMin < startMin ? rawEndMin + 1440 : rawEndMin;
}

function getRelativeDayDelta(dayDate: string, zonedDateStr: string): number | null {
  if (zonedDateStr === dayDate) return 0;
  const dayMs = parseDateStrToUtcMs(dayDate);
  const nowMs = parseDateStrToUtcMs(zonedDateStr);
  if (dayMs === null || nowMs === null) return null;
  return Math.round((nowMs - dayMs) / 86400000);
}

export function getNextActivityCountdown(
  dayDate: string,
  activityTime: string,
  activityEndTime: string | undefined,
  destTz?: string,
  now: Date = new Date()
): ActivityCountdown | null {
  if (!destTz) return null;
  const zonedNow = getZonedNowParts(destTz, now);
  if (!zonedNow) return null;

  const dayDelta = getRelativeDayDelta(dayDate, zonedNow.dateStr);
  if (dayDelta !== 0 && dayDelta !== 1) return null;

  const startMin = parseFlexibleTimeMinutes(activityTime);
  if (startMin === null) return null;

  const rawEndMin = parseFlexibleTimeMinutes(activityEndTime);
  const effectiveEndMin = getEffectiveEndMinutes(startMin, rawEndMin);
  const spansMidnight = rawEndMin !== null && rawEndMin < startMin;

  // On the following calendar day (e.g. 00:30 after a 23:30-01:00 activity),
  // only midnight-spanning activities still in progress apply.
  if (dayDelta === 1) {
    const shiftedNowMin = zonedNow.minutesOfDay + 1440;
    if (spansMidnight && effectiveEndMin !== null && shiftedNowMin <= effectiveEndMin) {
      return { label: '进行中', tone: 'live' };
    }
    return null;
  }

  const nowMin = zonedNow.minutesOfDay;
  const diffMin = startMin - nowMin;

  if (diffMin > 480) {
    return { label: `${Math.round(diffMin / 60)} 小时后`, tone: 'normal' };
  }
  if (diffMin > 60) {
    const hours = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return {
      label: `${hours}小时${mins > 0 ? `${mins}分` : ''}后`,
      tone: 'normal',
    };
  }
  if (diffMin >= 1) {
    return {
      label: `${diffMin} 分钟后`,
      tone: diffMin <= 30 ? 'soon' : 'normal',
    };
  }

  if (effectiveEndMin !== null && nowMin <= effectiveEndMin) {
    return { label: '进行中', tone: 'live' };
  }

  return { label: '已到点', tone: 'passed' };
}

export function findNextUpActivityId(
  dayDate: string,
  activities: ReadonlyArray<NextUpActivityCandidate>,
  destTz?: string,
  now: Date = new Date()
): string | null {
  if (!destTz || !dayDate || activities.length === 0) return null;
  const zonedNow = getZonedNowParts(destTz, now);
  if (!zonedNow) return null;

  const dayDelta = getRelativeDayDelta(dayDate, zonedNow.dateStr);
  if (dayDelta !== 0 && dayDelta !== 1) return null;

  const incomplete = activities.filter((a) => a.completed !== true);
  if (incomplete.length === 0) return null;

  if (dayDelta === 1) {
    const shiftedNowMin = zonedNow.minutesOfDay + 1440;
    for (const act of incomplete) {
      const startMin = parseFlexibleTimeMinutes(act.time);
      const rawEndMin = parseFlexibleTimeMinutes(act.endTime);
      if (startMin !== null && rawEndMin !== null && rawEndMin < startMin) {
        const effectiveEndMin = rawEndMin + 1440;
        if (startMin <= shiftedNowMin && shiftedNowMin <= effectiveEndMin) {
          return act.id;
        }
      }
    }
    return null;
  }

  const nowMin = zonedNow.minutesOfDay;

  // 1. Prefer an activity currently in progress (startMin <= nowMin <= effectiveEndMin)
  for (const act of incomplete) {
    const startMin = parseFlexibleTimeMinutes(act.time);
    const rawEndMin = parseFlexibleTimeMinutes(act.endTime);
    const effectiveEndMin = startMin !== null ? getEffectiveEndMinutes(startMin, rawEndMin) : null;
    if (startMin !== null && effectiveEndMin !== null && startMin <= nowMin && nowMin <= effectiveEndMin) {
      return act.id;
    }
  }

  // 2. Next, prefer the nearest upcoming activity (startMin >= nowMin);
  //    only fall back to an open-ended activity started within the past 30 min when no
  //    upcoming activity is imminent (within 30 min), and pick the most recently started one.
  let upcomingId: string | null = null;
  let upcomingStartMin = Number.POSITIVE_INFINITY;
  let recentOpenId: string | null = null;
  let recentOpenStartMin = Number.NEGATIVE_INFINITY;

  for (const act of incomplete) {
    const startMin = parseFlexibleTimeMinutes(act.time);
    if (startMin === null) continue;
    const endMin = parseFlexibleTimeMinutes(act.endTime);

    if (startMin >= nowMin) {
      if (startMin < upcomingStartMin) {
        upcomingStartMin = startMin;
        upcomingId = act.id;
      }
    } else if (endMin === null && nowMin - startMin <= 30) {
      if (startMin > recentOpenStartMin) {
        recentOpenStartMin = startMin;
        recentOpenId = act.id;
      }
    }
  }

  if (upcomingId && upcomingStartMin - nowMin <= 30) {
    return upcomingId;
  }
  if (recentOpenId) {
    return recentOpenId;
  }
  return upcomingId;
}

export interface FlightLayoverInfo {
  airport: string;
  minutes: number;
  label: string;
  isTight: boolean;
}

export function parseFlexibleTimeMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const match = timeStr.match(/(\d{1,2}):(\d{2})(?:\s*([AaPp][Mm]))?/);
  if (!match) return null;
  let hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const meridiem = match[3]?.toUpperCase();

  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (minute < 0 || minute > 59) return null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM') {
      hour = hour === 12 ? 0 : hour;
    } else {
      hour = hour === 12 ? 12 : hour + 12;
    }
  } else {
    if (hour === 24 && minute === 0) {
      return 24 * 60;
    }
    if (hour < 0 || hour > 23) return null;
  }

  return hour * 60 + minute;
}

function parseExplicitNextDayOffset(timeStr?: string): number {
  if (!timeStr) return 0;
  const match = timeStr.match(/\+\s*(\d+)\b/);
  if (!match) return 0;
  const days = Number.parseInt(match[1], 10);
  return Number.isFinite(days) && days > 0 && days <= 2 ? days : 0;
}

export function computeFlightLayover(
  prev: VaultFlight,
  next: VaultFlight
): FlightLayoverInfo | null {
  const prevDate = prev.date?.trim();
  const nextDate = next.date?.trim();
  if (!prevDate || !nextDate) return null;

  const dayDiff = getRelativeDayDelta(prevDate, nextDate);
  if (dayDiff === null || dayDiff < 0 || dayDiff > 2) return null;

  const prevTo = prev.toAirport?.trim().toUpperCase();
  const nextFrom = next.fromAirport?.trim().toUpperCase();
  if (!prevTo || !nextFrom || prevTo !== nextFrom) return null;

  const arriveMin = parseFlexibleTimeMinutes(prev.arriveTime);
  const departMin = parseFlexibleTimeMinutes(next.departTime);
  if (arriveMin === null || departMin === null) return null;

  const explicitArriveDayOffset = parseExplicitNextDayOffset(prev.arriveTime);
  const explicitDepartDayOffset = parseExplicitNextDayOffset(next.departTime);
  let arriveAbsoluteMin = explicitArriveDayOffset * 1440 + arriveMin;
  const departAbsoluteMin = (dayDiff + explicitDepartDayOffset) * 1440 + departMin;

  let diff = departAbsoluteMin - arriveAbsoluteMin;
  // Handle implicit overnight arrival (e.g. depart 22:30, arrive 00:40 without "+1" marker, next leg on nextDate)
  if (
    explicitArriveDayOffset === 0 &&
    dayDiff === 1 &&
    diff > 18 * 60
  ) {
    const prevDepartMin = parseFlexibleTimeMinutes(prev.departTime);
    if (prevDepartMin !== null && arriveMin < prevDepartMin) {
      arriveAbsoluteMin += 1440;
      diff = departAbsoluteMin - arriveAbsoluteMin;
    }
  }

  if (diff <= 0 || diff > 18 * 60) return null;

  const hours = Math.floor(diff / 60);
  const mins = diff % 60;
  let label: string;
  if (hours === 0) {
    label = `${mins} 分钟`;
  } else if (mins === 0) {
    label = `${hours} 小时`;
  } else {
    label = `${hours} 小时 ${mins} 分`;
  }

  return {
    airport: prevTo,
    minutes: diff,
    label,
    isTight: diff < 90,
  };
}
