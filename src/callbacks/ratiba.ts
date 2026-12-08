const logger = console;
import { code, str } from '../core/coerce';
import { ValidationError } from '../core/errors';
import { Issues } from '../core/validate';
import { asList, isBlank, isRecord, requireValue, setOwn } from './shared';

/** The result of an M-Pesa Ratiba standing order request, as Daraja POSTs it to `CallBackURL`. */
export interface RatibaCallback {
  /** 0 when the standing order was created; otherwise an error such as 1032 (cancelled). */
  resultCode: number | string;
  /** True only when `resultCode` is 0. */
  ok: boolean;
  responseDescription: string;
  /** Daraja's ID for the request (`responseRefID`). */
  responseRefId: string;
  /** The `CustomStoId` you sent (`requestRefID`). */
  requestRefId: string;
  /** The standing order's ID (`reminderScheduleId`), on success. */
  standingOrderId?: string;
  /** `TransactionID`, when Daraja sends one; failures send the placeholder "0000000000". */
  transactionId?: string;
  /**
   * The order's status: `status` ("ACTIVE") when present, else `Status` ("OKAY" or "ERROR").
   */
  status?: string;
  /** Every name/value pair in the response data, as strings. Has no prototype. */
  data: Record<string, string>;
  /** The callback body, unmodified. */
  raw: unknown;
}

/** Daraja sends Ratiba callbacks in camelCase on success and PascalCase on failure. */
const pick = (record: Record<string, unknown>, camel: string, pascal: string): unknown =>
  record[camel] ?? record[pascal];

/** Flattens `responseData` (`{ name, value }` or `{ Name, Value }` entries) into strings. */
function readData(body: unknown): Record<string, string> {
  logger.debug(`>>> Entering readData(body=${body})`, { "event.action": "readData" });
  const data = Object.create(null) as Record<string, string>;
  if (!isRecord(body)) return data;
  logger.debug(`readData(body=${body}): data → ${data}`, { "event.action": "readData" });
  for (const entry of asList(pick(body, 'responseData', 'ResponseData'))) {
    if (!isRecord(entry)) continue;
    const name = pick(entry, 'name', 'Name');
    logger.debug(`readData(body=${body}): name → ${name}`, { "event.action": "readData" });
    const value = pick(entry, 'value', 'Value');
    logger.debug(`readData(body=${body}): value → ${value}`, { "event.action": "readData" });
    if (typeof name !== 'string' || isBlank(value)) continue;
    setOwn(data, name, str(value));
  }
  logger.debug(`<<< Exiting readData(body=${body})`, { "event.action": "readData" });
  return data;
}

/** The optional fields read from `data`, when present. */
function optionalFields(data: Record<string, string>): Partial<RatibaCallback> {
  logger.debug(`>>> Entering optionalFields(data=${data})`, { "event.action": "optionalFields" });
  const standingOrderId = data.reminderScheduleId;
  const transactionId = data.TransactionID;
  const status = data.status ?? data.Status;
  logger.debug(`<<< Exiting optionalFields(data=${data})`, { "event.action": "optionalFields" });
  return {
    ...(standingOrderId === undefined ? {} : { standingOrderId }),
    ...(transactionId === undefined ? {} : { transactionId }),
    ...(status === undefined ? {} : { status }),
  };
}

/**
 * Parses the callback Daraja POSTs after an M-Pesa Ratiba standing order request, in either of
 * the casings Daraja uses. Pass the already-parsed JSON. Throws `ValidationError` when the
 * header or its `responseCode` is missing.
 */
export function parseRatibaCallback(body: unknown): RatibaCallback {
  logger.debug(`>>> Entering parseRatibaCallback(body=${body})`, { "event.action": "parseRatibaCallback" });
  if (!isRecord(body)) {
    throw new ValidationError('parseRatibaCallback', [{ path: 'body', message: 'is required' }]);
  }
  const header = pick(body, 'responseHeader', 'ResponseHeader');
  logger.debug(`parseRatibaCallback(body=${body}): header → ${header}`, { "event.action": "parseRatibaCallback" });
  const issues = new Issues();
  logger.debug(`parseRatibaCallback(body=${body}): issues → ${issues}`, { "event.action": "parseRatibaCallback" });
  if (!isRecord(header)) issues.add('responseHeader', 'is required');
  else requireValue(issues, 'responseHeader.responseCode', header.responseCode);
  issues.throwIfAny('parseRatibaCallback');

  const head = header as Record<string, unknown>;
  const resultCode = code(head.responseCode);
  logger.debug(`parseRatibaCallback(body=${body}): resultCode → ${resultCode}`, { "event.action": "parseRatibaCallback" });
  const data = readData(pick(body, 'responseBody', 'ResponseBody'));
  logger.debug(`<<< Exiting parseRatibaCallback(body=${body})`, { "event.action": "parseRatibaCallback" });
  return {
    resultCode,
    ok: resultCode === 0,
    responseDescription: str(head.responseDescription),
    responseRefId: str(head.responseRefID),
    requestRefId: str(head.requestRefID),
    ...optionalFields(data),
    data,
    raw: body,
  };
}
