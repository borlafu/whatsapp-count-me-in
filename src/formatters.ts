import { MIN_GROUP_SIZE, type Participant } from './Database.js';
import { t, type Locale } from './i18n.js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

/** Shared helper: formats groups output. Returns empty string if not enough participants. */
export function formatGroups(
  groups: Participant[][],
  membersPerGroup: number,
  locale: Locale,
  tFn: typeof t
): string {
  const totalParticipants = groups.reduce((sum, g) => sum + g.length, 0);
  if (totalParticipants < 2) return '';

  let text = `${tFn(locale, 'groupsHeader', membersPerGroup)}\n`;
  groups.forEach((group, i) => {
    text += `\n${tFn(locale, 'groupLabel', i + 1)}\n`;
    group.forEach(p => {
      const displayName = p.invited_by
        ? tFn(locale, 'statusGuest', p.user_name, p.invited_by_name || 'Admin')
        : p.user_name;
      text += `- ${displayName}\n`;
    });
  });
  return text;
}

/**
 * Formats a UTC ISO string as a human-readable date in the given timezone.
 *
 * The locale is required on purpose. Defaulting it to English is what put an
 * English date inside a Spanish event announcement: the caller simply omitted
 * the argument and nothing complained.
 */
export function formatEventDate(eventAt: string, timezone: string, locale: Locale): string {
  const date = new Date(eventAt);
  const intlLocale = locale === 'es' ? 'es-ES' : 'en-GB';

  const datePart = new Intl.DateTimeFormat(intlLocale, {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);
  const timePart = new Intl.DateTimeFormat(intlLocale, {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return `${datePart} · ${timePart}`;
}

/** Converts a local date/time string + IANA timezone to a UTC ISO string. */
export function localToUtc(dateStr: string, timeStr: string, timezone: string): string | null {
  try {
    // Validate the date/time string parses at all
    const naive = new Date(`${dateStr}T${timeStr}:00`);
    if (isNaN(naive.getTime())) return null;

    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });

    // Treat the input as if it were UTC, then measure the offset the TZ applies
    const testDate = new Date(`${dateStr}T${timeStr}:00Z`);
    const parts = formatter.formatToParts(testDate);
    const p: Record<string, string> = {};
    for (const part of parts) p[part.type] = part.value;
    const localInTz = new Date(`${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}:${p['second']}Z`);
    const offsetMs = testDate.getTime() - localInTz.getTime();
    const result = new Date(testDate.getTime() + offsetMs);

    // Round-trip verification: format the result back in the target TZ and
    // confirm it matches the requested local time. This catches DST gaps
    // (e.g. 2:30 AM during spring-forward) where the input time doesn't exist.
    const verifyParts = formatter.formatToParts(result);
    const vp: Record<string, string> = {};
    for (const part of verifyParts) vp[part.type] = part.value;
    const verifyTime = `${vp['hour']}:${vp['minute']}`;
    const normalizedInput = timeStr.padStart(5, '0');
    if (verifyTime !== normalizedInput) return null;

    return result.toISOString();
  } catch {
    return null;
  }
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Average month length, so "4 months" lines up with the calendar over a year. */
const MONTH_MS = 30.44 * 24 * 60 * 60 * 1000;
/** Absences this long or longer read better in months than in weeks. */
const MONTHS_FROM_WEEKS = 8;

/**
 * Describes how long someone has been away, e.g. "3 semanas" or "4 months".
 * Clamped to at least one week: a shorter gap would read as "0 weeks away".
 */
export function formatAbsenceGap(gapMs: number, locale: Locale, tFn: typeof t): string {
  // Math.max(1, NaN) is NaN, so an unparseable date would print "NaN weeks".
  if (!Number.isFinite(gapMs)) return tFn(locale, 'gapWeeks', 1);

  const weeks = Math.max(1, Math.floor(gapMs / WEEK_MS));
  if (weeks < MONTHS_FROM_WEEKS) {
    return tFn(locale, 'gapWeeks', weeks);
  }
  return tFn(locale, 'gapMonths', Math.max(1, Math.round(gapMs / MONTH_MS)));
}

/** Returns a countdown string like "2d 4h" or "3h 20m". */
export function formatCountdown(msUntil: number): string {
  const totalMin = Math.floor(msUntil / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/**
 * Parses a whole positive integer from user input. Returns null unless the
 * entire string is digits, so `parseInt` quirks cannot leak through: "abc"
 * would yield NaN, "12abc" would silently truncate to 12, and "0x10" would be
 * read as hexadecimal.
 */
export function parsePositiveInt(s: string | undefined): number | null {
  if (!s || !/^\d+$/.test(s.trim())) return null;
  const value = Number(s.trim());
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

/** Parses a team size for !groups / !autogroup. Returns null below MIN_GROUP_SIZE or when not a whole number. */
export function parseGroupSize(s: string | undefined): number | null {
  const value = parsePositiveInt(s);
  return value !== null && value >= MIN_GROUP_SIZE ? value : null;
}

/** Parses an offset string like "1h", "30m", "2h30m" into minutes. Returns null if invalid. */
export function parseOffsetToMinutes(s: string): number | null {
  const match = s.match(/^(?:(\d+)h)?(?:(\d+)m)?$/i);
  if (!match || (!match[1] && !match[2])) return null;
  return (parseInt(match[1] ?? '0') * 60) + parseInt(match[2] ?? '0');
}

/**
 * Longest repeat period accepted. Beyond a year a typo like "9999999w" would
 * schedule an event in the year 193680, and far enough out the date maths
 * throws "Invalid time value".
 */
export const MAX_PERIOD_DAYS = 365;

/** Parses a period like "3d" or "2w" into days. Returns null if invalid or longer than a year. */
export function parsePeriodToDays(s: string): number | null {
  const match = s.trim().match(/^(\d+)([dw])$/i);
  if (!match) return null;
  const days = Number(match[1]) * (match[2]!.toLowerCase() === 'w' ? 7 : 1);
  return Number.isSafeInteger(days) && days > 0 && days <= MAX_PERIOD_DAYS ? days : null;
}

const PERIOD_UNITS: Record<Locale, { day: [string, string]; week: [string, string] }> = {
  en: { day: ['day', 'days'], week: ['week', 'weeks'] },
  es: { day: ['día', 'días'], week: ['semana', 'semanas'] },
};

/** "7" becomes "1 week" and "3" becomes "3 days", so "1w" is not shown back as "7 days". */
export function formatPeriod(days: number, locale: Locale): string {
  const units = PERIOD_UNITS[locale];
  const [count, [one, many]] = days % 7 === 0 ? [days / 7, units.week] : [days, units.day];
  return `${count} ${count === 1 ? one : many}`;
}

/** 480 becomes "8h", 90 becomes "1h 30m", 45 becomes "45m". */
export function formatOffset(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 ? `${hours}h` : '', rest > 0 ? `${rest}m` : ''].filter(Boolean).join(' ');
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Moves an event `days` calendar days later, keeping its wall-clock time in
 * `timezone`: a 19:00 game stays at 19:00 across a DST change, where adding
 * 24h multiples to the UTC instant would drift it to 18:00 or 20:00.
 */
export function addDaysLocal(eventAt: string, timezone: string, days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(eventAt));
  const p: Record<string, string> = {};
  for (const part of parts) p[part.type] = part.value;

  const day = new Date(Date.UTC(Number(p['year']), Number(p['month']) - 1, Number(p['day']) + days))
    .toISOString().slice(0, 10);
  // null only when the shifted local time falls in a DST gap; plain 24h steps are close enough then.
  return localToUtc(day, `${p['hour']}:${p['minute']}`, timezone)
    ?? new Date(Date.parse(eventAt) + days * DAY_MS).toISOString();
}

/**
 * Formats bare international digits (as found in a WhatsApp JID) for display,
 * e.g. "34699829036" -> "+34 699 82 90 36". Returns the input unchanged when
 * it is not a possible phone number.
 */
export function formatPhoneNumber(digits: string): string {
  const phone = parsePhoneNumberFromString(`+${digits}`);
  return phone?.isPossible() ? phone.formatInternational() : digits;
}
