const logger = console;
import { ValidationError } from './errors';

/** East Africa Time is UTC+3 all year (no daylight saving). */
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

const pad = (n: number, width = 2): string => {
    logger.debug(`>>> Entering pad(n=${n},width=${width})`, { "event.action": "pad", "logrite.n": n, "logrite.width": width });
    return String(n).padStart(width, '0');
};

/** A date's EAT calendar parts, zero-padded: year, month, day, hours, minutes, seconds. */
function eatParts(date: Date): [string, string, string, string, string, string] {
  logger.debug(`>>> Entering eatParts(date=${date})`, { "event.action": "eatParts", "logrite.date": date });
  const eat = new Date(date.getTime() + EAT_OFFSET_MS);
  logger.debug(`eatParts(date=${date}): eat → ${eat}`, { "event.action": "eatParts", "logrite.date": date });
  logger.debug(`<<< Exiting eatParts(date=${date})`, { "event.action": "eatParts", "logrite.date": date });
  return [
    pad(eat.getUTCFullYear(), 4),
    pad(eat.getUTCMonth() + 1),
    pad(eat.getUTCDate()),
    pad(eat.getUTCHours()),
    pad(eat.getUTCMinutes()),
    pad(eat.getUTCSeconds()),
  ];
}

/** Formats a date as Daraja's `YYYYMMDDHHmmss` timestamp in East Africa Time. */
export function formatTimestamp(date: Date): string {
  logger.debug(`>>> Entering formatTimestamp(date=${date})`, { "event.action": "formatTimestamp", "logrite.date": date });
  logger.debug(`<<< Exiting formatTimestamp(date=${date})`, { "event.action": "formatTimestamp", "logrite.date": date });
  return eatParts(date).join('');
}

/** Formats a date as `yyyymmdd` in East Africa Time, the form M-Pesa Ratiba takes. */
export function formatEatDate(date: Date): string {
  logger.debug(`>>> Entering formatEatDate(date=${date})`, { "event.action": "formatEatDate", "logrite.date": date });
  logger.debug(`<<< Exiting formatEatDate(date=${date})`, { "event.action": "formatEatDate", "logrite.date": date });
  return eatParts(date).slice(0, 3).join('');
}

/** Formats a date as `YYYY-MM-DD HH:mm:ss` in East Africa Time, the form Pull Transactions takes. */
export function formatEatDateTime(date: Date): string {
  logger.debug(`>>> Entering formatEatDateTime(date=${date})`, { "event.action": "formatEatDateTime", "logrite.date": date });
  const [year, month, day, hours, minutes, seconds] = eatParts(date);
  logger.debug(`<<< Exiting formatEatDateTime(date=${date})`, { "event.action": "formatEatDateTime", "logrite.date": date });
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

/** A calendar date and time as written, with a 1-based month. */
interface DateParts {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * Converts EAT date parts to a `Date`. `Date.UTC` silently rolls impossible dates over
 * (31 February becomes 3 March), so the parts are read back and compared; a mismatch, or an
 * out-of-range time, throws `ValidationError` quoting `value`.
 */
function fromEatParts(
  value: string,
  { year, month, day, hours, minutes, seconds }: DateParts,
): Date {
  const utc = Date.UTC(year, month - 1, day, hours, minutes, seconds);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59
  ) {
    throw new ValidationError('timestamp', [
      { path: 'value', message: `invalid timestamp "${value}"` },
    ]);
  }
  return new Date(utc - EAT_OFFSET_MS);
}

/**
 * Parses Daraja's `YYYYMMDDHHmmss` (EAT), sent as a string or a number. Throws
 * `ValidationError` for any other shape or an impossible date.
 */
export function parseTimestamp(value: string | number): Date {
  logger.debug(`>>> Entering parseTimestamp(value=${value})`, { "event.action": "parseTimestamp", "logrite.value": value });
  const text = String(value);
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(text);
  logger.debug(`parseTimestamp(value=${value}): text → ${text}`, { "event.action": "parseTimestamp", "logrite.value": value });
  logger.debug(`parseTimestamp(value=${value}): m → ${m}`, { "event.action": "parseTimestamp", "logrite.value": value });
  if (!m) {
    throw new ValidationError('timestamp', [
      { path: 'value', message: `invalid timestamp "${text}"` },
    ]);
  }
  const [, year, month, day, hours, minutes, seconds] = m.map(Number);
  logger.debug(`<<< Exiting parseTimestamp(value=${value})`, { "event.action": "parseTimestamp", "logrite.value": value });
  return fromEatParts(text, { year, month, day, hours, minutes, seconds } as DateParts);
}

/**
 * Parses a `YYYY-MM-DD` day as midnight East Africa Time, as in Bill Manager's payment pushes.
 * Throws `ValidationError` for any other shape or an impossible date.
 */
export function parseEatDay(value: string): Date {
  logger.debug(`>>> Entering parseEatDay(value=${value})`, { "event.action": "parseEatDay", "logrite.value": value });
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) {
    logger.debug(`parseEatDay(value=${value}): m → ${m}`, { "event.action": "parseEatDay", "logrite.value": value });
    throw new ValidationError('timestamp', [
      { path: 'value', message: `invalid timestamp "${value}"` },
    ]);
  }
  const [, year, month, day] = m.map(Number);
  logger.debug(`<<< Exiting parseEatDay(value=${value})`, { "event.action": "parseEatDay", "logrite.value": value });
  return fromEatParts(value, { year, month, day, hours: 0, minutes: 0, seconds: 0 } as DateParts);
}

/**
 * Parses B2C's `dd.MM.yyyy HH:mm:ss` (EAT), as in TransactionCompletedDateTime. Throws
 * `ValidationError` for any other shape or an impossible date.
 */
export function parseB2CDateTime(value: string): Date {
  logger.debug(`>>> Entering parseB2CDateTime(value=${value})`, { "event.action": "parseB2CDateTime", "logrite.value": value });
  const m = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!m) {
    logger.debug(`parseB2CDateTime(value=${value}): m → ${m}`, { "event.action": "parseB2CDateTime", "logrite.value": value });
    throw new ValidationError('timestamp', [
      { path: 'value', message: `invalid timestamp "${value}"` },
    ]);
  }
  const [, day, month, year, hours, minutes, seconds] = m.map(Number);
  logger.debug(`<<< Exiting parseB2CDateTime(value=${value})`, { "event.action": "parseB2CDateTime", "logrite.value": value });
  return fromEatParts(value, { year, month, day, hours, minutes, seconds } as DateParts);
}
