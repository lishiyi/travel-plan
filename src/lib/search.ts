import type {
  DailyCarryGroup,
  MealType,
  Trip,
  VaultBooking,
  VaultDocument,
  VaultFlight,
} from '../types/trip';

export type SearchCategory =
  | 'vault'
  | 'itinerary'
  | 'meal'
  | 'checklist'
  | 'guide'
  | 'phrase'
  | 'journal';

export type SearchQuickFilter =
  | 'all'
  | 'codes'
  | 'vault'
  | 'itinerary'
  | 'checklist'
  | 'guide';

export type SearchTarget =
  | {
      tab: 'itinerary';
      dayNumber: number;
      section: 'activities' | 'carry' | 'meals' | 'journal' | 'wishlist';
      itemId?: string;
      alternativeId?: string;
    }
  | {
      tab: 'vault';
      subFilter: 'flights' | 'hotels' | 'bookings' | 'documents';
      itemId: string;
      openViewer?: boolean;
    }
  | {
      tab: 'checklists';
      subTab: 'preTrip' | 'packing';
      itemId?: string;
    }
  | {
      tab: 'tools';
      subTab: 'guide';
      section: 'tips' | 'phrases' | 'emergency';
      itemId?: string;
      openFullscreen?: boolean;
    };

export interface SearchResultItem {
  id: string;
  category: SearchCategory;
  groupLabel: string;
  title: string;
  subtitle?: string;
  snippet?: string;
  badge?: string;
  confirmationCode?: string;
  hasBlobImage?: boolean;
  score: number;
  target: SearchTarget;
}

const MAX_SEARCH_RESULTS = 60;

const FLIGHT_DIR_LABEL: Record<VaultFlight['direction'], string> = {
  outbound: '去程',
  inbound: '返程',
  connecting: '转机',
};

const BOOKING_TYPE_LABEL: Record<VaultBooking['type'], string> = {
  transfer: '接送',
  tour: '参团',
  ticket: '门票',
  car: '租车',
  other: '预订',
};

const DOC_CATEGORY_LABEL: Record<VaultDocument['category'], string> = {
  qr: '二维码',
  boarding: '登机牌',
  voucher: '电子凭证',
  insurance: '保单',
  other: '其他文档',
};

const MEAL_TYPE_LABEL: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '甜点/加餐',
};

const CARRY_GROUP_LABEL: Record<DailyCarryGroup, string> = {
  verify: '核销必带',
  wear: '穿着',
  bag: '随身包',
  optional: '选带',
};

const CATEGORY_BASE_SCORE: Record<SearchCategory, number> = {
  vault: 20,
  itinerary: 16,
  phrase: 14,
  meal: 12,
  checklist: 10,
  guide: 8,
  journal: 6,
};

interface SearchableFields {
  codeFields?: Array<string | undefined>;
  titleFields: Array<string | undefined>;
  bodyFields?: Array<string | undefined>;
}

function normalizeText(value?: string): string {
  return (value ?? '').trim().toLowerCase();
}

function tokenizeQuery(rawQuery: string): string[] {
  return rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function truncateSnippet(text: string, maxLen = 88): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

function pickBestSnippet(
  candidates: Array<string | undefined>,
  tokens: string[],
  fallback?: string
): string | undefined {
  const cleanCandidates = candidates
    .map((c) => c?.trim())
    .filter((c): c is string => Boolean(c));

  if (tokens.length > 0) {
    const matched = cleanCandidates.find((text) => {
      const lower = text.toLowerCase();
      return tokens.some((tok) => lower.includes(tok));
    });
    if (matched) return truncateSnippet(matched);
  }

  if (fallback?.trim()) return truncateSnippet(fallback);
  if (cleanCandidates.length > 0) return truncateSnippet(cleanCandidates[0]);
  return undefined;
}

function scoreMatch(
  tokens: string[],
  fields: SearchableFields,
  category: SearchCategory,
  extraBonus = 0
): number | null {
  const codeNorms = (fields.codeFields ?? []).map(normalizeText).filter(Boolean);
  const titleNorms = fields.titleFields.map(normalizeText).filter(Boolean);
  const bodyNorms = (fields.bodyFields ?? []).map(normalizeText).filter(Boolean);
  const allCombined = [...codeNorms, ...titleNorms, ...bodyNorms].join(' ');

  if (!allCombined) return null;

  // AND semantics: every token must appear somewhere in the item's searchable fields
  for (const tok of tokens) {
    if (!allCombined.includes(tok)) {
      return null;
    }
  }

  let score = CATEGORY_BASE_SCORE[category] + extraBonus;
  const joinedQuery = tokens.join(' ');

  for (const code of codeNorms) {
    if (code === joinedQuery) {
      score += 140;
      break;
    }
    if (tokens.some((tok) => code === tok)) {
      score += 120;
      break;
    }
    if (code.startsWith(joinedQuery) || tokens.some((tok) => code.startsWith(tok))) {
      score += 95;
      break;
    }
    if (tokens.some((tok) => code.includes(tok))) {
      score += 70;
      break;
    }
  }

  for (const title of titleNorms) {
    if (title === joinedQuery) {
      score += 80;
      break;
    }
    if (title.startsWith(joinedQuery)) {
      score += 62;
      break;
    }
    if (tokens.every((tok) => title.includes(tok))) {
      score += 50;
      break;
    }
    if (tokens.some((tok) => title.includes(tok))) {
      score += 32;
      break;
    }
  }

  // Reward body hits lightly so richer matches rank above sparse ones
  let bodyHits = 0;
  for (const tok of tokens) {
    if (bodyNorms.some((b) => b.includes(tok))) {
      bodyHits += 1;
    }
  }
  score += Math.min(bodyHits * 8, 24);

  return score;
}

function matchesQuickFilter(item: SearchResultItem, filter: SearchQuickFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'codes':
      return Boolean(item.confirmationCode?.trim());
    case 'vault':
      return item.category === 'vault';
    case 'itinerary':
      return (
        item.category === 'itinerary' ||
        item.category === 'meal' ||
        item.category === 'journal'
      );
    case 'checklist':
      return item.category === 'checklist';
    case 'guide':
      return item.category === 'guide' || item.category === 'phrase';
  }
}

