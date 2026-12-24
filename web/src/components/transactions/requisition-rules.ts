/**
 * Purchase requisition batches ("Select for Purchase Orders"): the rules behind the page, kept
 * free of React so they can be tested on their own.
 *
 * A batch is a request to buy stock. It never posts to the books. It goes
 *   Draft -> Waiting for approval -> Approved -> Converted (draft purchase orders made, one per
 *   supplier), or Cancelled at any point before it is converted.
 * The stages are stored on the existing statuses (as quotes do): Draft, Pending, Open, Posted and
 * Voided. Older batches saved as "Posted" before purchase orders could be made from them read as
 * Approved, so they can still be converted.
 */
import { computeRecordTotals, isTrackedStockItem, toAmount, toKobo } from "@/lib/posting-rules";
import { addDays, paymentTermsDays } from "@/components/admin/party-rules";
import type {
  TransactionLineItem,
  TransactionRecord,
  TransactionStatus,
} from "@/components/transactions/transactions-data";

export type RequisitionStage = "draft" | "waiting" | "approved" | "converted" | "cancelled";

/** The statuses a batch can have, with what each means. */
export const REQUISITION_STATUS_OPTIONS = [
  { value: "Draft", label: "Draft — not sent for approval" },
  { value: "Pending", label: "Waiting for approval" },
  { value: "Open", label: "Approved — ready to order" },
  { value: "Posted", label: "Converted — purchase orders made" },
  { value: "Voided", label: "Cancelled" },
] as const satisfies readonly { readonly value: TransactionStatus; readonly label: string }[];

const STAGE_LABEL: Readonly<Record<RequisitionStage, string>> = {
  draft: "Draft",
  waiting: "Waiting for approval",
  approved: "Approved",
  converted: "Converted to purchase orders",
  cancelled: "Cancelled",
};

/** A purchase order made from a batch. */
export interface ConvertedOrder {
  readonly id: string;
  readonly reference: string;
  readonly supplier: string;
}

type Details = Readonly<Record<string, string>> | undefined;

/** The purchase orders already made from a batch (details.purchaseOrders, JSON). */
export function convertedOrders(details: Details): ConvertedOrder[] {
  const raw = details?.purchaseOrders;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (o): o is ConvertedOrder =>
        !!o && typeof o === "object" && typeof (o as ConvertedOrder).id === "string" &&
        typeof (o as ConvertedOrder).reference === "string" && typeof (o as ConvertedOrder).supplier === "string",
    );
  } catch {
    return [];
  }
}

export function requisitionStage(record: { readonly status: TransactionStatus; readonly details?: Details }): RequisitionStage {
  switch (record.status) {
    case "Draft":
      return "draft";
    case "Pending":
      return "waiting";
    case "Open":
      return "approved";
    case "Voided":
      return "cancelled";
    case "Posted":
      // Batches saved before purchase orders could be made from them: treat as approved.
      return convertedOrders(record.details).length > 0 ? "converted" : "approved";
    default:
      // Paid / Cleared were never meaningful here: read them as approved, ready to order.
      return "approved";
  }
}

export function stageLabel(stage: RequisitionStage): string {
  return STAGE_LABEL[stage];
}

/** A converted or cancelled batch can't be changed. */
export function isRequisitionLocked(stage: RequisitionStage): boolean {
  return stage === "converted" || stage === "cancelled";
}

/** Removing deletes the batch; once purchase orders exist it can't be removed. */
export function canRemoveRequisition(stage: RequisitionStage): boolean {
  return stage !== "converted";
}

export function canCancelRequisition(stage: RequisitionStage): boolean {
  return stage === "draft" || stage === "waiting" || stage === "approved";
}

// ---------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------

/** Lines that are part of the batch: ticked, with anything typed on them. */
export function activeRequisitionLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter(
    (l) => l.selected !== false && (l.description.trim() !== "" || toAmount(l.unitPriceNgn) > 0 || !!l.supplier?.trim()),
  );
}

