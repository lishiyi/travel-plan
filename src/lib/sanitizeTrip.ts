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

function isUniversalShortEmergencyNumber(raw: string): boolean {
  const compact = raw.replace(/[\s\-()]/g, '');
  return /^#?\d{3,4}$/.test(compact);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scrubKnownSecretsInString(text: string, patterns: RegExp[]): string {
  let out = text;
  for (const re of patterns) {
    out = out.replace(re, '[已脱敏]');
  }
  return out;
}

function containsKnownSecret(text: string, patterns: RegExp[]): boolean {
  for (const re of patterns) {
    re.lastIndex = 0;
    if (re.test(text)) {
      re.lastIndex = 0;
      return true;
    }
  }
  return false;
}

function stripUrlQueryParams(rawUrl: string): { url: string; stripped: boolean } {
  const trimmed = rawUrl.trim();
  if (!trimmed || !trimmed.includes('?')) {
    return { url: rawUrl, stripped: false };
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.search) {
      return { url: rawUrl, stripped: false };
    }
    parsed.search = '';
    return { url: parsed.toString(), stripped: true };
  } catch {
    const stripped = trimmed.replace(/\?[^#]*/, '');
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
  const collectSecret = (raw?: string) => {
    const trimmed = raw?.trim();
    if (trimmed && trimmed.length >= 4) {
      collectedSecrets.add(trimmed);
    }
  };

  if (opts.stripCodesAndIdentity) {
    // Flights
    for (const flight of sanitizedTrip.vault.flights) {
      if (flight.confirmationCode && flight.confirmationCode.trim()) {
        collectSecret(flight.confirmationCode);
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
        collectSecret(hotel.confirmationCode);
        stats.removedCodes += 1;
        delete hotel.confirmationCode;
      }
      if (hotel.loyaltyNumber && hotel.loyaltyNumber.trim()) {
        collectSecret(hotel.loyaltyNumber);
        stats.removedIdentityFields += 1;
        delete hotel.loyaltyNumber;
      }
      if (hotel.contactEmail && hotel.contactEmail.trim()) {
        collectSecret(hotel.contactEmail);
        stats.removedIdentityFields += 1;
        delete hotel.contactEmail;
      }
      if (hotel.contactPhone && hotel.contactPhone.trim()) {
        collectSecret(hotel.contactPhone);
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
        collectSecret(booking.confirmationCode);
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
            collectSecret(contact.phone);
            stats.removedIdentityFields += 1;
            delete contact.phone;
          }
          if (contact.whatsapp && contact.whatsapp.trim()) {
            collectSecret(contact.whatsapp);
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
          collectSecret(act.confirmationCode);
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
              collectSecret(alt.confirmationCode);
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
          collectSecret(meal.confirmationCode);
          stats.removedCodes += 1;
          delete meal.confirmationCode;
        }
        if (meal.bookedUnder && meal.bookedUnder.trim()) {
          collectSecret(meal.bookedUnder);
          stats.removedIdentityFields += 1;
          delete meal.bookedUnder;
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
      collectSecret(sanitizedTrip.guide.emergency.insurance.policyInfo);
      stats.removedIdentityFields += 1;
      delete sanitizedTrip.guide.emergency.insurance.policyInfo;
    }

    // Emergency contacts: keep only universal short emergency numbers (e.g., 911 / 110 / 119)
    const originalContacts = sanitizedTrip.guide.emergency.contacts ?? [];
    const filteredContacts = originalContacts.filter((c) =>
      isUniversalShortEmergencyNumber(c.number)
    );
    const removedContactsCount = originalContacts.length - filteredContacts.length;
    if (removedContactsCount > 0) {
      stats.removedIdentityFields += removedContactsCount;
    }
    sanitizedTrip.guide.emergency.contacts = filteredContacts;

    // Scrub any exact collected confirmation codes / loyalty numbers / contacts / policy numbers echoed inside free-text fields
    if (collectedSecrets.size > 0) {
      const patterns = Array.from(collectedSecrets)
        .sort((a, b) => b.length - a.length)
        .map((s) => new RegExp(escapeRegExp(s), 'g'));

      if (sanitizedTrip.overview) {
        if (sanitizedTrip.overview.strategy) {
          sanitizedTrip.overview.strategy = scrubKnownSecretsInString(
            sanitizedTrip.overview.strategy,
            patterns
          );
        }
        if (sanitizedTrip.overview.pacingNote) {
          sanitizedTrip.overview.pacingNote = scrubKnownSecretsInString(
            sanitizedTrip.overview.pacingNote,
            patterns
          );
        }
        if (sanitizedTrip.overview.highlights) {
          sanitizedTrip.overview.highlights = sanitizedTrip.overview.highlights.map((h) =>
            scrubKnownSecretsInString(h, patterns)
          );
        }
      }

      for (const day of sanitizedTrip.days) {
        if (day.dayNotes) {
          day.dayNotes = scrubKnownSecretsInString(day.dayNotes, patterns);
        }
        if (day.alerts) {
          for (const alert of day.alerts) {
            alert.title = scrubKnownSecretsInString(alert.title, patterns);
            alert.body = scrubKnownSecretsInString(alert.body, patterns);
          }
        }
        for (const carry of day.dailyCarry) {
          carry.text = scrubKnownSecretsInString(carry.text, patterns);
          if (carry.note) carry.note = scrubKnownSecretsInString(carry.note, patterns);
        }
        for (const act of day.activities) {
          act.summary = scrubKnownSecretsInString(act.summary, patterns);
          if (act.costNote) {
            act.costNote = scrubKnownSecretsInString(act.costNote, patterns);
          }
          if (act.details) {
            act.details = act.details.map((d) => scrubKnownSecretsInString(d, patterns));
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
                label: scrubKnownSecretsInString(link.label, patterns),
              });
            }
            act.links = safeLinks;
          }
          if (act.alternatives) {
            for (const alt of act.alternatives) {
              alt.summary = scrubKnownSecretsInString(alt.summary, patterns);
              if (alt.costNote) {
                alt.costNote = scrubKnownSecretsInString(alt.costNote, patterns);
              }
              if (alt.details) {
                alt.details = alt.details.map((d) => scrubKnownSecretsInString(d, patterns));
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
                    label: scrubKnownSecretsInString(link.label, patterns),
                  });
                }
                alt.links = safeLinks;
              }
            }
          }
        }
        for (const meal of day.meals) {
          if (meal.notes) meal.notes = scrubKnownSecretsInString(meal.notes, patterns);
          if (meal.options) {
            for (const opt of meal.options) {
              opt.description = scrubKnownSecretsInString(opt.description, patterns);
            }
          }
        }
      }

      for (const flight of sanitizedTrip.vault.flights) {
        if (flight.notes) {
          flight.notes = flight.notes.map((n) => scrubKnownSecretsInString(n, patterns));
        }
      }
      for (const hotel of sanitizedTrip.vault.hotels) {
        if (hotel.perks) {
          hotel.perks = hotel.perks.map((p) => scrubKnownSecretsInString(p, patterns));
        }
        if (hotel.warnings) {
          hotel.warnings = hotel.warnings.map((w) => scrubKnownSecretsInString(w, patterns));
        }
      }
      for (const booking of sanitizedTrip.vault.bookings) {
        if (booking.pickupPoint) {
          booking.pickupPoint = scrubKnownSecretsInString(booking.pickupPoint, patterns);
        }
        if (booking.instructions) {
          booking.instructions = booking.instructions.map((n) =>
            scrubKnownSecretsInString(n, patterns)
          );
        }
        if (booking.requiredItems) {
          booking.requiredItems = booking.requiredItems.map((r) =>
            scrubKnownSecretsInString(r, patterns)
          );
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
              label: scrubKnownSecretsInString(contact.label, patterns),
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
        doc.title = scrubKnownSecretsInString(doc.title, patterns);
        if (doc.note) {
          doc.note = scrubKnownSecretsInString(doc.note, patterns);
        }
      }
      for (const sec of [...sanitizedTrip.checklists.preTrip, ...sanitizedTrip.checklists.packing]) {
        for (const item of sec.items) {
          item.text = scrubKnownSecretsInString(item.text, patterns);
          if (item.note) item.note = scrubKnownSecretsInString(item.note, patterns);
        }
      }
      for (const tip of sanitizedTrip.guide.tips) {
        if (tip.points) {
          tip.points = tip.points.map((pt) => scrubKnownSecretsInString(pt, patterns));
        }
      }
      for (const exp of sanitizedTrip.expenses) {
        exp.title = scrubKnownSecretsInString(exp.title, patterns);
        if (exp.note) exp.note = scrubKnownSecretsInString(exp.note, patterns);
      }
      for (const entry of sanitizedTrip.journal) {
        if (entry.title) entry.title = scrubKnownSecretsInString(entry.title, patterns);
        entry.content = scrubKnownSecretsInString(entry.content, patterns);
      }
      if (sanitizedTrip.wishlist && sanitizedTrip.wishlist.length > 0) {
        for (const item of sanitizedTrip.wishlist) {
          item.title = scrubKnownSecretsInString(item.title, patterns);
          if (item.summary) item.summary = scrubKnownSecretsInString(item.summary, patterns);
          if (item.note) item.note = scrubKnownSecretsInString(item.note, patterns);
          if (item.costNote) item.costNote = scrubKnownSecretsInString(item.costNote, patterns);
          if (item.links) {
            const safeLinks = [];
            for (const link of item.links) {
              if (containsKnownSecret(link.url, patterns)) {
                stats.removedIdentityFields += 1;
                continue;
              }
              safeLinks.push({
                ...link,
                label: scrubKnownSecretsInString(link.label, patterns),
              });
            }
            item.links = safeLinks;
          }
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
