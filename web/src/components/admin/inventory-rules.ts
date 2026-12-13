/**
 * Stock item rules (IAS 2). Only Stock Items and Assemblies / Kits are counted and carried at
 * cost; Service and Non-Stock items are bought and sold but never held as inventory.
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { accountChoices } from "@/components/admin/account-pickers";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";
import { isTrackedStockItem, toAmount } from "@/lib/posting-rules";

type Details = Readonly<Record<string, string>>;

/** Fields that only mean something for an item held in stock. */
const STOCK_ONLY_FIELDS: ReadonlySet<string> = new Set([
  "costMethod",
  "glInventoryAcct",
  "glCogsAcct",
  "qtyOnHand",
  "qtyOnSo",
  "minStock",
]);

export function isStockedItem(details: Details): boolean {
  return isTrackedStockItem({ id: "", code: "", name: "", details });
}

/** Whether a detail field applies to the item's class. */
export function inventoryFieldApplies(key: string, details: Details): boolean {
  return isStockedItem(details) || !STOCK_ONLY_FIELDS.has(key);
}

/** "12" or "12.5" → number; blank → 0; anything else → null. */
function parseQuantity(text: string | undefined): number | null {
  const t = (text ?? "").trim().replace(/,/g, "");
  if (t === "") return 0;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number.parseFloat(t) : null;
}

/** Opening quantity × unit cost: what the opening balances voucher debits to inventory. */
export function openingStockValue(details: Details): number {
  if (!isStockedItem(details)) return 0;
  const qty = parseQuantity(details.qtyOnHand) ?? 0;
  const cost = parseStrictNaira(details.lastUnitCost ?? "") ?? 0;
  return qty > 0 && cost > 0 ? Math.round(qty * cost * 100) / 100 : 0;
}

const UNIT_WORDS: Readonly<Record<string, string>> = {
  "Each / Unit": "units",
  "Carton (12s)": "cartons",
  Litre: "litres",
  Kilogram: "kg",
  Bag: "bags",
};

/** Plural word for the stocking unit, e.g. "cartons". */
export function stockUnitWord(details: Details): string {
  return UNIT_WORDS[details.stockingUnit ?? ""] ?? "units";
}

/** Headline shown in the inventory list: "24 units · ₦756,000.00" (opening stock at cost). */
export function inventoryHeadline(details: Details): string {
  if (!isStockedItem(details)) {
    const price = parseStrictNaira(details.priceLevel1 ?? "");
    return price && price > 0 ? `Not stocked · sells at ${formatNaira(price)}` : "Not stocked";
  }
  const qty = parseQuantity(details.qtyOnHand) ?? 0;
  return `${qty.toLocaleString("en-NG")} ${stockUnitWord(details)} · ${formatNaira(openingStockValue(details))}`;
}

/** Warehouse and reorder point, for the list's second line. */
export function inventoryNote(details: Details): string {
  const parts = [details.warehouseLocation?.trim()];
  if (isStockedItem(details)) {
    const min = parseQuantity(details.minStock) ?? 0;
    if (min > 0) parts.push(`Reorder at ${min.toLocaleString("en-NG")}`);
  }
  return parts.filter(Boolean).join(" · ");
}

interface SalesOrderLike {
  readonly typeId: string;
  readonly status?: string;
  readonly paymentMethod?: string;
  readonly lineItems?: readonly { readonly itemId?: string; readonly quantity?: number }[];
}

/** Units promised to customers on confirmed sales orders that are still open or pending. */
export function committedOnSalesOrders(itemId: string, transactions: readonly SalesOrderLike[]): number {
  let qty = 0;
  for (const tx of transactions) {
    if (tx.typeId !== "quotes-sales-orders") continue;
    if (tx.paymentMethod !== "Confirmed Sales Order") continue;
    if (tx.status !== "Open" && tx.status !== "Pending") continue;
    for (const line of tx.lineItems ?? []) {
      if (line.itemId === itemId) qty += Math.max(0, toAmount(line.quantity ?? 1));
    }
  }
  return qty;
}

const ACCOUNT_FIELDS = [
  ["glSalesAcct", "GL Sales Account", "a revenue account"],
  ["glInventoryAcct", "GL Inventory Account", "a current-asset inventory account"],
  ["glCogsAcct", "GL Cost of Sales Account", "a cost of sales account"],
] as const;

/** Every check that stops a stock item being saved, in plain words. */
export function validateInventoryItem(details: Details, records: readonly AdminRecord[]): string[] {
  const errors: string[] = [];
  const stocked = isStockedItem(details);

  const price = parseStrictNaira(details.priceLevel1 ?? "");
  if (price === null || price < 0) {
    errors.push("Price Level 1 must be an amount of ₦0 or more, e.g. ₦45,000.");
  }
  const cost = parseStrictNaira(details.lastUnitCost ?? "");
  if (cost === null || cost < 0) {
    errors.push("Unit Cost must be an amount of ₦0 or more, e.g. ₦31,500.");
  }

  if (stocked) {
    const qty = parseQuantity(details.qtyOnHand);
    if (qty === null || qty < 0) {
      errors.push("Quantity on Hand must be a number of 0 or more.");
    } else if (qty > 0 && cost !== null && cost <= 0) {
      errors.push(
        "Enter the Unit Cost of the opening stock: without it those units would carry no value on the balance sheet (IAS 2 measures stock at cost).",
      );
    }
    const min = parseQuantity(details.minStock);
    if (min === null || min < 0) errors.push("Minimum Reorder Stock must be a number of 0 or more.");
  }

  // Each GL mapping must be an account of the right kind (or Automatic).
  const accounts = records.filter((r) => r.module === "accounts");
  for (const [key, label, kind] of ACCOUNT_FIELDS) {
    const value = details[key]?.trim();
    if (!value || !inventoryFieldApplies(key, details)) continue;
    if (!accountChoices("inventory", key, accounts).some((a) => `${a.code} ${a.name}` === value)) {
      errors.push(`${label}: "${value}" isn't ${kind}. Pick one from the list, or leave it on Automatic.`);
    }
  }
  return errors;
}
