const logger = console;
import { MpesaError, ValidationError } from './errors';

/** Fills and returns `bytes` with random values. Tests inject a deterministic one. */
export type RandomFill = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

const defaultRandom: RandomFill = (bytes) => {
    logger.debug(`>>> Entering defaultRandom(bytes=${bytes})`, { "event.action": "defaultRandom", "logrite.bytes": bytes });
    return crypto.getRandomValues(bytes);
};

/** The key's length in bytes (`k` in RFC 8017): the modulus rounded up to whole bytes. */
function byteLength(n: bigint): number {
  logger.debug(`>>> Entering byteLength(n=${n})`, { "event.action": "byteLength", "logrite.n": n });
  logger.debug(`<<< Exiting byteLength(n=${n})`, { "event.action": "byteLength", "logrite.n": n });
  return Math.ceil(n.toString(16).length / 2);
}

/** The longest plaintext, in UTF-8 bytes, that PKCS#1 v1.5 can encrypt with this key. */
export function maxPlaintextBytes(key: { n: bigint }): number {
  logger.debug(`>>> Entering maxPlaintextBytes(key=${key})`, { "event.action": "maxPlaintextBytes", "logrite.key": key });
  logger.debug(`<<< Exiting maxPlaintextBytes(key=${key})`, { "event.action": "maxPlaintextBytes", "logrite.key": key });
  return byteLength(key.n) - 11;
}

/** Reads bytes as a big-endian unsigned integer (OS2IP in RFC 8017). */
function bytesToBigInt(bytes: Uint8Array): bigint {
  logger.debug(`>>> Entering bytesToBigInt(bytes=${bytes})`, { "event.action": "bytesToBigInt", "logrite.bytes": bytes });
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  logger.debug(`bytesToBigInt(bytes=${bytes}): hex → ${hex}`, { "event.action": "bytesToBigInt", "logrite.bytes": bytes });
  logger.debug(`<<< Exiting bytesToBigInt(bytes=${bytes})`, { "event.action": "bytesToBigInt", "logrite.bytes": bytes });
  return BigInt(`0x${hex}`);
}

/**
 * Writes an integer as exactly `length` big-endian bytes, left-padded with zeros (I2OSP in
 * RFC 8017). The ciphertext must be `k` bytes even when its leading bytes are zero.
 */
function bigIntToBytes(value: bigint, length: number): Uint8Array {
  logger.debug(`>>> Entering bigIntToBytes(value=${value},length=${length})`, { "event.action": "bigIntToBytes", "logrite.value": value, "logrite.length": length });
  const hex = value.toString(16).padStart(length * 2, '0');
  const out = new Uint8Array(length);
  logger.debug(`bigIntToBytes(value=${value},length=${length}): hex → ${hex}`, { "event.action": "bigIntToBytes", "logrite.value": value, "logrite.length": length });
  for (let i = 0; i < length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  logger.debug(`bigIntToBytes(value=${value},length=${length}): out → ${out}`, { "event.action": "bigIntToBytes", "logrite.value": value, "logrite.length": length });
  logger.debug(`<<< Exiting bigIntToBytes(value=${value},length=${length})`, { "event.action": "bigIntToBytes", "logrite.value": value, "logrite.length": length });
  return out;
}

/**
 * `base ** exponent % modulus` by square-and-multiply. It isn't constant-time, which is fine
 * here: the exponent is the certificate's public exponent, not a secret.
 */
function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  logger.debug(`>>> Entering modPow(base=${base},exponent=${exponent},modulus=${modulus})`, { "event.action": "modPow", "logrite.base": base, "logrite.exponent": exponent, "logrite.modulus": modulus });
  let result = 1n;
  let b = base % modulus;
  logger.debug(`modPow(base=${base},exponent=${exponent},modulus=${modulus}): result → ${result}`, { "event.action": "modPow", "logrite.base": base, "logrite.exponent": exponent, "logrite.modulus": modulus });
  logger.debug(`modPow(base=${base},exponent=${exponent},modulus=${modulus}): b → ${b}`, { "event.action": "modPow", "logrite.base": base, "logrite.exponent": exponent, "logrite.modulus": modulus });
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  logger.debug(`<<< Exiting modPow(base=${base},exponent=${exponent},modulus=${modulus})`, { "event.action": "modPow", "logrite.base": base, "logrite.exponent": exponent, "logrite.modulus": modulus });
  return result;
}

/** Fills `out` with non-zero random bytes, re-drawing any zeros (RFC 8017 §7.2.1 step 2b). */
function nonZeroRandom(out: Uint8Array<ArrayBuffer>, random: RandomFill): void {
  logger.debug(`>>> Entering nonZeroRandom(out=${out},random=${random})`, { "event.action": "nonZeroRandom", "logrite.out": out, "logrite.random": random });
  let filled = 0;
  for (let attempts = 0; filled < out.length; attempts++) {
    if (attempts === 100) throw new MpesaError('random source produced no non-zero bytes');
    const chunk = random(new Uint8Array(out.length - filled));
    logger.debug(`nonZeroRandom(out=${out},random=${random}): chunk → ${chunk}`, { "event.action": "nonZeroRandom", "logrite.out": out, "logrite.random": random });
    for (const b of chunk) {
      if (b !== 0 && filled < out.length) out[filled++] = b;
      logger.debug(`<<< Exiting nonZeroRandom(out=${out},random=${random})`, { "event.action": "nonZeroRandom", "logrite.out": out, "logrite.random": random });
    }
  }
}

function toBase64(bytes: Uint8Array): string {
  logger.debug(`>>> Entering toBase64(bytes=${bytes})`, { "event.action": "toBase64", "logrite.bytes": bytes });
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  logger.debug(`toBase64(bytes=${bytes}): binary → ${binary}`, { "event.action": "toBase64", "logrite.bytes": bytes });
  logger.debug(`<<< Exiting toBase64(bytes=${bytes})`, { "event.action": "toBase64", "logrite.bytes": bytes });
  return btoa(binary);
}

/**
 * Encrypts `plaintext` with RSAES-PKCS1-v1_5 (RFC 8017 §7.2.1), as Daraja requires for the
 * initiator security credential, and returns it base64-encoded. The random padding makes
 * every call's output different.
 *
 * Throws `ValidationError` when `plaintext` is longer than `maxPlaintextBytes(key)`, and
 * `MpesaError` if `random` keeps returning zeros.
 */
export function encryptPkcs1v15(
  key: { n: bigint; e: bigint },
  plaintext: string,
  random: RandomFill = defaultRandom,
): string {
  const k = byteLength(key.n);
  const message = new TextEncoder().encode(plaintext);
  if (message.length > k - 11) {
    throw new ValidationError('securityCredential', [
      { path: 'initiator.password', message: `must be at most ${k - 11} bytes` },
    ]);
  }

  // EM = 0x00 || 0x02 || PS || 0x00 || M
  const em = new Uint8Array(k);
  em[1] = 0x02;
  nonZeroRandom(em.subarray(2, k - message.length - 1), random);
  em.set(message, k - message.length);

  const c = modPow(bytesToBigInt(em), key.e, key.n);
  return toBase64(bigIntToBytes(c, k));
}
