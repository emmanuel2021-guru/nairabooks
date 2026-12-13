/**
 * Second sign-in step helpers (server only): recovery codes, e-mailed codes and the
 * passkey relying-party settings. Flows that read or change accounts live in auth-bff.ts.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
export const RECOVERY_CODE_COUNT = 10;
export const EMAIL_CODE_TTL_MS = 10 * 60_000;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const EMAIL_CODE_RESEND_MS = 30_000;
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60_000;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Strips spaces and dashes and upper-cases, so "abcd-efgh" and "ABCD EFGH" match. */
export function normaliseRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Ten one-time codes shaped "ABCD-EFGH" (40 bits each), plus the hashes to store. */
export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i += 1) {
    const bytes = randomBytes(8);
    let raw = "";
    for (const b of bytes) raw += RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length];
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return { codes, hashes: codes.map((c) => sha256(normaliseRecoveryCode(c))) };
}

/** Index of the stored hash this code matches, or -1. */
export function matchRecoveryCode(code: string, hashes: readonly string[]): number {
  const normalised = normaliseRecoveryCode(code);
  if (normalised.length !== 8) return -1;
  const candidate = Buffer.from(sha256(normalised), "hex");
  return hashes.findIndex((h) => {
    const stored = Buffer.from(h, "hex");
    return stored.length === candidate.length && timingSafeEqual(stored, candidate);
  });
}

/** A 6-digit code to e-mail, and its hash (bound to the user) to keep until it is used. */
export function newEmailCode(userId: string): { code: string; hash: string } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  return { code, hash: sha256(`${userId}:${code}`) };
}

export function emailCodeMatches(userId: string, code: string, hash: string): boolean {
  const candidate = Buffer.from(sha256(`${userId}:${code.trim()}`), "hex");
  const stored = Buffer.from(hash, "hex");
  return stored.length === candidate.length && timingSafeEqual(stored, candidate);
}

/** Passkeys are bound to the site's host name and origin. */
export function relyingParty(origin: string): { rpID: string; origin: string; rpName: string } {
  const url = new URL(origin);
  return { rpID: url.hostname, origin: url.origin, rpName: "NairaBooks" };
}

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const buf = Buffer.from(value, "base64url");
  const out = new Uint8Array(new ArrayBuffer(buf.length));
  out.set(buf);
  return out;
}
