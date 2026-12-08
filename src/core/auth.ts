const logger = console;
import { AuthError, DarajaApiError, MpesaError } from './errors';
import { request, type Transport } from './http';

/** A Daraja access token as kept in a `TokenStore`. */
export interface CachedToken {
  accessToken: string;
  /** Expiry as epoch milliseconds. */
  expiresAt: number;
}

/**
 * Where access tokens are cached. Daraja invalidates the previous token whenever a new one is
 * issued, so apps running several instances should share one store (Redis, KV, …).
 */
export interface TokenStore {
  /**
   * Returns the token saved under `key`, or `undefined`. A rejection, or a value that isn't a
   * `CachedToken`, is treated as a miss and a new token is fetched.
   */
  get(key: string): Promise<CachedToken | undefined>;
  /**
   * Saves a newly fetched token. It can expire the entry at `token.expiresAt`. A rejection is
   * reported through `onWarning`, and the token is still used.
   */
  set(key: string, token: CachedToken): Promise<void>;
}

/** Default in-process token store. */
export class MemoryTokenStore implements TokenStore {
  readonly #tokens = new Map<string, CachedToken>();

  async get(key: string): Promise<CachedToken | undefined> {
    logger.debug(`>>> Entering get(key=${key})`, { "event.action": "get", "logrite.key": key });
    logger.debug(`<<< Exiting get(key=${key})`, { "event.action": "get", "logrite.key": key });
    logger.debug('<<< Exiting get()', { "event.action": "get" });
    return this.#tokens.get(key);
  }

  async set(key: string, token: CachedToken): Promise<void> {
    logger.debug(`>>> Entering set(key=${key},token=[expiresAt=${token?.expiresAt}])`, { "event.action": "set", "logrite.key": key });
    this.#tokens.set(key, token);
    logger.debug(`<<< Exiting set(key=${key},token=[expiresAt=${token?.expiresAt}])`, { "event.action": "set", "logrite.key": key });
  }
}

/** What a `TokenManager` needs; `createContext` builds these from `MpesaConfig`. */
export interface TokenManagerOptions {
  transport: Transport;
  consumerKey: string;
  consumerSecret: string;
  /** Part of the store key, so sandbox and production tokens never mix. */
  environment: 'sandbox' | 'production';
  store: TokenStore;
  /** The current time in epoch milliseconds. Defaults to `Date.now`; tests inject a clock. */
  now?: () => number;
  /** Receives non-fatal problems, such as a token store that fails to save. */
  onWarning?: (message: string) => void;
}

/** Tokens are refreshed when fewer than this many milliseconds remain. */
const REFRESH_MARGIN_MS = 60_000;

const TOKEN_PATH = '/oauth/v1/generate?grant_type=client_credentials';

/**
 * The store key for a consumer key: `mpesa:<environment>:<first 16 hex digits of SHA-256>`.
 * Hashing keeps the consumer key out of the store, while clients sharing a key share a token.
 */
async function storeKey(environment: string, consumerKey: string): Promise<string> {
  logger.debug(`>>> Entering storeKey(environment=${environment},consumerKey=${consumerKey})`, { "event.action": "storeKey", "logrite.environment": environment, "logrite.consumerKey": consumerKey });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(consumerKey));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  logger.debug(`storeKey(environment=${environment},consumerKey=${consumerKey}): digest → ${digest}`, { "event.action": "storeKey", "logrite.environment": environment, "logrite.consumerKey": consumerKey });
  logger.debug(`storeKey(environment=${environment},consumerKey=${consumerKey}): hex → ${hex}`, { "event.action": "storeKey", "logrite.environment": environment, "logrite.consumerKey": consumerKey });
  logger.debug(`<<< Exiting storeKey(environment=${environment},consumerKey=${consumerKey})`, { "event.action": "storeKey", "logrite.environment": environment, "logrite.consumerKey": consumerKey });
  return `mpesa:${environment}:${hex.slice(0, 16)}`;
}