export function lineTotalNgn(line: Pick<TransactionLineItem, "quantity" | "unitPriceNgn">): number {
  return toKobo(toAmount(line.quantity) * toAmount(line.unitPriceNgn)) / 100;
}

/** What stops a batch being saved: a name, and at least one complete ticked line. */
export function requisitionSaveIssue(batchName: string, lines: readonly TransactionLineItem[]): string | null {
  if (!batchName.trim()) return "Give the batch a name, e.g. December restock.";
  const active = activeRequisitionLines(lines);
  if (active.length === 0) return "Add at least one item to buy.";
  for (const line of active) {
    const n = lines.indexOf(line) + 1;
    if (!line.description.trim()) return `Line ${n} needs the item to buy.`;
    if (!(toAmount(line.quantity) > 0)) return `Line ${n} needs a quantity above zero.`;
    if (!(toAmount(line.unitPriceNgn) > 0)) return `Line ${n} needs a unit cost above zero.`;
  }
  return null;
}

/** What stops purchase orders being made: every ticked line needs a supplier. */
export function conversionIssue(lines: readonly TransactionLineItem[]): string | null {
  const active = activeRequisitionLines(lines);
  if (active.length === 0) return "There are no items to order.";
  const missing = active.find((l) => !l.supplier?.trim());
  if (missing) return `Line ${lines.indexOf(missing) + 1} (${missing.description.trim() || "item"}) has no supplier.`;
  return null;
}

export interface SupplierGroup {
  readonly supplier: string;
  readonly lines: readonly TransactionLineItem[];
  readonly totalNgn: number;
}

/** Ticked lines grouped by supplier (one purchase order each), in the order first listed. */
export function groupBySupplier(lines: readonly TransactionLineItem[]): SupplierGroup[] {
  const groups = new Map<string, { supplier: string; lines: TransactionLineItem[]; kobo: number }>();
  for (const line of activeRequisitionLines(lines)) {
    const supplier = line.supplier?.trim() ?? "";
    if (!supplier) continue;
    const key = supplier.toLowerCase();
    const g = groups.get(key) ?? { supplier, lines: [], kobo: 0 };
    g.lines.push(line);
    g.kobo += toKobo(toAmount(line.quantity) * toAmount(line.unitPriceNgn));
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ supplier: g.supplier, lines: g.lines, totalNgn: g.kobo / 100 }));
}

// ---------------------------------------------------------------------------------------
// Stock below its reorder point
// ---------------------------------------------------------------------------------------

export interface RequisitionStockItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive?: boolean;
  readonly details?: Details;
}

export interface RequisitionParty {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive?: boolean;
  readonly details?: Details;
}

export interface LowStockSuggestion {
  readonly itemId: string;
  readonly code: string;
  readonly name: string;
  readonly onHand: number;
  readonly committed: number;
  readonly available: number;
  readonly reorderPoint: number;
  readonly suggestedQty: number;
  readonly supplier: string;
  readonly unitCostNgn: number;
  readonly warehouse: string;
  readonly inventoryAccount: string;
}

function qty(text: string | undefined): number {
  const n = toAmount(text ?? "");
  return Number.isFinite(n) ? n : 0;
}

/**
 * The supplier named by an item's "Preferred Vendor" ("VND-209 · Ikeja Packaging Hub", a code or
 * a name), as the name of the matching supplier in Admin, or the text itself when none matches.
 */
export function preferredSupplierName(preferred: string | undefined, suppliers: readonly RequisitionParty[]): string {
  const text = (preferred ?? "").trim();
  if (!text) return "";
  const parts = text.split(/\s*[·|—-]\s+/).map((p) => p.trim().toLowerCase()).filter(Boolean);
  const all = [text.toLowerCase(), ...parts];
  const match = suppliers.find((s) => all.includes(s.name.trim().toLowerCase()) || all.includes(s.code.trim().toLowerCase()));
  if (match) return match.name;
  return parts.length > 1 ? text.split(/\s*[·|—-]\s+/).slice(1).join(" ").trim() : text;
}

