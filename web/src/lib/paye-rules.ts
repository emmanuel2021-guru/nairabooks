/**
 * PAYE under the Nigeria Tax Act 2025, for pay from 1 January 2026.
 *
 * - Bands (a year's chargeable income): first ₦800,000 at 0%, next ₦2.2m 15%, next ₦9m 18%,
 *   next ₦13m 21%, next ₦25m 23%, above ₦50m 25%.
 * - Taken off before tax: the employee's pension and NHF, and rent relief (20% of the rent they
 *   pay in a year, ₦500,000 at most).
 * - Someone earning no more than the national minimum wage (₦70,000 a month) pays no PAYE.
 *
 * A month's PAYE is a year's tax on the usual pay ÷ 12. What is different this month (a bonus,
 * overtime, unpaid days) is taxed at the rate it adds on top of the usual year, so one bonus
 * isn't taxed as if it were paid every month.
 */
import { roundNaira } from "@/lib/posting-rules";

export interface PayeBand {
  /** Width of the band in naira; the last band has no end. */
  readonly widthNgn: number;
  readonly ratePct: number;
}

export const PAYE_BANDS: readonly PayeBand[] = [
  { widthNgn: 800_000, ratePct: 0 },
  { widthNgn: 2_200_000, ratePct: 15 },
  { widthNgn: 9_000_000, ratePct: 18 },
  { widthNgn: 13_000_000, ratePct: 21 },
  { widthNgn: 25_000_000, ratePct: 23 },
  { widthNgn: Number.POSITIVE_INFINITY, ratePct: 25 },
];

export const MINIMUM_WAGE_MONTHLY_NGN = 70_000;
export const RENT_RELIEF_PCT = 20;
export const RENT_RELIEF_CAP_NGN = 500_000;

/** Tax on a year's chargeable income. */
export function annualTax(chargeableNgn: number): number {
  let left = Math.max(0, chargeableNgn);
  let tax = 0;
  for (const band of PAYE_BANDS) {
    if (left <= 0) break;
    const inBand = Math.min(left, band.widthNgn);
    tax += (inBand * band.ratePct) / 100;
    left -= inBand;
  }
  return tax;
}

export function rentRelief(annualRentNgn: number): number {
  return Math.min((Math.max(0, annualRentNgn) * RENT_RELIEF_PCT) / 100, RENT_RELIEF_CAP_NGN);
}

/** One pay period's taxable parts. */
export interface TaxablePay {
  readonly gross: number;
  readonly pension: number;
  readonly nhf: number;
}

export interface PayeInput {
  /** The usual pay for a period, as if nothing changed. */
  readonly usual: TaxablePay;
  /** What is actually being paid now. */
  readonly paid: TaxablePay;
  /** The payment is on top of the usual pay (a separate bonus run), not in place of it. */
  readonly onTop?: boolean;
  readonly annualRentNgn?: number;
  /** 12 for monthly pay, 26 for every two weeks. */
  readonly periodsPerYear?: number;
}

const net = (p: TaxablePay) => p.gross - p.pension - p.nhf;

export function payeForPeriod(input: PayeInput): number {
  const periods = input.periodsPerYear ?? 12;
  const { usual, paid } = input;
  const minimumWage = (MINIMUM_WAGE_MONTHLY_NGN * 12) / periods;
  const earned = input.onTop ? usual.gross + paid.gross : Math.max(usual.gross, paid.gross);
  if (paid.gross <= 0 || earned <= minimumWage) return 0;

  const relief = rentRelief(input.annualRentNgn ?? 0);
  const usualYear = net(usual) * periods - relief;
  const usualTax = annualTax(usualYear);
  const extra = input.onTop ? net(paid) : net(paid) - net(usual);
  const extraTax = annualTax(usualYear + extra) - usualTax;
  return roundNaira(Math.max(0, input.onTop ? extraTax : usualTax / periods + extraTax));
}
