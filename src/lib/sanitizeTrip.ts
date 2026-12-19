import type { MealType, Trip } from '../types/trip';

export interface SanitizeOptions {
  stripCodesAndIdentity: boolean;
  stripFinanceAndJournal: boolean;
  stripVoucherBlobsAndPolicy: boolean;
  resetChecks: boolean;
}

export interface SanitizeStats {
  removedCodes: number;
  removedIdentityFields: number;
  removedExpenses: number;
  removedJournals: number;
  removedBlobs: number;
  removedTemplates: number;
  resetCheckCount: number;
}

export const DEFAULT_SANITIZE_OPTIONS: SanitizeOptions = {
  stripCodesAndIdentity: true,
  stripFinanceAndJournal: true,
  stripVoucherBlobsAndPolicy: true,
  resetChecks: true,
};

const MEAL_TYPE_LABELS: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐/甜点',
};

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const LABELED_CODE_RE =
  /(确认码|确认号|预订号|订单号|参考号|保单号|会员号|PNR|Confirmation(?:\s*(?:Code|No\.?|Number|#))?|Booking\s*(?:Ref|Reference|Code|No\.?|#)|Ref(?:erence)?\s*(?:Code|No\.?|#)?)\s*([:：#]?\s*)([A-Za-z0-9][A-Za-z0-9-]{3,23})(?=$|[\s,，。.;；:：!！?？(（)）\[【\]】/\\|·—–\u4e00-\u9fff])/gi;
const INTL_PHONE_RE =
  /(?<!\d)\+\d{1,3}[\s\-().]*\d{2,4}(?:[\s\-().]*\d{2,4}){1,4}(?!\d)/g;
const LOCAL_PHONE_RE =
  /(?<!\d)(?:\(\d{2,4}\)[\s\-]*\d{3,4}[\s\-]*\d{3,4}|\d{2,4}[\s\-]\d{3,4}[\s\-]\d{3,4}|1[3-9]\d{9})(?!\d)/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RANGE_RE = /^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/;
const CJK_CHAR_RE = /[\u4e00-\u9fff]/;
const EMBEDDED_CODE_TOKEN_RE = /[A-Za-z0-9][A-Za-z0-9-]{4,23}/g;
const GENERIC_NON_NAME_TERMS = new Set([
  '本人',
  '自己',
  '朋友',
  '家人',
  '同事',
  '同伴',
  '同行',
  '同行人',
  '大家',
  '团队',
  '公费',
  '微信',
  '支付宝',
  '现金',
  '刷卡',
  '信用卡',
  '主卡',
  '副卡',
  '默认',
  '待定',
  '未知',
]);

function isUniversalShortEmergencyNumber(raw: string): boolean {
  const compact = raw.replace(/[\s\-()]/g, '');
  return /^#?\d{3,4}$/.test(compact);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNormalizedPhonePatterns(raw: string): RegExp[] {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return [];
  const makePattern = (d: string) =>
    new RegExp(`(?<!\\d)\\+?${d.split('').join('[\\s\\-().]*')}(?!\\d)`, 'g');
  const out = [makePattern(digits)];
  if (digits.length === 11 && digits.startsWith('1')) {
    out.push(makePattern(digits.slice(1)));
  }
  return out;
}

function scrubGenericPiiInString(text: string): string {
  let out = text.replace(EMAIL_RE, '[已脱敏]');

  out = out.replace(LABELED_CODE_RE, (full, label: string, sep: string, code: string) => {
    if (ISO_DATE_RE.test(code)) return full;
    // Require either a digit or an all-caps alphanumeric PNR/code (>= 5 chars) to avoid clobbering ordinary words
    if (!/\d/.test(code) && !/^[A-Z0-9-]{5,12}$/.test(code)) return full;
    return `${label}${sep}[已脱敏]`;
  });

  const replacePhoneCandidate = (match: string): string => {
    const trimmed = match.trim();
    if (
      ISO_DATE_RE.test(trimmed) ||
      TIME_RANGE_RE.test(trimmed) ||
      isUniversalShortEmergencyNumber(trimmed)
    ) {
      return match;
    }
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return match;
    return '[已脱敏]';
  };

  out = out.replace(INTL_PHONE_RE, replacePhoneCandidate);
  out = out.replace(LOCAL_PHONE_RE, replacePhoneCandidate);
  return out;
}

function scrubSensitiveText(text: string, patterns: RegExp[]): string {
  let out = text;
  for (const re of patterns) {
    out = out.replace(re, '[已脱敏]');
  }
  return scrubGenericPiiInString(out);
}

function containsKnownSecret(text: string, patterns: RegExp[]): boolean {
  for (const re of patterns) {
    re.lastIndex = 0;
    if (re.test(text)) {
      re.lastIndex = 0;
      return true;
    }
  }
  EMAIL_RE.lastIndex = 0;
  if (EMAIL_RE.test(text)) {
    EMAIL_RE.lastIndex = 0;
    return true;
  }
  return false;
}

function stripUrlQueryParams(rawUrl: string): { url: string; stripped: boolean } {
  const trimmed = rawUrl.trim();
  if (!trimmed || (!trimmed.includes('?') && !trimmed.includes('#'))) {
    return { url: rawUrl, stripped: false };
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.search && !parsed.hash) {
      return { url: rawUrl, stripped: false };
    }
    parsed.search = '';
    parsed.hash = '';
    return { url: parsed.toString(), stripped: true };
  } catch {
    const stripped = trimmed.replace(/[?#].*$/, '');
    return { url: stripped, stripped: stripped !== trimmed };
  }
}

export function buildSharedTripSlug(trip: Trip): string {
  const base = (trip.id || trip.title || 'trip')
    .trim()
    .replace(/-shared$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return base || 'trip';
}

export function sanitizeTripForSharing(
  trip: Trip,
  options?: Partial<SanitizeOptions>
): { sanitizedTrip: Trip; stats: SanitizeStats } {
  const opts: SanitizeOptions = {
    ...DEFAULT_SANITIZE_OPTIONS,
    ...options,
  };

  const sanitizedTrip: Trip = JSON.parse(JSON.stringify(trip)) as Trip;
  sanitizedTrip.schemaVersion = '1.0.0';
  sanitizedTrip.isDemo = false;
  if (!sanitizedTrip.id.endsWith('-shared')) {
    sanitizedTrip.id = `${sanitizedTrip.id}-shared`;
  }

  const stats: SanitizeStats = {
    removedCodes: 0,
    removedIdentityFields: 0,
    removedExpenses: 0,
    removedJournals: 0,
    removedBlobs: 0,
    removedTemplates: 0,
    resetCheckCount: 0,
  };

  const collectedSecrets = new Set<string>();
  const collectedWordBoundedSecrets = new Set<string>();
  const collectedPhones = new Set<string>();
  const collectSecret = (raw?: string) => {
    const trimmed = raw?.trim();
    if (trimmed && trimmed.length >= 4) {
      collectedSecrets.add(trimmed);
    }
  };
  const collectCodeSecret = (raw?: string) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    collectSecret(trimmed);
    const matches = trimmed.match(EMBEDDED_CODE_TOKEN_RE) ?? [];
    for (const token of matches) {
      if (ISO_DATE_RE.test(token)) continue;
      if (/\d/.test(token) || /^[A-Z0-9-]{5,14}$/.test(token)) {
        collectedSecrets.add(token);
      }
    }
  };
  const collectPersonNameSecret = (raw?: string) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    const parts = trimmed
      .split(/[/,，、&+]+|\s+and\s+|\s+和\s+/i)
      .map((p) => p.trim())
      .filter(Boolean);
    const candidates = parts.length > 1 ? [trimmed, ...parts] : [trimmed];
    for (const part of candidates) {
      if (GENERIC_NON_NAME_TERMS.has(part)) continue;
      if (CJK_CHAR_RE.test(part)) {
        if (part.length >= 2) {
          collectedSecrets.add(part);
        }
      } else if (part.length >= 4) {
        collectedSecrets.add(part);
      } else if (part.length === 3 && /^[A-Za-z]+$/.test(part)) {
        collectedWordBoundedSecrets.add(part);
      }
    }
  };
  const collectPhoneSecret = (raw?: string) => {
    const trimmed = raw?.trim();
    if (!trimmed || isUniversalShortEmergencyNumber(trimmed)) return;
    collectSecret(trimmed);
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15) {
      collectedPhones.add(trimmed);
    }
  };

  if (opts.stripCodesAndIdentity) {
    // Flights
    for (const flight of sanitizedTrip.vault.flights) {
      if (flight.confirmationCode && flight.confirmationCode.trim()) {
        collectCodeSecret(flight.confirmationCode);
        stats.removedCodes += 1;
        flight.confirmationCode = '';
      }
      if (flight.seat && flight.seat.trim()) {
        stats.removedIdentityFields += 1;
      }
      delete flight.seat;
      if (flight.gate && flight.gate.trim()) {
        stats.removedIdentityFields += 1;
      }
      delete flight.gate;
      if (flight.boardingTime && flight.boardingTime.trim()) {
        stats.removedIdentityFields += 1;
      }
      delete flight.boardingTime;
      if (flight.checkInCounter && flight.checkInCounter.trim()) {
        stats.removedIdentityFields += 1;
      }
      delete flight.checkInCounter;
      if (flight.baggageClaim && flight.baggageClaim.trim()) {
        stats.removedIdentityFields += 1;
      }
      delete flight.baggageClaim;
    }

    // Hotels
    for (const hotel of sanitizedTrip.vault.hotels) {
      if (hotel.confirmationCode && hotel.confirmationCode.trim()) {
        collectCodeSecret(hotel.confirmationCode);
        stats.removedCodes += 1;
        delete hotel.confirmationCode;
      }
      if (hotel.loyaltyNumber && hotel.loyaltyNumber.trim()) {
        collectCodeSecret(hotel.loyaltyNumber);
        stats.removedIdentityFields += 1;
        delete hotel.loyaltyNumber;
      }
      if (hotel.contactEmail && hotel.contactEmail.trim()) {
        collectSecret(hotel.contactEmail);
        stats.removedIdentityFields += 1;
        delete hotel.contactEmail;
      }
      if (hotel.contactPhone && hotel.contactPhone.trim()) {
        collectPhoneSecret(hotel.contactPhone);
        stats.removedIdentityFields += 1;
        delete hotel.contactPhone;
      }
      if (hotel.copyTemplates && hotel.copyTemplates.length > 0) {
        stats.removedTemplates += hotel.copyTemplates.length;
        delete hotel.copyTemplates;
      }
    }

    // Bookings
    for (const booking of sanitizedTrip.vault.bookings) {
      if (booking.confirmationCode && booking.confirmationCode.trim()) {
        collectCodeSecret(booking.confirmationCode);
        stats.removedCodes += 1;
        delete booking.confirmationCode;
      }
      if (booking.paidAmount && booking.paidAmount.trim()) {
        stats.removedIdentityFields += 1;
        delete booking.paidAmount;
      }
      if (booking.contacts && booking.contacts.length > 0) {
        const cleanedContacts: NonNullable<typeof booking.contacts> = [];
        for (const contact of booking.contacts) {
          if (contact.phone && contact.phone.trim()) {
            collectPhoneSecret(contact.phone);
            stats.removedIdentityFields += 1;
            delete contact.phone;
          }
          if (contact.whatsapp && contact.whatsapp.trim()) {
            collectPhoneSecret(contact.whatsapp);
            stats.removedIdentityFields += 1;
            delete contact.whatsapp;
          }
          if (contact.email && contact.email.trim()) {
            collectSecret(contact.email);
            stats.removedIdentityFields += 1;
            delete contact.email;
          }
          if (contact.url && contact.url.trim()) {
            const { url: cleanedUrl, stripped } = stripUrlQueryParams(contact.url);
            if (stripped) {
              stats.removedIdentityFields += 1;
            }
            contact.url = cleanedUrl;
            cleanedContacts.push(contact);
          }
        }
        if (cleanedContacts.length > 0) {
          booking.contacts = cleanedContacts;
        } else {
          delete booking.contacts;
        }
      }
    }

    // Days -> Activities (+ alternatives) & Meals
    for (const day of sanitizedTrip.days) {
      for (const act of day.activities) {
        if (act.confirmationCode && act.confirmationCode.trim()) {
          collectCodeSecret(act.confirmationCode);
          stats.removedCodes += 1;
          delete act.confirmationCode;
        }
        if (act.links && act.links.length > 0) {
          act.links = act.links.map((link) => {
            const { url: cleanedUrl, stripped } = stripUrlQueryParams(link.url);
            if (stripped) stats.removedIdentityFields += 1;
            return { ...link, url: cleanedUrl };
          });
        }
        if (act.alternatives && act.alternatives.length > 0) {
          for (const alt of act.alternatives) {
            if (alt.confirmationCode && alt.confirmationCode.trim()) {
              collectCodeSecret(alt.confirmationCode);
              stats.removedCodes += 1;
              delete alt.confirmationCode;
            }
            if (alt.links && alt.links.length > 0) {
              alt.links = alt.links.map((link) => {
                const { url: cleanedUrl, stripped } = stripUrlQueryParams(link.url);
                if (stripped) stats.removedIdentityFields += 1;
                return { ...link, url: cleanedUrl };
              });
            }
          }
        }
      }

      for (const meal of day.meals) {
        if (meal.confirmationCode && meal.confirmationCode.trim()) {
          collectCodeSecret(meal.confirmationCode);
          stats.removedCodes += 1;
          delete meal.confirmationCode;
        }
        if (meal.bookedUnder && meal.bookedUnder.trim()) {
          collectPersonNameSecret(meal.bookedUnder);
          stats.removedIdentityFields += 1;
          delete meal.bookedUnder;
        }
        if (meal.phone && meal.phone.trim()) {
          collectPhoneSecret(meal.phone);
          stats.removedIdentityFields += 1;
          delete meal.phone;
        }
        if (meal.partySize !== undefined) {
          stats.removedIdentityFields += 1;
          delete meal.partySize;
        }
        if (meal.options && meal.options.length > 0) {
          for (const opt of meal.options) {
            if (opt.confirmationCode && opt.confirmationCode.trim()) {
              collectCodeSecret(opt.confirmationCode);
              stats.removedCodes += 1;
              delete opt.confirmationCode;
            }
            if (opt.bookedUnder && opt.bookedUnder.trim()) {
              collectPersonNameSecret(opt.bookedUnder);
              stats.removedIdentityFields += 1;
              delete opt.bookedUnder;
            }
            if (opt.phone && opt.phone.trim()) {
              collectPhoneSecret(opt.phone);
              stats.removedIdentityFields += 1;
              delete opt.phone;
            }
            if (opt.partySize !== undefined) {
              stats.removedIdentityFields += 1;
              delete opt.partySize;
            }
          }
        }
      }
    }

    // Wishlist links query-param stripping
    if (sanitizedTrip.wishlist && sanitizedTrip.wishlist.length > 0) {
      for (const item of sanitizedTrip.wishlist) {
        if (item.links && item.links.length > 0) {
          item.links = item.links.map((link) => {
            const { url: cleanedUrl, stripped } = stripUrlQueryParams(link.url);
            if (stripped) stats.removedIdentityFields += 1;
            return { ...link, url: cleanedUrl };
          });
        }
      }
    }

    // Insurance policy number belongs under codes & identity
    if (sanitizedTrip.guide.emergency.insurance?.policyInfo?.trim()) {
      collectCodeSecret(sanitizedTrip.guide.emergency.insurance.policyInfo);
      stats.removedIdentityFields += 1;
      delete sanitizedTrip.guide.emergency.insurance.policyInfo;
    }

    // Emergency contacts: keep only universal short emergency numbers (e.g., 911 / 110 / 119)
    const originalContacts = sanitizedTrip.guide.emergency.contacts ?? [];
    const filteredContacts = originalContacts.filter((c) => {
      if (isUniversalShortEmergencyNumber(c.number)) return true;
      collectPhoneSecret(c.number);
      return false;
    });
    const removedContactsCount = originalContacts.length - filteredContacts.length;
    if (removedContactsCount > 0) {
      stats.removedIdentityFields += removedContactsCount;
    }
    sanitizedTrip.guide.emergency.contacts = filteredContacts;

    // Expense payer names belong under identity fields
    for (const exp of sanitizedTrip.expenses ?? []) {
      if (exp.paidBy && exp.paidBy.trim()) {
        collectPersonNameSecret(exp.paidBy);
        stats.removedIdentityFields += 1;
        delete exp.paidBy;
      }
    }

    // Scrub exact collected secrets, digit-normalized phone numbers, AND generic PII patterns
    // across all free-text fields (even if no structured secret was collected).
    const patterns: RegExp[] = [
      ...Array.from(collectedSecrets)
        .sort((a, b) => b.length - a.length)
        .map((s) => new RegExp(escapeRegExp(s), 'g')),
      ...Array.from(collectedWordBoundedSecrets).map(
        (s) => new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(s)}(?![A-Za-z0-9])`, 'g')
      ),
      ...Array.from(collectedPhones).flatMap((p) => buildNormalizedPhonePatterns(p)),
    ];

    sanitizedTrip.title = scrubSensitiveText(sanitizedTrip.title, patterns);
    if (sanitizedTrip.subtitle) {
      sanitizedTrip.subtitle = scrubSensitiveText(sanitizedTrip.subtitle, patterns);
    }

    if (sanitizedTrip.overview) {
      if (sanitizedTrip.overview.strategy) {
        sanitizedTrip.overview.strategy = scrubSensitiveText(
          sanitizedTrip.overview.strategy,
          patterns
        );
      }
      if (sanitizedTrip.overview.pacingNote) {
        sanitizedTrip.overview.pacingNote = scrubSensitiveText(
          sanitizedTrip.overview.pacingNote,
          patterns
        );
      }
      if (sanitizedTrip.overview.highlights) {
        sanitizedTrip.overview.highlights = sanitizedTrip.overview.highlights.map((h) =>
          scrubSensitiveText(h, patterns)
        );
      }
    }

    for (const day of sanitizedTrip.days) {
      day.title = scrubSensitiveText(day.title, patterns);
      if (day.subtitle) {
        day.subtitle = scrubSensitiveText(day.subtitle, patterns);
      }
      if (day.departTimeLabel) {
        day.departTimeLabel = scrubSensitiveText(day.departTimeLabel, patterns);
      }
      if (day.dayNotes) {
        day.dayNotes = scrubSensitiveText(day.dayNotes, patterns);
      }
      if (day.alerts) {
        for (const alert of day.alerts) {
          alert.title = scrubSensitiveText(alert.title, patterns);
          alert.body = scrubSensitiveText(alert.body, patterns);
        }
      }
      for (const carry of day.dailyCarry) {
        carry.text = scrubSensitiveText(carry.text, patterns);
        if (carry.note) carry.note = scrubSensitiveText(carry.note, patterns);
      }
      for (const act of day.activities) {
        act.title = scrubSensitiveText(act.title, patterns);
        act.summary = scrubSensitiveText(act.summary, patterns);
        if (act.planLabel) {
          act.planLabel = scrubSensitiveText(act.planLabel, patterns);
        }
        if (act.location) {
          act.location = scrubSensitiveText(act.location, patterns);
        }
        if (act.costNote) {
          act.costNote = scrubSensitiveText(act.costNote, patterns);
        }
        if (act.details) {
          act.details = act.details.map((d) => scrubSensitiveText(d, patterns));
        }
        if (act.links) {
          const safeLinks = [];
          for (const link of act.links) {
            if (containsKnownSecret(link.url, patterns)) {
              stats.removedIdentityFields += 1;
              continue;
            }
            safeLinks.push({
              ...link,
              label: scrubSensitiveText(link.label, patterns),
            });
          }
          act.links = safeLinks;
        }
        if (act.alternatives) {
          for (const alt of act.alternatives) {
            alt.label = scrubSensitiveText(alt.label, patterns);
            alt.title = scrubSensitiveText(alt.title, patterns);
            alt.summary = scrubSensitiveText(alt.summary, patterns);
            if (alt.location) {
              alt.location = scrubSensitiveText(alt.location, patterns);
            }
            if (alt.costNote) {
              alt.costNote = scrubSensitiveText(alt.costNote, patterns);
            }
            if (alt.details) {
              alt.details = alt.details.map((d) => scrubSensitiveText(d, patterns));
            }
            if (alt.links) {
              const safeLinks = [];
              for (const link of alt.links) {
                if (containsKnownSecret(link.url, patterns)) {
                  stats.removedIdentityFields += 1;
                  continue;
                }
                safeLinks.push({
                  ...link,
                  label: scrubSensitiveText(link.label, patterns),
                });
              }
              alt.links = safeLinks;
            }
          }
        }
      }
      for (const meal of day.meals) {
        meal.title = scrubSensitiveText(meal.title, patterns);
        if (meal.address) meal.address = scrubSensitiveText(meal.address, patterns);
        if (meal.dressCode) meal.dressCode = scrubSensitiveText(meal.dressCode, patterns);
        if (meal.priceRange) meal.priceRange = scrubSensitiveText(meal.priceRange, patterns);
        if (meal.notes) meal.notes = scrubSensitiveText(meal.notes, patterns);
        if (meal.options) {
          for (const opt of meal.options) {
            opt.name = scrubSensitiveText(opt.name, patterns);
            opt.description = scrubSensitiveText(opt.description, patterns);
            if (opt.address) opt.address = scrubSensitiveText(opt.address, patterns);
            if (opt.dressCode) opt.dressCode = scrubSensitiveText(opt.dressCode, patterns);
            if (opt.priceRange) opt.priceRange = scrubSensitiveText(opt.priceRange, patterns);
            if (opt.notes) opt.notes = scrubSensitiveText(opt.notes, patterns);
          }
        }
      }
    }

    for (const flight of sanitizedTrip.vault.flights) {
      if (flight.airline) {
        flight.airline = scrubSensitiveText(flight.airline, patterns);
      }
      if (flight.terminal) {
        flight.terminal = scrubSensitiveText(flight.terminal, patterns);
      }
      if (flight.arrivalTerminal) {
        flight.arrivalTerminal = scrubSensitiveText(flight.arrivalTerminal, patterns);
      }
      if (flight.timeDiffNote) {
        flight.timeDiffNote = scrubSensitiveText(flight.timeDiffNote, patterns);
      }
      if (flight.notes) {
        flight.notes = flight.notes.map((n) => scrubSensitiveText(n, patterns));
      }
    }
    for (const hotel of sanitizedTrip.vault.hotels) {
      hotel.name = scrubSensitiveText(hotel.name, patterns);
      if (hotel.brandProgram) {
        hotel.brandProgram = scrubSensitiveText(hotel.brandProgram, patterns);
      }
      if (hotel.address) {
        hotel.address = scrubSensitiveText(hotel.address, patterns);
      }
      if (hotel.roomType) {
        hotel.roomType = scrubSensitiveText(hotel.roomType, patterns);
      }
      if (hotel.perks) {
        hotel.perks = hotel.perks.map((p) => scrubSensitiveText(p, patterns));
      }
      if (hotel.warnings) {
        hotel.warnings = hotel.warnings.map((w) => scrubSensitiveText(w, patterns));
      }
    }
    for (const booking of sanitizedTrip.vault.bookings) {
      booking.title = scrubSensitiveText(booking.title, patterns);
      if (booking.pickupPoint) {
        booking.pickupPoint = scrubSensitiveText(booking.pickupPoint, patterns);
      }
      if (booking.instructions) {
        booking.instructions = booking.instructions.map((n) => scrubSensitiveText(n, patterns));
      }
      if (booking.requiredItems) {
        booking.requiredItems = booking.requiredItems.map((r) => scrubSensitiveText(r, patterns));
      }
      if (booking.contacts) {
        const safeContacts = [];
        for (const contact of booking.contacts) {
          if (contact.url && containsKnownSecret(contact.url, patterns)) {
            stats.removedIdentityFields += 1;
            continue;
          }
          safeContacts.push({
            ...contact,
            label: scrubSensitiveText(contact.label, patterns),
          });
        }
        if (safeContacts.length > 0) {
          booking.contacts = safeContacts;
        } else {
          delete booking.contacts;
        }
      }
    }
    for (const doc of sanitizedTrip.vault.documents) {
      doc.title = scrubSensitiveText(doc.title, patterns);
      if (doc.note) {
        doc.note = scrubSensitiveText(doc.note, patterns);
      }
    }
    for (const sec of [...sanitizedTrip.checklists.preTrip, ...sanitizedTrip.checklists.packing]) {
      sec.title = scrubSensitiveText(sec.title, patterns);
      if (sec.subtitle) sec.subtitle = scrubSensitiveText(sec.subtitle, patterns);
      for (const item of sec.items) {
        item.text = scrubSensitiveText(item.text, patterns);
        if (item.note) item.note = scrubSensitiveText(item.note, patterns);
      }
    }
    for (const card of sanitizedTrip.guide.phraseCards ?? []) {
      card.label = scrubSensitiveText(card.label, patterns);
      card.localText = scrubSensitiveText(card.localText, patterns);
      if (card.phonetic) card.phonetic = scrubSensitiveText(card.phonetic, patterns);
      card.translation = scrubSensitiveText(card.translation, patterns);
      if (card.context) card.context = scrubSensitiveText(card.context, patterns);
    }
    for (const exp of sanitizedTrip.expenses ?? []) {
      exp.title = scrubSensitiveText(exp.title, patterns);
      if (exp.note) exp.note = scrubSensitiveText(exp.note, patterns);
    }
    for (const tip of sanitizedTrip.guide.tips) {
      tip.title = scrubSensitiveText(tip.title, patterns);
      if (tip.points) {
        tip.points = tip.points.map((pt) => scrubSensitiveText(pt, patterns));
      }
    }
    for (const contact of sanitizedTrip.guide.emergency.contacts) {
      contact.label = scrubSensitiveText(contact.label, patterns);
      if (contact.note) {
        contact.note = scrubSensitiveText(contact.note, patterns);
      }
    }
    if (sanitizedTrip.guide.emergency.insurance) {
      if (sanitizedTrip.guide.emergency.insurance.provider) {
        sanitizedTrip.guide.emergency.insurance.provider = scrubSensitiveText(
          sanitizedTrip.guide.emergency.insurance.provider,
          patterns
        );
      }
      if (sanitizedTrip.guide.emergency.insurance.hotline) {
        sanitizedTrip.guide.emergency.insurance.hotline = scrubSensitiveText(
          sanitizedTrip.guide.emergency.insurance.hotline,
          patterns
        );
      }
      if (sanitizedTrip.guide.emergency.insurance.coverageSummary) {
        sanitizedTrip.guide.emergency.insurance.coverageSummary = scrubSensitiveText(
          sanitizedTrip.guide.emergency.insurance.coverageSummary,
          patterns
        );
      }
    }
    for (const entry of sanitizedTrip.journal) {
      if (entry.title) entry.title = scrubSensitiveText(entry.title, patterns);
      entry.content = scrubSensitiveText(entry.content, patterns);
    }
    if (sanitizedTrip.wishlist && sanitizedTrip.wishlist.length > 0) {
      for (const item of sanitizedTrip.wishlist) {
        item.title = scrubSensitiveText(item.title, patterns);
        if (item.area) item.area = scrubSensitiveText(item.area, patterns);
        if (item.location) item.location = scrubSensitiveText(item.location, patterns);
        if (item.summary) item.summary = scrubSensitiveText(item.summary, patterns);
        if (item.note) item.note = scrubSensitiveText(item.note, patterns);
        if (item.costNote) item.costNote = scrubSensitiveText(item.costNote, patterns);
        if (item.links) {
          const safeLinks = [];
          for (const link of item.links) {
            if (containsKnownSecret(link.url, patterns)) {
              stats.removedIdentityFields += 1;
              continue;
            }
            safeLinks.push({
              ...link,
              label: scrubSensitiveText(link.label, patterns),
            });
          }
          item.links = safeLinks;
        }
      }
    }
  }

  if (opts.stripFinanceAndJournal) {
    stats.removedExpenses = sanitizedTrip.expenses.length;
    sanitizedTrip.expenses = [];

    stats.removedJournals = sanitizedTrip.journal.length;
    sanitizedTrip.journal = [];

    for (const day of sanitizedTrip.days) {
      if (day.dayNotes !== undefined) {
        delete day.dayNotes;
      }
    }

    delete sanitizedTrip.currency.budgetTotal;
    delete sanitizedTrip.currency.budgetByCategory;
  }

  if (opts.stripVoucherBlobsAndPolicy) {
    for (const doc of sanitizedTrip.vault.documents) {
      if (doc.blobKey) {
        stats.removedBlobs += 1;
      }
      delete doc.blobKey;
      delete doc.mimeType;
      delete doc.createdAt;
    }

    if (sanitizedTrip.guide.emergency.insurance?.policyInfo?.trim()) {
      stats.removedIdentityFields += 1;
      delete sanitizedTrip.guide.emergency.insurance.policyInfo;
    }
  }

  if (opts.resetChecks) {
    for (const day of sanitizedTrip.days) {
      for (const act of day.activities) {
        if (act.completed) {
          stats.resetCheckCount += 1;
        }
        act.completed = false;
      }
      for (const carry of day.dailyCarry) {
        if (carry.checked) {
          stats.resetCheckCount += 1;
        }
        carry.checked = false;
      }
    }

    for (const sec of sanitizedTrip.checklists.preTrip) {
      for (const item of sec.items) {
        if (item.checked) {
          stats.resetCheckCount += 1;
        }
        item.checked = false;
      }
    }

    for (const sec of sanitizedTrip.checklists.packing) {
      for (const item of sec.items) {
        if (item.checked) {
          stats.resetCheckCount += 1;
        }
        item.checked = false;
      }
    }
  }

  return { sanitizedTrip, stats };
}

export function formatSanitizedItineraryText(sanitizedTrip: Trip): string {
  const lines: string[] = [];

  lines.push(`# ${sanitizedTrip.title}`);
  if (sanitizedTrip.subtitle?.trim()) {
    lines.push(sanitizedTrip.subtitle.trim());
  }
  lines.push(
    `📍 目的地：${sanitizedTrip.destination} ｜ 📅 ${sanitizedTrip.startDate} ~ ${sanitizedTrip.endDate}（共 ${sanitizedTrip.days.length} 天）`
  );
  lines.push('');

  // Overview highlights
  const overview = sanitizedTrip.overview;
  if (overview && (overview.strategy || overview.pacingNote || (overview.highlights?.length ?? 0) > 0)) {
    lines.push('## ✨ 行程亮点与节奏');
    if (overview.strategy?.trim()) lines.push(`- 策略：${overview.strategy.trim()}`);
    if (overview.pacingNote?.trim()) lines.push(`- 节奏：${overview.pacingNote.trim()}`);
    for (const h of overview.highlights ?? []) {
      if (h.trim()) lines.push(`- ${h.trim()}`);
    }
    lines.push('');
  }

  // Accommodation areas (strictly no codes/loyalty/contact info)
  if (sanitizedTrip.vault.hotels.length > 0) {
    lines.push('## 🏨 住宿参考');
    for (const h of sanitizedTrip.vault.hotels) {
      const span = `${h.checkIn} ~ ${h.checkOut}（${h.nights} 晚）`;
      lines.push(`- **${h.name}** · ${span}${h.address ? `｜${h.address}` : ''}`);
    }
    lines.push('');
  }

  // Daily timeline
  for (const day of sanitizedTrip.days) {
    lines.push(
      `## Day ${day.dayNumber} · ${day.date}${day.weekday ? ` ${day.weekday}` : ''}｜${day.title}`
    );
    if (day.subtitle?.trim()) {
      lines.push(`> ${day.subtitle.trim()}`);
    }

    for (const act of day.activities) {
      const timeRange = act.endTime ? `${act.time}-${act.endTime}` : act.time;
      const loc = act.location?.trim() ? `（${act.location.trim()}）` : '';
      const activeAlt = act.activeAlternativeId
        ? act.alternatives?.find((a) => a.id === act.activeAlternativeId)
        : undefined;
      const primaryTitle = activeAlt ? activeAlt.title : act.title;
      const primarySummary = activeAlt ? activeAlt.summary : act.summary;
      const primaryLoc = activeAlt?.location?.trim()
        ? `（${activeAlt.location.trim()}）`
        : loc;

      lines.push(
        `- **${timeRange}** ${primaryTitle}${primaryLoc}${primarySummary ? `：${primarySummary}` : ''}`
      );

      if (act.alternatives && act.alternatives.length > 0) {
        for (const alt of act.alternatives) {
          if (activeAlt && alt.id === activeAlt.id) continue;
          const altLoc = alt.location?.trim() ? `（${alt.location.trim()}）` : '';
          lines.push(
            `  - 备选（${alt.label}）：${alt.title}${altLoc}${alt.summary ? ` — ${alt.summary}` : ''}`
          );
        }
        if (activeAlt) {
          lines.push(
            `  - 备选（${act.planLabel?.trim() || '原主方案'}）：${act.title}${loc}${act.summary ? ` — ${act.summary}` : ''}`
          );
        }
      }
    }

    if (day.meals.length > 0) {
      lines.push('');
      lines.push('**餐饮推荐**');
      for (const meal of day.meals) {
        const mealType = MEAL_TYPE_LABELS[meal.type] ?? meal.type;
        const metaParts = [meal.time, meal.priceRange, meal.address].filter(Boolean);
        lines.push(
          `- [${mealType}] ${meal.title}${metaParts.length > 0 ? `（${metaParts.join(' · ')}）` : ''}`
        );
        if (meal.options && meal.options.length > 0) {
          const optText = meal.options.map((o) => o.name).join(' / ');
          lines.push(`  - 备选餐厅：${optText}`);
        }
      }
    }

    lines.push('');
  }

  // Tips & pitfalls
  if (sanitizedTrip.guide.tips.length > 0) {
    lines.push('## 💡 行前与避坑要点');
    for (const tip of sanitizedTrip.guide.tips) {
      lines.push(`### ${tip.title}`);
      for (const pt of tip.points) {
        if (pt.trim()) lines.push(`- ${pt.trim()}`);
      }
    }
    lines.push('');
  }

  // Unscheduled wishlist
  if (sanitizedTrip.wishlist && sanitizedTrip.wishlist.length > 0) {
    lines.push('## ⭐ 待定灵感池');
    for (const item of sanitizedTrip.wishlist) {
      const areaPrefix = item.area?.trim() ? `[${item.area.trim()}] ` : '';
      const locSuffix = item.location?.trim() ? `（${item.location.trim()}）` : '';
      const meta = [item.summary?.trim(), item.note?.trim(), item.costNote?.trim()]
        .filter(Boolean)
        .join(' · ');
      lines.push(`- ${areaPrefix}**${item.title}**${locSuffix}${meta ? `：${meta}` : ''}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim();
}