function buildEmptyQueryResults(
  trip: Trip,
  quickFilter: SearchQuickFilter
): SearchResultItem[] {
  if (quickFilter === 'all') return [];

  const results: SearchResultItem[] = [];

  if (quickFilter === 'codes') {
    for (const flt of trip.vault.flights) {
      if (!flt.confirmationCode?.trim()) continue;
      results.push({
        id: `vault-flt-${flt.id}`,
        category: 'vault',
        groupLabel: '航班与住宿确认码',
        title: `${flt.flightNumber}${flt.airline ? ` · ${flt.airline}` : ''}`,
        subtitle: `${flt.fromAirport} → ${flt.toAirport} · ${flt.date} ${flt.departTime}`,
        badge: FLIGHT_DIR_LABEL[flt.direction],
        confirmationCode: flt.confirmationCode,
        score: 120,
        target: { tab: 'vault', subFilter: 'flights', itemId: flt.id },
      });
    }

    for (const hotel of trip.vault.hotels) {
      if (!hotel.confirmationCode?.trim()) continue;
      results.push({
        id: `vault-hotel-${hotel.id}`,
        category: 'vault',
        groupLabel: '航班与住宿确认码',
        title: hotel.name,
        subtitle: `${hotel.checkIn} 至 ${hotel.checkOut} · ${hotel.nights} 晚`,
        badge: '酒店',
        confirmationCode: hotel.confirmationCode,
        score: 115,
        target: { tab: 'vault', subFilter: 'hotels', itemId: hotel.id },
      });
    }

    for (const bk of trip.vault.bookings) {
      if (!bk.confirmationCode?.trim()) continue;
      results.push({
        id: `vault-bk-${bk.id}`,
        category: 'vault',
        groupLabel: '交通与门票确认码',
        title: bk.title,
        subtitle: `${bk.date}${bk.time ? ` ${bk.time}` : ''}${bk.pickupPoint ? ` · ${bk.pickupPoint}` : ''}`,
        badge: BOOKING_TYPE_LABEL[bk.type],
        confirmationCode: bk.confirmationCode,
        score: 110,
        target: { tab: 'vault', subFilter: 'bookings', itemId: bk.id },
      });
    }

    for (const day of trip.days) {
      for (const act of day.activities) {
        if (act.confirmationCode?.trim()) {
          results.push({
            id: `act-${day.dayNumber}-${act.id}`,
            category: 'itinerary',
            groupLabel: '行程与餐饮确认码',
            title: act.title,
            subtitle: `Day ${day.dayNumber} · ${act.time}${act.location ? ` · ${act.location}` : ''}`,
            confirmationCode: act.confirmationCode,
            score: 95 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'activities',
              itemId: act.id,
            },
          });
        }

        for (const alt of act.alternatives ?? []) {
          if (!alt.confirmationCode?.trim()) continue;
          results.push({
            id: `act-alt-${day.dayNumber}-${act.id}-${alt.id}`,
            category: 'itinerary',
            groupLabel: '行程与餐饮确认码',
            title: alt.title,
            subtitle: `Day ${day.dayNumber} · ${act.time} · 备选：${alt.label}`,
            badge: '备选方案',
            confirmationCode: alt.confirmationCode,
            score: 90 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'activities',
              itemId: act.id,
              alternativeId: alt.id,
            },
          });
        }
      }

      for (const meal of day.meals) {
        if (meal.confirmationCode?.trim()) {
          results.push({
            id: `meal-${day.dayNumber}-${meal.id}`,
            category: 'meal',
            groupLabel: '行程与餐饮确认码',
            title: meal.title,
            subtitle: `Day ${day.dayNumber} · ${MEAL_TYPE_LABEL[meal.type]}${meal.time ? ` ${meal.time}` : ''}`,
            badge: '餐饮预订',
            confirmationCode: meal.confirmationCode,
            score: 92 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'meals',
              itemId: meal.id,
            },
          });
        }

        for (const [optIdx, opt] of (meal.options ?? []).entries()) {
          if (!opt.confirmationCode?.trim()) continue;
          results.push({
            id: `meal-opt-${day.dayNumber}-${meal.id}-${optIdx}`,
            category: 'meal',
            groupLabel: '行程与餐饮确认码',
            title: opt.name,
            subtitle: `Day ${day.dayNumber} · ${MEAL_TYPE_LABEL[meal.type]}${meal.time ? ` ${meal.time}` : ''} · 备选餐厅`,
            badge: '备选预订',
            confirmationCode: opt.confirmationCode,
            score: 88 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'meals',
              itemId: meal.id,
            },
          });
        }
      }
    }

    return results.slice(0, MAX_SEARCH_RESULTS);
  }

  if (quickFilter === 'vault') {
    for (const doc of trip.vault.documents) {
      if (!doc.blobKey) continue;
      results.push({
        id: `vault-doc-${doc.id}`,
        category: 'vault',
        groupLabel: '离线原图与二维码',
        title: doc.title,
        subtitle: `${DOC_CATEGORY_LABEL[doc.category]} · 无网可亮码`,
        snippet: doc.note ? truncateSnippet(doc.note) : undefined,
        badge: '离线原图',
        hasBlobImage: true,
        score: 130,
        target: {
          tab: 'vault',
          subFilter: 'documents',
          itemId: doc.id,
          openViewer: true,
        },
      });
    }

    for (const flt of trip.vault.flights) {
      results.push({
        id: `vault-flt-${flt.id}`,
        category: 'vault',
        groupLabel: '航班与酒店核心卡',
        title: `${flt.flightNumber}${flt.airline ? ` · ${flt.airline}` : ''}`,
        subtitle: `${flt.fromAirport} → ${flt.toAirport} · ${flt.date} ${flt.departTime}${flt.terminal ? ` · ${flt.terminal}` : ''}`,
        badge: FLIGHT_DIR_LABEL[flt.direction],
        confirmationCode: flt.confirmationCode || undefined,
        score: 110,
        target: { tab: 'vault', subFilter: 'flights', itemId: flt.id },
      });
    }

    for (const hotel of trip.vault.hotels) {
      results.push({
        id: `vault-hotel-${hotel.id}`,
        category: 'vault',
        groupLabel: '航班与酒店核心卡',
        title: hotel.name,
        subtitle: `${hotel.checkIn} 至 ${hotel.checkOut} · ${hotel.nights} 晚${hotel.roomType ? ` · ${hotel.roomType}` : ''}`,
        badge: '酒店',
        confirmationCode: hotel.confirmationCode || undefined,
        score: 105,
        target: { tab: 'vault', subFilter: 'hotels', itemId: hotel.id },
      });
    }

    return results.slice(0, MAX_SEARCH_RESULTS);
  }

  if (quickFilter === 'itinerary') {
    for (const day of trip.days) {
      for (const act of day.activities) {
        const altCount = act.alternatives?.length ?? 0;
        if (altCount > 0) {
          results.push({
            id: `act-${day.dayNumber}-${act.id}`,
            category: 'itinerary',
            groupLabel: '含备选方案的活动',
            title: act.title,
            subtitle: `Day ${day.dayNumber} · ${act.time}${act.location ? ` · ${act.location}` : ''}`,
            snippet: `备选：${act.alternatives!.map((a) => a.label).join(' / ')}`,
            badge: `${altCount} 个备选`,
            confirmationCode: act.confirmationCode || undefined,
            score: 120 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'activities',
              itemId: act.id,
            },
          });

          for (const alt of act.alternatives!) {
            results.push({
              id: `act-alt-${day.dayNumber}-${act.id}-${alt.id}`,
              category: 'itinerary',
              groupLabel: '含备选方案的活动',
              title: alt.title,
              subtitle: `Day ${day.dayNumber} · ${act.time} · 备选：${alt.label}`,
              snippet: truncateSnippet(alt.summary),
              badge: act.activeAlternativeId === alt.id ? '当前启用' : '备选方案',
              confirmationCode: alt.confirmationCode || undefined,
              score: 118 - day.dayNumber,
              target: {
                tab: 'itinerary',
                dayNumber: day.dayNumber,
                section: 'activities',
                itemId: act.id,
                alternativeId: alt.id,
              },
            });
          }
        } else if (
          !act.completed &&
          (act.bookingStatus === 'confirmed' ||
            act.bookingStatus === 'pending' ||
            Boolean(act.confirmationCode?.trim()))
        ) {
          results.push({
            id: `act-${day.dayNumber}-${act.id}`,
            category: 'itinerary',
            groupLabel: '未完成重要行程',
            title: act.title,
            subtitle: `Day ${day.dayNumber} · ${act.time}${act.location ? ` · ${act.location}` : ''}`,
            snippet: truncateSnippet(act.summary),
            badge: act.bookingStatus === 'pending' ? '待确认' : '已预订',
            confirmationCode: act.confirmationCode || undefined,
            score: 90 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'activities',
              itemId: act.id,
            },
          });
        }
      }
    }

    const firstDayNumber = trip.days[0]?.dayNumber ?? 1;
    for (const wish of trip.wishlist ?? []) {
      results.push({
        id: `wishlist-${wish.id}`,
        category: 'itinerary',
        groupLabel: '待定灵感池',
        title: wish.title,
        subtitle: [wish.area, wish.location, wish.costNote].filter(Boolean).join(' · ') || '未排期灵感',
        snippet: wish.summary
          ? truncateSnippet(wish.summary)
          : wish.note
            ? truncateSnippet(wish.note)
            : undefined,
        badge: wish.area?.trim() || '待定灵感',
        score: 70,
        target: {
          tab: 'itinerary',
          dayNumber: firstDayNumber,
          section: 'wishlist',
          itemId: wish.id,
        },
      });
    }

    return results.slice(0, MAX_SEARCH_RESULTS);
  }

  if (quickFilter === 'checklist') {
    for (const sec of trip.checklists.preTrip) {
      for (const item of sec.items) {
        if (item.priority === 'critical' && !item.checked) {
          results.push({
            id: `chk-pretrip-${item.id}`,
            category: 'checklist',
            groupLabel: '未完成重要行前待办',
            title: item.text,
            subtitle: `行前待办 · ${sec.title}`,
            snippet: item.note ? truncateSnippet(item.note) : undefined,
            badge: '重要',
            score: 120,
            target: { tab: 'checklists', subTab: 'preTrip', itemId: item.id },
          });
        }
      }
    }

    for (const sec of trip.checklists.packing) {
      for (const item of sec.items) {
        if (item.priority === 'critical' && !item.checked) {
          results.push({
            id: `chk-packing-${item.id}`,
            category: 'checklist',
            groupLabel: '未完成必带打包项',
            title: item.text,
            subtitle: `打包清单 · ${sec.title}`,
            snippet: item.note ? truncateSnippet(item.note) : undefined,
            badge: '必带',
            score: 112,
            target: { tab: 'checklists', subTab: 'packing', itemId: item.id },
          });
        }
      }
    }

    for (const day of trip.days) {
      for (const carry of day.dailyCarry) {
        if (carry.group === 'verify' && !carry.checked) {
          results.push({
            id: `carry-${day.dayNumber}-${carry.id}`,
            category: 'checklist',
            groupLabel: '当日核销必带项',
            title: carry.text,
            subtitle: `Day ${day.dayNumber} 随身包 · ${CARRY_GROUP_LABEL[carry.group]}`,
            snippet: carry.note ? truncateSnippet(carry.note) : undefined,
            badge: '核销必带',
            score: 105 - day.dayNumber,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'carry',
              itemId: carry.id,
            },
          });
        }
      }
    }

    return results.slice(0, MAX_SEARCH_RESULTS);
  }

  if (quickFilter === 'guide') {
    for (const card of trip.guide.phraseCards) {
      if (!card.urgent) continue;
      results.push({
        id: `phrase-${card.id}`,
        category: 'phrase',
        groupLabel: '紧急大字沟通卡',
        title: card.label,
        subtitle: card.localText,
        snippet: card.translation,
        badge: '紧急大字卡',
        score: 125,
        target: {
          tab: 'tools',
          subTab: 'guide',
          section: 'phrases',
          itemId: card.id,
          openFullscreen: true,
        },
      });
    }

    for (const tip of trip.guide.tips) {
      if (tip.priority !== 'critical') continue;
      results.push({
        id: `tip-${tip.id}`,
        category: 'guide',
        groupLabel: '必看避坑锦囊',
        title: tip.title,
        subtitle: `避坑锦囊 · ${tip.points.length} 条要点`,
        snippet: tip.points[0] ? truncateSnippet(tip.points[0]) : undefined,
        badge: '必看',
        score: 110,
        target: {
          tab: 'tools',
          subTab: 'guide',
          section: 'tips',
          itemId: tip.id,
        },
      });
    }

    return results.slice(0, MAX_SEARCH_RESULTS);
  }

  return results;
}

