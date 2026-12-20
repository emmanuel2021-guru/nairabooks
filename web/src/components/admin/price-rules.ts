/**
 * Price tier rules. A tier is a percentage off (or on) an item's list price (Price Level 1),
 * rounded by the tier's Naira rounding rule. Customers are put on a tier through their Pricing
 * Level; new invoices and quotes then price stock lines at the tier price. Revenue is recorded at
 * that net price (IFRS 15), and VAT is added on the invoice, so tier prices are always VAT-exclusive.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { formatNaira } from "@/components/admin/party-rules";
import { stockItemUnitCost, stockItemUnitPrice } from "@/lib/posting-rules";

type Details = Readonly<Record<string, string | undefined>>;

export const STANDARD_PRICE_LEVEL = "Standard Retail Price";
export const ROUNDING_RULES = ["Nearest ₦100", "Nearest ₦50", "Exact Kobo (.00)"] as const;
export const CUSTOMER_SEGMENTS = ["Corporate Key Accounts", "Wholesale Distributors", "Walk-In Retail"] as const;

/** Largest markup a tier may add: anything above is almost certainly a typing slip. */
const MAX_MARKUP_PCT = 1000;

function num(value: string | undefined): number | null {
  const text = value?.trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** The tier's % adjustment, or null when it isn't a usable number (−100 < pct ≤ 1000). */
export function tierAdjustmentPct(details: Details): number | null {
  const pct = num(details.adjustmentPct);
  return pct !== null && pct > -100 && pct <= MAX_MARKUP_PCT ? pct : null;
}

/** The tier's minimum gross margin %, or null when blank or not usable (0 ≤ floor < 100). */
export function tierFloorPct(details: Details): number | null {
  const floor = num(details.floorMarginPct);
  return floor !== null && floor >= 0 && floor < 100 ? floor : null;
}

/** Rounds a Naira amount by the tier's rule; anything unrecognised rounds to the kobo. */
export function roundNaira(amount: number, rule: string | undefined): number {
  if (rule === "Nearest ₦100") return Math.round(amount / 100) * 100;
  if (rule === "Nearest ₦50") return Math.round(amount / 50) * 50;
  return Math.round(amount * 100) / 100;
}

/** List price adjusted by the tier's % and rounded by its rule. Never below zero. */
export function tierUnitPrice(listPrice: number, details: Details): number {
  const pct = tierAdjustmentPct(details) ?? 0;
  return Math.max(0, roundNaira(listPrice * (1 + pct / 100), details.roundingRule));
}

/** Gross margin on the selling price, in %. Null when there is no price to measure against. */
export function grossMarginPct(price: number, cost: number): number | null {
  if (price <= 0) return null;
  return ((price - cost) / price) * 100;
}

/** "−8% off list price" / "+12.5% on list price" / "List price". */
export function adjustmentLabel(pct: number): string {
  if (pct === 0) return "List price";
  return pct < 0 ? `${Math.abs(pct)}% off list price` : `+${pct}% on list price`;
}

function findItem(code: string | undefined, records: readonly AdminRecord[]): AdminRecord | undefined {
  const c = code?.trim();
  if (!c) return undefined;
  return records.find((r) => r.module === "inventory" && r.code === c);
}

/** What the tier's Unit Price shows: the item's tier price, or the % rule when it covers every item. */
export function priceTierHeadline(details: Details, records: readonly AdminRecord[]): string {
  const pct = tierAdjustmentPct(details);
  if (pct === null) return "Not set";
  const item = findItem(details.itemId, records);
  if (item) {
    const list = stockItemUnitPrice(item);
    return list > 0 ? formatNaira(tierUnitPrice(list, details)) : "Item has no list price";
  }
  return adjustmentLabel(pct);
}

/** The tier's list-card note: its margin on the linked item (or its floor), segment and VAT basis. */
export function priceTierNote(details: Details, records: readonly AdminRecord[]): string {
  const segment = details.eligibleSegment?.trim() || "All customers";
  const floor = tierFloorPct(details);
  const item = findItem(details.itemId, records);
  if (item) {
    const list = stockItemUnitPrice(item);
    const cost = stockItemUnitCost(item);
    const margin = list > 0 && cost > 0 ? grossMarginPct(tierUnitPrice(list, details), cost) : null;
    if (margin !== null) return `${margin.toFixed(1)}% Gross Margin · excl. VAT · ${segment}`;
  }
  return `${segment} · ${floor !== null ? `Floor ${floor}% margin` : "No margin floor"} · excl. VAT`;
}

/** Every check that stops a price tier being saved, in plain words. */
export function validatePriceTier(details: Details, records: readonly AdminRecord[]): string[] {
  const errors: string[] = [];
  const pctRaw = num(details.adjustmentPct);
  if (pctRaw === null) {
    errors.push("Enter the discount or markup %, e.g. -8 for 8% off list price.");
  } else if (pctRaw <= -100) {
    errors.push("A discount must be less than 100%: at -100% or below the item would be free or negative.");
  } else if (pctRaw > MAX_MARKUP_PCT) {
    errors.push(`A markup can't be more than ${MAX_MARKUP_PCT}%.`);
  }

  const floorText = details.floorMarginPct?.trim();
  const floorRaw = num(floorText);
  if (floorText && (floorRaw === null || floorRaw < 0 || floorRaw >= 100)) {
    errors.push("Minimum gross margin must be from 0% up to (but not including) 100%, or blank for no floor.");
  }

  if (details.roundingRule && !(ROUNDING_RULES as readonly string[]).includes(details.roundingRule)) {
    errors.push(`"${details.roundingRule}" isn't a rounding rule. Pick one from the list.`);
  }

  const from = details.effectiveFrom?.trim();
  const to = details.effectiveTo?.trim();
  if (from && to && to < from) errors.push("Effective To can't be before Effective From.");

  const code = details.itemId?.trim();
  if (code) {
    const item = findItem(code, records);
    if (!item) {
      errors.push(`Item ${code} isn't in your inventory. Pick one from the list, or leave it blank for every item.`);
    } else {
      const list = stockItemUnitPrice(item);
      if (list <= 0) {
        errors.push(`${item.name} has no list price (Price Level 1). Set it on the item first.`);
      } else {
        const pct = tierAdjustmentPct(details);
        const floor = tierFloorPct(details);
        const cost = stockItemUnitCost(item);
        if (pct !== null && floor !== null && cost > 0) {
          const price = tierUnitPrice(list, details);
          const margin = grossMarginPct(price, cost);
          if (margin !== null && margin < floor) {
            errors.push(
              `At ${pct}% this tier sells ${item.name} at ${formatNaira(price)}, a ${margin.toFixed(1)}% gross margin on its ${formatNaira(cost)} cost: below the ${floor}% floor. Reduce the discount or lower the floor.`,
            );
          }
        }
      }
    }
  }
  return errors;
}

/** The value a customer's Pricing Level stores for a tier: "PRC-505 · Name". */
export function priceTierLevelValue(tier: Pick<AdminRecord, "code" | "name">): string {
  return `${tier.code} · ${tier.name}`;
}

/** The dropdown text for a tier: "PRC-505 — Name (-8%)". */
export function priceTierLevelText(tier: AdminRecord): string {
  const pct = tierAdjustmentPct(tier.details ?? {});
  const sign = pct === null ? "?" : pct > 0 ? `+${pct}` : `${pct}`;
  return `${tier.code} — ${tier.name} (${sign}%)`;
}

/** Active tiers a customer of this segment can be put on (any segment when none is set). */
export function pricingLevelChoices(records: readonly AdminRecord[], segment?: string): AdminRecord[] {
  return records.filter(
    (r) =>
      r.module === "prices" &&
      r.isActive &&
      tierAdjustmentPct(r.details ?? {}) !== null &&
      (!segment || !r.details?.eligibleSegment || r.details.eligibleSegment === segment),
  );
}

/** The tier a customer's Pricing Level points at, matched by its code. */
export function tierForPricingLevel(level: string | undefined, records: readonly AdminRecord[]): AdminRecord | undefined {
  const code = level?.split(" · ")[0]?.trim();
  if (!code || !level?.includes(" · ")) return undefined;
  return records.find((r) => r.module === "prices" && r.code === code);
}

/** Customer save check: the tier must exist, be active, and allow the customer's segment. */
export function validateCustomerPricingLevel(details: Details, records: readonly AdminRecord[]): string[] {
  const level = details.pricingLevel?.trim();
  if (!level || level === STANDARD_PRICE_LEVEL) return [];
  // Older versions offered flat discounts typed into the level ("Corporate Tier A (-8%)"). They
  // skipped the tier's margin floor and dates, so they no longer price anything.
  if (!level.includes(" · ")) {
    return [`Pricing level "${level}" isn't a price tier. Pick a tier from Item Prices, or Standard Retail Price.`];
  }
  const tier = tierForPricingLevel(level, records);
  if (!tier) return [`Pricing level "${level}" no longer exists. Pick another price tier.`];
  if (!tier.isActive) return [`Price tier ${tier.code} is inactive. Pick an active one.`];
  const segment = details.customerSegment?.trim();
  const allowed = tier.details?.eligibleSegment?.trim();
  if (segment && allowed && segment !== allowed) {
    return [`Price tier ${tier.code} is for ${allowed}, but this customer is ${segment}.`];
  }
  return [];
}

export type CustomerPricing = {
  /** Label shown on the invoice note. */
  readonly label: string;
  /** % applied to list price: negative for a discount. */
  readonly pct: number;
  /** Price for this stock item, or null when the tier doesn't change it. */
  priceFor(item: AdminRecord): number | null;
  /** Minimum gross margin % the tier allows, or null for none. */
  readonly floorPct: number | null;
};

/**
 * How a customer's Pricing Level prices stock on a document dated `date` (YYYY-MM-DD).
 * Price tiers apply only while active and in their effective dates, and only to their own item
 * when they are linked to one. Anything else (Standard Retail Price, or an old flat-discount level
 * like "Corporate Tier A (-8%)") is list price.
 */
export function customerPricing(
  level: string | undefined,
  records: readonly AdminRecord[],
  date: string,
): CustomerPricing | null {
  const tier = tierForPricingLevel(level, records);
  if (tier) {
    const d = tier.details ?? {};
    const pct = tierAdjustmentPct(d);
    if (!tier.isActive || pct === null || pct === 0) return null;
    const from = d.effectiveFrom?.trim();
    const to = d.effectiveTo?.trim();
    if ((from && date < from) || (to && date > to)) return null;
    const onlyItem = d.itemId?.trim();
    return {
      label: `${tier.name} (${adjustmentLabel(pct)})`,
      pct,
      floorPct: tierFloorPct(d),
      priceFor(item) {
        if (onlyItem && item.code !== onlyItem) return null;
        const list = stockItemUnitPrice(item);
        return list > 0 ? tierUnitPrice(list, d) : null;
      },
    };
  }
  // Only real price tiers price stock: an old flat-discount level is reported in the editor.
  return null;
}

/** Stock lines priced below the tier's margin floor on their item's unit cost. */
export function linesBelowMarginFloor(
  lines: readonly { readonly itemId?: string; readonly unitPriceNgn: number }[],
  records: readonly AdminRecord[],
  floorPct: number | null,
): { readonly index: number; readonly itemName: string; readonly marginPct: number }[] {
  if (floorPct === null) return [];
  const out: { index: number; itemName: string; marginPct: number }[] = [];
  lines.forEach((line, index) => {
    if (!line.itemId) return;
    const item = records.find((r) => r.id === line.itemId && r.module === "inventory");
    if (!item) return;
    const cost = stockItemUnitCost(item);
    const margin = cost > 0 ? grossMarginPct(line.unitPriceNgn, cost) : null;
    if (margin !== null && margin < floorPct) out.push({ index, itemName: item.name, marginPct: margin });
  });
  return out;
}