/**
 * Stock items at or below their reorder point. The suggested quantity brings what is available
 * (on hand less what is promised on open sales orders) back up to twice the reorder point.
 * Items already on the batch, inactive items and items in another warehouse are left out.
 */
export function lowStockSuggestions(input: {
  readonly items: readonly RequisitionStockItem[];
  readonly onHand: ReadonlyMap<string, number>;
  readonly committed?: (itemId: string) => number;
  readonly suppliers: readonly RequisitionParty[];
  readonly warehouse?: string;
  readonly alreadyListed?: readonly string[];
}): LowStockSuggestion[] {
  const listed = new Set(input.alreadyListed ?? []);
  const wanted = (input.warehouse ?? "").trim().toLowerCase();
  const out: LowStockSuggestion[] = [];
  for (const item of input.items) {
    if (item.isActive === false || listed.has(item.id)) continue;
    if (!isTrackedStockItem({ id: item.id, code: item.code, name: item.name, details: item.details })) continue;
    const reorderPoint = qty(item.details?.minStock);
    if (!(reorderPoint > 0)) continue;
    const warehouse = item.details?.warehouseLocation?.trim() ?? "";
    if (wanted && warehouse && warehouse.toLowerCase() !== wanted) continue;
    const onHand = input.onHand.get(item.id) ?? qty(item.details?.qtyOnHand);
    const committed = input.committed?.(item.id) ?? 0;
    const available = onHand - committed;
    if (available > reorderPoint) continue;
    out.push({
      itemId: item.id,
      code: item.code,
      name: item.details?.purchaseDescription?.trim() || item.name,
      onHand,
      committed,
      available,
      reorderPoint,
      suggestedQty: Math.max(1, Math.ceil(reorderPoint * 2 - available)),
      supplier: preferredSupplierName(item.details?.preferredVendor, input.suppliers),
      unitCostNgn: toKobo(qty(item.details?.lastUnitCost)) / 100,
      warehouse,
      inventoryAccount: item.details?.glInventoryAcct?.trim() ?? "",
    });
  }
  // Furthest below the reorder point first.
  return out.sort((a, b) => a.available / a.reorderPoint - b.available / b.reorderPoint || a.name.localeCompare(b.name));
}

/** The warehouses stock is kept in (Admin → Inventory), plus the batch's own if it is not one. */
export function warehouseChoices(items: readonly RequisitionStockItem[], current?: string): string[] {
  const names = new Map<string, string>();
  for (const item of items) {
    const w = item.details?.warehouseLocation?.trim();
    if (w && !names.has(w.toLowerCase())) names.set(w.toLowerCase(), w);
  }
  const list = [...names.values()].sort((a, b) => a.localeCompare(b));
  const cur = current?.trim();
  if (cur && !names.has(cur.toLowerCase())) list.unshift(cur);
  return list;
}

// ---------------------------------------------------------------------------------------
// Purchase orders from a batch
// ---------------------------------------------------------------------------------------

/** The purchase order's payment arrangement for a supplier's purchase terms. */
export function poPaymentMethodForTerms(terms: string | undefined): string {
  if (/deposit|advance/i.test(terms ?? "")) return "Advance Deposit 50%";
  if (/delivery|cod|receipt/i.test(terms ?? "")) return "Pay on Delivery";
  return "Supplier Credit 14 Days";
}

const DEFAULT_INVENTORY_ACCOUNT = "1310 Merchandise & Finished Goods Inventory";

/**
 * One draft purchase order per supplier not yet ordered from. Lines keep the item, quantity and
 * unit cost; 7.5% VAT is added as on a new purchase order. The order is dated `today`, and its
 * target date is the batch's "needed by" date (or the supplier's terms when none is set).
 */