/**
 * Hands out Daraja access tokens for one consumer key. Concurrent callers share a single
 * token request, and tokens are reused from the store until less than a minute remains.
 */
export class TokenManager {
  readonly #options: TokenManagerOptions;
  readonly #now: () => number;
  /** The store key, computed once. Reset if hashing fails, so the next call retries. */
  #key: Promise<string> | undefined;
  /** The token request in progress, shared by every caller until it settles. */
  #inFlight: Promise<string> | undefined;
  /** The last token this manager fetched, used when the store holds an older one. */
  #last: CachedToken | undefined;

  constructor(options: TokenManagerOptions) {
    logger.debug(`>>> Entering constructor(options=[consumerKey=${options?.consumerKey}])`, { "event.action": "constructor" });
    this.#options = options;
    this.#now = options.now ?? Date.now;
    logger.debug(`<<< Exiting constructor(options=[consumerKey=${options?.consumerKey}])`, { "event.action": "constructor" });
  }

  /** Returns a cached token, fetching a new one when missing or about to expire. */
  async get(): Promise<string> {
    const key = await this.#storeKey();
    const cached = await this.#readUsable(key);
    return cached ?? this.#fetchOnce(key);
  }

  /**
   * Replaces a token Daraja rejected. When another caller has already stored a newer valid
   * token, that token is returned instead of fetching again, because every new token
   * invalidates the one before it.
   */
  async refresh(rejected?: string): Promise<string> {
    logger.debug(`>>> Entering refresh(rejected=${rejected})`, { "event.action": "refresh", "logrite.rejected": rejected });
    const key = await this.#storeKey();
    if (this.#inFlight) return this.#inFlight;
    logger.warn(`refresh(rejected=${rejected}): key → ${key}`, { "event.action": "refresh", "logrite.rejected": rejected });
    const cached = await this.#readUsable(key);
    if (cached !== undefined && rejected !== undefined && cached !== rejected) return cached;
    logger.debug(`<<< Exiting refresh(rejected=${rejected})`, { "event.action": "refresh", "logrite.rejected": rejected });
    return this.#fetchOnce(key);
  }

  /** Returns the newest known token if it has more than `REFRESH_MARGIN_MS` left. */
  async #readUsable(key: string): Promise<string | undefined> {
    logger.debug(`>>> Entering readUsable(key=${key})`, { "event.action": "readUsable", "logrite.key": key });
    const stored = await this.#readStored(key);
    // Prefer whichever token was issued last: if saving to the store failed, the stored one
    // has already been invalidated by Daraja.
    const newest =
      this.#last && (!stored || this.#last.expiresAt > stored.expiresAt) ? this.#last : stored;
    logger.debug(`readUsable(key=${key}): stored → ${stored}`, { "event.action": "readUsable", "logrite.key": key });
    if (!newest) return undefined;
    logger.debug(`<<< Exiting readUsable(key=${key})`, { "event.action": "readUsable", "logrite.key": key });
    return newest.expiresAt - this.#now() > REFRESH_MARGIN_MS ? newest.accessToken : undefined;
  }

