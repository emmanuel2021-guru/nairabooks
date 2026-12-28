/**
 * Withholding tax (WHT) sums, kept apart so they can be tested alone. Pure and isomorphic: the
 * posting rules (posting-rules.ts) and the editor use the same sums, in integer kobo.
 *
 * - WHT is worked out on the amount before VAT.
 * - A line may carry its own rate (a bill for goods at 2% with a service line at 5%); a line
 *   without one uses the document's rate. Older records have no line rates, so they post as before.
 * - A supplier with no Tax Identification Number (TIN) suffers WHT at double the rate
 *   (Nigerian WHT rules). The document says so with `details.whtDoubled = "true"`, set when the
 *   bill is entered, so re-reading an older bill never doubles its WHT after the fact.
 */

/** The detail that marks a document whose WHT is deducted at double the rate (no supplier TIN). */
export const WHT_DOUBLED_KEY = "whtDoubled";

/** Whether the document deducts WHT at double the rate. */
export function isWhtDoubled(details: Readonly<Record<string, string>> | undefined): boolean {
  return details?.[WHT_DOUBLED_KEY] === "true";
}

/** The rate actually deducted: doubled when the supplier has no TIN. */
export function effectiveWhtRate(ratePct: number, doubled: boolean): number {
  const rate = Number.isFinite(ratePct) && ratePct > 0 ? ratePct : 0;
  return doubled ? rate * 2 : rate;
}

/** A line's own WHT rate when it has a valid one, else the document's rate. */
export function lineWhtRate(lineRatePct: number | undefined, documentRatePct: number): number {
  return typeof lineRatePct === "number" && Number.isFinite(lineRatePct) && lineRatePct >= 0
    ? lineRatePct
    : documentRatePct;
}

export interface WhtBaseLine {
  /** The line's amount before VAT, in kobo (already scaled for a part-settled document). */
  readonly baseKobo: number;
  /** The line's rate in percent (before any doubling). */
  readonly ratePct: number;
}

/**
 * WHT in kobo: the bases are added up per rate and each rate's total is rounded once, so a
 * document with one rate gives exactly what it always did.
 */
export function whtKobo(lines: readonly WhtBaseLine[], doubled: boolean): number {
  const byRate = new Map<number, number>();
  for (const l of lines) {
    const rate = effectiveWhtRate(l.ratePct, doubled);
    if (rate <= 0 || !Number.isFinite(l.baseKobo)) continue;
    byRate.set(rate, (byRate.get(rate) ?? 0) + l.baseKobo);
  }
  let total = 0;
  for (const [rate, base] of byRate) total += Math.round(base * (rate / 100));
  return total;
}

/** Whether the lines use more than one WHT rate (the totals then show "mixed rates"). */
export function hasMixedWhtRates(lineRates: readonly (number | undefined)[], documentRatePct: number): boolean {
  return new Set(lineRates.map((r) => lineWhtRate(r, documentRatePct))).size > 1;
}

/** The one rate every line uses (the document's when there are no lines), or null when they differ. */
export function commonWhtRate(lineRates: readonly (number | undefined)[], documentRatePct: number): number | null {
  const rates = new Set(lineRates.map((r) => lineWhtRate(r, documentRatePct)));
  if (rates.size === 0) return documentRatePct;
  return rates.size === 1 ? [...rates][0]! : null;
}