export function buildPurchaseOrders(
  batch: TransactionRecord,
  suppliers: readonly RequisitionParty[],
  today: string,
  makeId: (index: number) => string,
): TransactionRecord[] {
  const done = new Set(convertedOrders(batch.details).map((o) => o.supplier.trim().toLowerCase()));
  const groups = groupBySupplier(batch.lineItems).filter((g) => !done.has(g.supplier.toLowerCase()));
  return groups.map((group, index) => {
    const party = suppliers.find((s) => s.name.trim().toLowerCase() === group.supplier.toLowerCase());
    const terms = party?.details?.paymentTerms;
    const termsDays = paymentTermsDays(terms);
    const lineItems: TransactionLineItem[] = group.lines.map((l, i) => ({
      id: `line-${i + 1}`,
      description: l.description.trim(),
      accountCode: l.accountCode?.trim() || DEFAULT_INVENTORY_ACCOUNT,
      quantity: toAmount(l.quantity),
      unitPriceNgn: toAmount(l.unitPriceNgn),
      vatApplicable: true,
      ...(l.itemId ? { itemId: l.itemId } : {}),
    }));
    const draft: TransactionRecord = {
      id: makeId(index),
      typeId: "purchase-orders",
      reference: "PO-NEW",
      counterparty: party?.name ?? group.supplier,
      ...(party ? { counterpartyId: party.id } : {}),
      date: today,
      dueDate: batch.dueDate && batch.dueDate >= today ? batch.dueDate : addDays(today, termsDays ?? 14),
      status: "Draft",
      amountNgn: 0,
      vatAmountNgn: 0,
      whtRatePct: 0,
      whtAmountNgn: 0,
      paymentMethod: poPaymentMethodForTerms(terms),
      bankOrGlAccount: "Non-Posting Purchase Commitment · Converts to GRN / Vendor Bill",
      memo: `From purchase request ${batch.reference} (${batch.counterparty}).`,
      lineItems,
      details: {
        ...(batch.details?.warehouse ? { shipToWarehouse: batch.details.warehouse } : {}),
        fromRequisitionId: batch.id,
        fromRequisition: batch.reference,
        ...(terms ? { paymentTerms: terms } : {}),
      },
    };
    const totals = computeRecordTotals({ ...draft, vatEnabled: true });
    return { ...draft, amountNgn: totals.grandTotal, vatAmountNgn: totals.vatAmount };
  });
}

/** The batch once purchase orders have been made: Converted, with links to them. */
export function markConverted(batch: TransactionRecord, made: readonly ConvertedOrder[], convertedAt: string): TransactionRecord {
  const all = [...convertedOrders(batch.details), ...made];
  return {
    ...batch,
    status: "Posted",
    details: { ...batch.details, purchaseOrders: JSON.stringify(all), convertedAt },
  };
}

/** Saving an approved batch with changes sends it back for approval. */
export function detailsAfterEdit(details: Readonly<Record<string, string>>): Record<string, string> {
  const { approvedBy: _a, approvedById: _b, approvedAt: _c, selfApproved: _d, ...rest } = details;
  return rest;
}

// ---------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The batch as a spreadsheet (CSV): one row per ticked line. */
export function requisitionCsv(batch: TransactionRecord): string {
  const rows: (string | number)[][] = [
    ["Request", "Batch", "Request date", "Needed by", "Warehouse", "Item", "Quantity", "Unit cost (NGN)", "Line total (NGN)", "Supplier"],
  ];
  for (const l of activeRequisitionLines(batch.lineItems)) {
    rows.push([
      batch.reference,
      batch.counterparty,
      batch.date,
      batch.dueDate ?? "",
      batch.details?.warehouse ?? "",
      l.description.trim(),
      toAmount(l.quantity),
      toAmount(l.unitPriceNgn).toFixed(2),
      lineTotalNgn(l).toFixed(2),
      l.supplier?.trim() ?? "",
    ]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