export function searchTrip(
  trip: Trip,
  rawQuery: string,
  quickFilter: SearchQuickFilter = 'all'
): SearchResultItem[] {
  const tokens = tokenizeQuery(rawQuery);
  if (tokens.length === 0) {
    return buildEmptyQueryResults(trip, quickFilter);
  }

  const allMatches: SearchResultItem[] = [];

  // 1. Vault: flights, hotels, bookings, documents
  for (const flt of trip.vault.flights) {
    const score = scoreMatch(
      tokens,
      {
        codeFields: [flt.confirmationCode, flt.flightNumber],
        titleFields: [
          flt.flightNumber,
          flt.airline,
          `${flt.fromAirport} ${flt.toAirport}`,
        ],
        bodyFields: [
          FLIGHT_DIR_LABEL[flt.direction],
          flt.date,
          flt.departTime,
          flt.arriveTime,
          flt.terminal,
          flt.arrivalTerminal,
          flt.gate,
          flt.seat,
          flt.checkInCounter,
          flt.baggageClaim,
          flt.timeDiffNote,
          ...(flt.notes ?? []),
        ],
      },
      'vault',
      6
    );
    if (score !== null) {
      allMatches.push({
        id: `vault-flt-${flt.id}`,
        category: 'vault',
        groupLabel: '票夹与凭证',
        title: `${flt.flightNumber}${flt.airline ? ` · ${flt.airline}` : ''}`,
        subtitle: `${flt.fromAirport} → ${flt.toAirport} · ${flt.date} ${flt.departTime}${flt.terminal ? ` · ${flt.terminal}` : ''}`,
        snippet: pickBestSnippet(
          [
            flt.gate ? `登机口 ${flt.gate}` : undefined,
            flt.seat ? `座位 ${flt.seat}` : undefined,
            flt.checkInCounter ? `值机柜台 ${flt.checkInCounter}` : undefined,
            flt.baggageClaim ? `行李转盘 ${flt.baggageClaim}` : undefined,
            flt.arrivalTerminal ? `到达航站楼 ${flt.arrivalTerminal}` : undefined,
            flt.timeDiffNote,
            ...(flt.notes ?? []),
          ],
          tokens
        ),
        badge: FLIGHT_DIR_LABEL[flt.direction],
        confirmationCode: flt.confirmationCode || undefined,
        score,
        target: { tab: 'vault', subFilter: 'flights', itemId: flt.id },
      });
    }
  }

  for (const hotel of trip.vault.hotels) {
    const templateTexts = (hotel.copyTemplates ?? []).flatMap((t) => [t.label, t.text]);
    const score = scoreMatch(
      tokens,
      {
        codeFields: [hotel.confirmationCode, hotel.loyaltyNumber],
        titleFields: [hotel.name, hotel.brandProgram],
        bodyFields: [
          hotel.address,
          hotel.roomType,
          hotel.checkIn,
          hotel.checkOut,
          hotel.contactEmail,
          hotel.contactPhone,
          ...(hotel.perks ?? []),
          ...(hotel.warnings ?? []),
          ...templateTexts,
        ],
      },
      'vault',
      5
    );
    if (score !== null) {
      allMatches.push({
        id: `vault-hotel-${hotel.id}`,
        category: 'vault',
        groupLabel: '票夹与凭证',
        title: hotel.name,
        subtitle: `${hotel.checkIn} 至 ${hotel.checkOut} · ${hotel.nights} 晚${hotel.roomType ? ` · ${hotel.roomType}` : ''}`,
        snippet: pickBestSnippet(
          [hotel.address, ...(hotel.warnings ?? []), ...(hotel.perks ?? []), ...templateTexts],
          tokens
        ),
        badge: '酒店',
        confirmationCode: hotel.confirmationCode || undefined,
        score,
        target: { tab: 'vault', subFilter: 'hotels', itemId: hotel.id },
      });
    }
  }

  for (const bk of trip.vault.bookings) {
    const contactTexts = (bk.contacts ?? []).flatMap((c) => [c.label, c.phone, c.whatsapp, c.email]);
    const score = scoreMatch(
      tokens,
      {
        codeFields: [bk.confirmationCode],
        titleFields: [bk.title, BOOKING_TYPE_LABEL[bk.type]],
        bodyFields: [
          bk.date,
          bk.time,
          bk.paidAmount,
          bk.pickupPoint,
          ...(bk.instructions ?? []),
          ...(bk.requiredItems ?? []),
          ...contactTexts,
        ],
      },
      'vault',
      4
    );
    if (score !== null) {
      allMatches.push({
        id: `vault-bk-${bk.id}`,
        category: 'vault',
        groupLabel: '票夹与凭证',
        title: bk.title,
        subtitle: `${bk.date}${bk.time ? ` ${bk.time}` : ''}${bk.pickupPoint ? ` · ${bk.pickupPoint}` : ''}`,
        snippet: pickBestSnippet(
          [bk.pickupPoint, ...(bk.instructions ?? []), ...(bk.requiredItems ?? [])],
          tokens
        ),
        badge: BOOKING_TYPE_LABEL[bk.type],
        confirmationCode: bk.confirmationCode || undefined,
        score,
        target: { tab: 'vault', subFilter: 'bookings', itemId: bk.id },
      });
    }
  }

  for (const doc of trip.vault.documents) {
    const hasBlob = Boolean(doc.blobKey);
    const catLabel = DOC_CATEGORY_LABEL[doc.category];
    const score = scoreMatch(
      tokens,
      {
        titleFields: [doc.title, catLabel],
        bodyFields: [doc.category, doc.note, hasBlob ? '离线原图 亮码 二维码' : '待上传'],
      },
      'vault',
      hasBlob ? 6 : 2
    );
    if (score !== null) {
      allMatches.push({
        id: `vault-doc-${doc.id}`,
        category: 'vault',
        groupLabel: '票夹与凭证',
        title: doc.title,
        subtitle: `${catLabel}${hasBlob ? ' · 已存离线原图' : ' · 待上传图片'}`,
        snippet: doc.note ? truncateSnippet(doc.note) : undefined,
        badge: hasBlob ? '离线原图' : catLabel,
        hasBlobImage: hasBlob,
        score,
        target: {
          tab: 'vault',
          subFilter: 'documents',
          itemId: doc.id,
          openViewer: hasBlob,
        },
      });
    }
  }

  // 2. Itinerary activities (primary + alternatives), dailyCarry, and meals
  for (const day of trip.days) {
    const dayTag = `Day ${day.dayNumber}`;
    for (const act of day.activities) {
      const primaryScore = scoreMatch(
        tokens,
        {
          codeFields: [act.confirmationCode],
          titleFields: [act.title, act.planLabel],
          bodyFields: [
            dayTag,
            day.title,
            act.time,
            act.endTime,
            act.location,
            act.costNote,
            act.summary,
            ...(act.details ?? []),
          ],
        },
        'itinerary',
        act.completed ? -2 : 2
      );
      if (primaryScore !== null) {
        const altCount = act.alternatives?.length ?? 0;
        allMatches.push({
          id: `act-${day.dayNumber}-${act.id}`,
          category: 'itinerary',
          groupLabel: '行程与备选',
          title: act.title,
          subtitle: `${dayTag} · ${act.time}${act.location ? ` · ${act.location}` : ''}`,
          snippet: pickBestSnippet([act.summary, ...(act.details ?? []), act.costNote], tokens, act.summary),
          badge: altCount > 0 ? `含 ${altCount} 个备选` : undefined,
          confirmationCode: act.confirmationCode || undefined,
          score: primaryScore,
          target: {
            tab: 'itinerary',
            dayNumber: day.dayNumber,
            section: 'activities',
            itemId: act.id,
          },
        });
      }

      for (const alt of act.alternatives ?? []) {
        const altScore = scoreMatch(
          tokens,
          {
            codeFields: [alt.confirmationCode],
            titleFields: [alt.title, alt.label, `备选 ${alt.label}`],
            bodyFields: [
              dayTag,
              day.title,
              act.time,
              act.title,
              alt.location,
              alt.costNote,
              alt.summary,
              ...(alt.details ?? []),
            ],
          },
          'itinerary',
          3
        );
        if (altScore !== null) {
          allMatches.push({
            id: `act-alt-${day.dayNumber}-${act.id}-${alt.id}`,
            category: 'itinerary',
            groupLabel: '行程与备选',
            title: alt.title,
            subtitle: `${dayTag} · ${act.time} · 备选：${alt.label}`,
            snippet: pickBestSnippet(
              [alt.summary, ...(alt.details ?? []), alt.location, alt.costNote],
              tokens,
              alt.summary
            ),
            badge: act.activeAlternativeId === alt.id ? '当前启用备选' : '备选方案',
            confirmationCode: alt.confirmationCode || undefined,
            score: altScore,
            target: {
              tab: 'itinerary',
              dayNumber: day.dayNumber,
              section: 'activities',
              itemId: act.id,
              alternativeId: alt.id,
            },
          });
        }
      }
    }

    // 3. Meals (including options[])
    for (const meal of day.meals) {
      const mealTypeLabel = MEAL_TYPE_LABEL[meal.type];
      const optionTexts = (meal.options ?? []).map(
        (opt) => `备选餐厅：${opt.name}${opt.description ? ` — ${opt.description}` : ''}`
      );
      const optionCodes = (meal.options ?? [])
        .map((o) => o.confirmationCode?.trim())
        .filter((c): c is string => Boolean(c));
      const mealScore = scoreMatch(
        tokens,
        {
          codeFields: [meal.confirmationCode, ...optionCodes],
          titleFields: [meal.title, ...(meal.options ?? []).map((o) => o.name)],
          bodyFields: [
            dayTag,
            mealTypeLabel,
            meal.time,
            meal.bookedUnder,
            meal.dressCode,
            meal.address,
            meal.notes,
            meal.priceRange,
            ...(meal.options ?? []).flatMap((o) => [
              o.description,
              o.priceRange,
              o.bookedUnder,
              o.address,
              o.dressCode,
              o.notes,
            ]),
          ],
        },
        'meal',
        meal.status === 'confirmed' ? 2 : 0
      );
      if (mealScore !== null) {
        const matchedOptionCode = optionCodes.find((code) =>
          tokens.some((tok) => code.toLowerCase().includes(tok))
        );
        allMatches.push({
          id: `meal-${day.dayNumber}-${meal.id}`,
          category: 'meal',
          groupLabel: '餐饮安排',
          title: meal.title,
          subtitle: `${dayTag} · ${mealTypeLabel}${meal.time ? ` ${meal.time}` : ''}`,
          snippet: pickBestSnippet(
            [...optionTexts, meal.notes, meal.address, meal.dressCode],
            tokens,
            meal.notes ?? meal.address
          ),
          badge:
            meal.status === 'confirmed'
              ? '已预订'
              : meal.options?.length
                ? `${meal.options.length} 家备选`
                : undefined,
          confirmationCode: matchedOptionCode || meal.confirmationCode || optionCodes[0] || undefined,
          score: mealScore,
          target: {
            tab: 'itinerary',
            dayNumber: day.dayNumber,
            section: 'meals',
            itemId: meal.id,
          },
        });
      }
    }

    // 4a. Daily carry items
    for (const carry of day.dailyCarry) {
      const grpLabel = CARRY_GROUP_LABEL[carry.group];
      const carryScore = scoreMatch(
        tokens,
        {
          titleFields: [carry.text],
          bodyFields: [dayTag, '随身包', grpLabel, carry.note],
        },
        'checklist',
        carry.group === 'verify' && !carry.checked ? 4 : 0
      );
      if (carryScore !== null) {
        allMatches.push({
          id: `carry-${day.dayNumber}-${carry.id}`,
          category: 'checklist',
          groupLabel: '清单与随身包',
          title: carry.text,
          subtitle: `${dayTag} 随身包 · ${grpLabel}`,
          snippet: carry.note ? truncateSnippet(carry.note) : undefined,
          badge: carry.group === 'verify' ? '核销必带' : carry.checked ? '已备齐' : undefined,
          score: carryScore,
          target: {
            tab: 'itinerary',
            dayNumber: day.dayNumber,
            section: 'carry',
            itemId: carry.id,
          },
        });
      }
    }
  }

  // 2b. Unscheduled wishlist items
  const defaultWishlistDay = trip.days[0]?.dayNumber ?? 1;
  for (const item of trip.wishlist ?? []) {
    const wishScore = scoreMatch(
      tokens,
      {
        titleFields: [item.title, item.area],
        bodyFields: [
          '待定灵感池',
          '灵感池',
          item.area,
          item.location,
          item.summary,
          item.note,
          item.costNote,
        ],
      },
      'itinerary',
      1
    );
    if (wishScore !== null) {
      allMatches.push({
        id: `wishlist-${item.id}`,
        category: 'itinerary',
        groupLabel: '待定灵感池',
        title: item.title,
        subtitle:
          [item.area, item.location, item.costNote].filter(Boolean).join(' · ') || '未排期灵感',
        snippet: pickBestSnippet(
          [item.summary, item.note, item.location, item.costNote],
          tokens,
          item.summary ?? item.note
        ),
        badge: item.area?.trim() || '待定灵感',
        score: wishScore,
        target: {
          tab: 'itinerary',
          dayNumber: defaultWishlistDay,
          section: 'wishlist',
          itemId: item.id,
        },
      });
    }
  }

  // 4b. Pre-trip & packing checklists
  const checklistBuckets: Array<{
    subTab: 'preTrip' | 'packing';
    label: string;
    sections: Trip['checklists']['preTrip'];
  }> = [
    { subTab: 'preTrip', label: '行前待办', sections: trip.checklists.preTrip },
    { subTab: 'packing', label: '行李打包', sections: trip.checklists.packing },
  ];

  for (const bucket of checklistBuckets) {
    for (const sec of bucket.sections) {
      for (const item of sec.items) {
        const chkScore = scoreMatch(
          tokens,
          {
            titleFields: [item.text, item.tag],
            bodyFields: [bucket.label, sec.title, sec.subtitle, item.note],
          },
          'checklist',
          item.priority === 'critical' && !item.checked ? 4 : 0
        );
        if (chkScore !== null) {
          allMatches.push({
            id: `chk-${bucket.subTab}-${item.id}`,
            category: 'checklist',
            groupLabel: '清单与随身包',
            title: item.text,
            subtitle: `${bucket.label} · ${sec.title}`,
            snippet: item.note ? truncateSnippet(item.note) : undefined,
            badge: item.priority === 'critical' ? '重要' : item.checked ? '已完成' : item.tag,
            score: chkScore,
            target: {
              tab: 'checklists',
              subTab: bucket.subTab,
              itemId: item.id,
            },
          });
        }
      }
    }
  }

  // 5. Guide tips & emergency info
  for (const tip of trip.guide.tips) {
    const tipScore = scoreMatch(
      tokens,
      {
        titleFields: [tip.title],
        bodyFields: ['避坑锦囊', ...tip.points],
      },
      'guide',
      tip.priority === 'critical' ? 4 : 0
    );
    if (tipScore !== null) {
      allMatches.push({
        id: `tip-${tip.id}`,
        category: 'guide',
        groupLabel: '锦囊与应急',
        title: tip.title,
        subtitle: `避坑锦囊 · ${tip.points.length} 条要点`,
        snippet: pickBestSnippet(tip.points, tokens),
        badge: tip.priority === 'critical' ? '必看' : undefined,
        score: tipScore,
        target: {
          tab: 'tools',
          subTab: 'guide',
          section: 'tips',
          itemId: tip.id,
        },
      });
    }
  }

  const ins = trip.guide.emergency.insurance;
  if (ins) {
    const insScore = scoreMatch(
      tokens,
      {
        codeFields: [ins.policyInfo, ins.hotline],
        titleFields: [ins.provider, '旅行保险'],
        bodyFields: [ins.coveragePeriod, ins.coverageSummary, '应急', '救援'],
      },
      'guide',
      4
    );
    if (insScore !== null) {
      allMatches.push({
        id: 'emergency-insurance',
        category: 'guide',
        groupLabel: '锦囊与应急',
        title: ins.provider,
        subtitle: `旅行保险${ins.hotline ? ` · ${ins.hotline}` : ''}`,
        snippet: pickBestSnippet(
          [ins.policyInfo, ins.coverageSummary, ins.coveragePeriod],
          tokens
        ),
        badge: '保险',
        score: insScore,
        target: {
          tab: 'tools',
          subTab: 'guide',
          section: 'emergency',
          itemId: 'emergency-insurance',
        },
      });
    }
  }

  trip.guide.emergency.contacts.forEach((contact, idx) => {
    const contactScore = scoreMatch(
      tokens,
      {
        codeFields: [contact.number],
        titleFields: [contact.label],
        bodyFields: ['应急', '报警', '紧急联系人', contact.note],
      },
      'guide',
      3
    );
    if (contactScore !== null) {
      allMatches.push({
        id: `emergency-contact-${idx}`,
        category: 'guide',
        groupLabel: '锦囊与应急',
        title: `${contact.label}（${contact.number}）`,
        subtitle: '应急直拨',
        snippet: contact.note ? truncateSnippet(contact.note) : undefined,
        badge: '应急',
        score: contactScore,
        target: {
          tab: 'tools',
          subTab: 'guide',
          section: 'emergency',
          itemId: `emergency-contact-${idx}`,
        },
      });
    }
  });

  // 6. Phrase cards
  for (const card of trip.guide.phraseCards) {
    const phraseScore = scoreMatch(
      tokens,
      {
        titleFields: [card.label, card.translation],
        bodyFields: [card.localText, card.phonetic, card.context, '大字沟通卡', '翻译'],
      },
      'phrase',
      card.urgent ? 5 : 0
    );
    if (phraseScore !== null) {
      allMatches.push({
        id: `phrase-${card.id}`,
        category: 'phrase',
        groupLabel: '大字沟通卡',
        title: card.label,
        subtitle: card.localText,
        snippet: pickBestSnippet([card.translation, card.phonetic, card.context], tokens, card.translation),
        badge: card.urgent ? '紧急大字卡' : '全屏大字卡',
        score: phraseScore,
        target: {
          tab: 'tools',
          subTab: 'guide',
          section: 'phrases',
          itemId: card.id,
          openFullscreen: true,
        },
      });
    }
  }

  // 7. Journal entries
  for (const entry of trip.journal) {
    const dayNum =
      entry.dayNumber ??
      trip.days.find((d) => d.date === entry.date)?.dayNumber ??
      trip.days[0]?.dayNumber ??
      1;
    const journalScore = scoreMatch(
      tokens,
      {
        titleFields: [entry.title, `${entry.date} 随手记`],
        bodyFields: [entry.content, entry.date, `Day ${dayNum}`, ...(entry.tags ?? [])],
      },
      'journal'
    );
    if (journalScore !== null) {
      allMatches.push({
        id: `journal-${entry.id}`,
        category: 'journal',
        groupLabel: '旅途随手记',
        title: entry.title || `${entry.date} 随手记`,
        subtitle: `Day ${dayNum} · ${entry.date}`,
        snippet: truncateSnippet(entry.content),
        badge: entry.tags?.[0],
        score: journalScore,
        target: {
          tab: 'itinerary',
          dayNumber: dayNum,
          section: 'journal',
          itemId: entry.id,
        },
      });
    }
  }

  return allMatches
    .filter((item) => matchesQuickFilter(item, quickFilter))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SEARCH_RESULTS);
}