  /**
   * Reads the store defensively: it may be the user's own implementation over Redis or KV,
   * so a rejection or a malformed value counts as a miss rather than an error.
   */
  async #readStored(key: string): Promise<CachedToken | undefined> {
    logger.debug(`>>> Entering readStored(key=${key})`, { "event.action": "readStored", "logrite.key": key });
    let cached: unknown;
    try {
      cached = await this.#options.store.get(key);
    } catch {
      logger.error(`Exception in readStored(key=${key}): (no error binding)`, { "event.action": "readStored", "event.category": "process", "logrite.key": key });
      return undefined;
    }
    if (typeof cached !== 'object' || cached === null) return undefined;
    const { accessToken, expiresAt } = cached as Partial<Record<keyof CachedToken, unknown>>;
    if (typeof accessToken !== 'string' || accessToken === '') return undefined;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return undefined;
    logger.debug(`<<< Exiting readStored(key=${key})`, { "event.action": "readStored", "logrite.key": key });
    return { accessToken, expiresAt };
  }

  #storeKey(): Promise<string> {
    this.#key ??= storeKey(this.#options.environment, this.#options.consumerKey).catch(
      (error: unknown) => {
        this.#key = undefined;
        throw error;
      },
    );
    return this.#key;
  }

  /**
   * Starts a token request, or joins the one in progress. Two concurrent requests would each
   * get a token and invalidate the other's.
   */
  #fetchOnce(key: string): Promise<string> {
    logger.debug(`>>> Entering fetchOnce(key=${key})`, { "event.action": "fetchOnce", "logrite.key": key });
    this.#inFlight ??= this.#fetch(key).finally(() => {
      this.#inFlight = undefined;
    });
    logger.debug(`<<< Exiting fetchOnce(key=${key})`, { "event.action": "fetchOnce", "logrite.key": key });
    return this.#inFlight;
  }

  /**
   * Requests a token and saves it. A rejected request becomes `AuthError`; network failures
   * and timeouts stay `NetworkError`. `expires_in` is accepted as a number or a numeric string.
   */
  async #fetch(key: string): Promise<string> {
    logger.debug(`>>> Entering fetch(key=${key})`, { "event.action": "fetch", "logrite.key": key });
    const { consumerKey, consumerSecret, transport, store } = this.#options;
    let body: unknown;
    try {
      body = await request(transport, {
        method: 'GET',
        path: TOKEN_PATH,
        headers: { authorization: `Basic ${btoa(`${consumerKey}:${consumerSecret}`)}` },
      });
    } catch (error) {
      logger.error(`Exception in fetch(key=${key}): ${(error as Error).message}`, error, { "event.action": "fetch", "event.category": "process", "logrite.key": key });
      if (error instanceof DarajaApiError) {
        const summary = [error.errorCode, error.errorMessage].filter(Boolean).join(' ');
        throw new AuthError(
          `Token request failed with status ${error.status}${summary ? `: ${summary}` : ''}`,
          error.status,
          error.errorCode,
          { cause: error },
        );
      }
      if (error instanceof MpesaError) throw error;
      throw new AuthError('Token request failed', 0, undefined, { cause: error });
    }

    const record = (typeof body === 'object' && body !== null ? body : {}) as Record<
      string,
      unknown
    >;
    const accessToken = record.access_token;
    const expiresIn = Number(record.expires_in);
    if (
      typeof accessToken !== 'string' ||
      accessToken === '' ||
      !Number.isFinite(expiresIn) ||
      expiresIn <= 0
    ) {
      logger.debug(`fetch(key=${key}): expiresIn → ${expiresIn}`, { "event.action": "fetch", "logrite.key": key });
      throw new AuthError('Token response is missing access_token or expires_in', 200);
    }

    const token: CachedToken = { accessToken, expiresAt: this.#now() + expiresIn * 1000 };
    this.#last = token;
    try {
      await store.set(key, token);
    } catch (error) {
      // The new token is valid (and the previous one is now invalid), so still use it.
      this.#warn(
        `Could not save the M-Pesa access token to the token store: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    logger.debug(`<<< Exiting fetch(key=${key})`, { "event.action": "fetch", "logrite.key": key });
    return accessToken;
  }

  /** Calls `onWarning`, ignoring anything it throws. */
  #warn(message: string): void {
    logger.debug(`>>> Entering warn(message=${message})`, { "event.action": "warn", "logrite.message": message });
    try {
      this.#options.onWarning?.(message);
    } catch {
      logger.error(`Exception in warn(message=${message}): (no error binding)`, { "event.action": "warn", "event.category": "process", "logrite.message": message });
      // A failing warning hook must not break token handling.
      logger.debug(`<<< Exiting warn(message=${message})`, { "event.action": "warn", "logrite.message": message });
    }
  }
}
