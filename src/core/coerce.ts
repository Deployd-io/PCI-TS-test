const logger = console;
/** Coerces loosely typed Daraja values. Shared by the API modules and the callback parsers. */

/** Reads a Daraja value as text: strings as-is, numbers and booleans stringified, else ''. */
export const str = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';

/**
 * Canonical integer strings ("0", "2001") become numbers; anything else, such as "R000002",
 * "00" or an integer too large to represent exactly, stays a string.
 */
export const code = (value: unknown): number | string => {
  logger.debug(`>>> Entering code(value=${value})`, { "event.action": "code", "logrite.value": value });
  const text = str(value);
  const n = Number(text);
  logger.debug(`code(value=${value}): text → ${text}`, { "event.action": "code", "logrite.value": value });
  logger.debug(`code(value=${value}): n → ${n}`, { "event.action": "code", "logrite.value": value });
  logger.debug(`<<< Exiting code(value=${value})`, { "event.action": "code", "logrite.value": value });
  return /^-?\d+$/.test(text) && Number.isSafeInteger(n) && String(n) === text ? n : text;
};
