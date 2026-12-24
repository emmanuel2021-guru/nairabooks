"use client";

/**
 * The body of a purchase request batch ("Select for Purchase Orders"): which warehouse it is for,
 * the items to buy (item, quantity, unit cost, supplier), a picker that fills the list from stock
 * at or below its reorder point, and the next step (approve, make purchase orders, cancel, export).
 * The rules are in requisition-rules.ts; the editor saves the record.
 */
import React, { useId, useMemo, useState } from "react";
import { Check, Download, PackageSearch, Plus, ShoppingCart, ThumbsUp, Trash2, XCircle } from "lucide-react";
import Link from "next/link";
import { StatusPill } from "@/components/workspace/DashboardKit";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { formatNaira } from "@/components/admin/party-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";
import {
  activeRequisitionLines,
  convertedOrders,
  groupBySupplier,
  lineTotalNgn,
  stageLabel,
  type LowStockSuggestion,
  type RequisitionStage,
} from "@/components/transactions/requisition-rules";

/** A stock item the item box can be filled from. */
export interface RequisitionCatalogItem {
  readonly itemId: string;
  readonly name: string;
  readonly unitCostNgn: number;
  readonly supplier: string;
  readonly inventoryAccount: string;
}

export interface RequisitionPanelProps {
  readonly lines: readonly TransactionLineItem[];
  readonly onUpdateLine: (index: number, patch: Partial<TransactionLineItem>) => void;
  readonly onAddLines: (lines: readonly Partial<TransactionLineItem>[]) => void;
  readonly onRemoveLine: (index: number) => void;
  readonly warehouse: string;
  readonly warehouseOptions: readonly string[];
  readonly onWarehouseChange: (value: string) => void;
  readonly suggestions: readonly LowStockSuggestion[];
  readonly catalog: readonly RequisitionCatalogItem[];
  readonly supplierNames: readonly string[];
  readonly stage: RequisitionStage;
  readonly details: Readonly<Record<string, string>>;
  readonly locked: boolean;
  /** Shown only for a saved batch. */
  readonly actions?: {
    readonly busy: boolean;
    readonly onApprove: () => void;
    readonly onConvert: () => void;
    readonly onCancel: () => void;
    readonly onExport: () => void;
  };
}

const INPUT =
  "min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-3 text-sm text-ink disabled:bg-surfaceAlt sm:min-h-[38px]";
const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-card transition hover:bg-primaryHover disabled:cursor-not-allowed disabled:opacity-50";
/** Line grid: stacked on narrow screens, one row per line from 1100px. */
const ROW =
  "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3 min-[1100px]:grid-cols-[auto_minmax(0,2.2fr)_5.5rem_8rem_minmax(0,1.6fr)_7.5rem_2.75rem] min-[1100px]:items-center";
const CELL_LABEL = "mb-1 block text-2xs font-semibold text-mutedInk min-[1100px]:hidden";

const STAGE_TONE: Readonly<Record<RequisitionStage, "positive" | "warning" | "negative" | "neutral">> = {
  draft: "neutral",
  waiting: "warning",
  approved: "positive",
  converted: "positive",
  cancelled: "negative",
};

function displayDateTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function RequisitionPanel(props: RequisitionPanelProps) {
  const {
    lines,
    onUpdateLine,
    onAddLines,
    onRemoveLine,
    warehouse,
    warehouseOptions,
    onWarehouseChange,
    suggestions,
    catalog,
    supplierNames,
    stage,
    details,
    locked,
    actions,
  } = props;
  const uid = useId();
  const itemListId = `${uid}-items`;
  const supplierListId = `${uid}-suppliers`;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [qtyErrors, setQtyErrors] = useState<Readonly<Record<string, string>>>({});

  const groups = useMemo(() => groupBySupplier(lines), [lines]);
  const active = useMemo(() => activeRequisitionLines(lines), [lines]);
  const noSupplier = active.filter((l) => !l.supplier?.trim()).length;
  const orders = convertedOrders(details);
  // Suppliers already ordered from (a conversion that stopped part-way) are not ordered again.
  const toOrder = groups.filter((g) => !orders.some((o) => o.supplier.toLowerCase() === g.supplier.toLowerCase()));

  function openPicker() {
    setPicked(new Set(suggestions.map((s) => s.itemId)));
    setPickerOpen(true);
  }

  function addPicked() {
    const chosen = suggestions.filter((s) => picked.has(s.itemId));
    onAddLines(
      chosen.map((s) => ({
        description: s.name,
        itemId: s.itemId,
        quantity: s.suggestedQty,
        unitPriceNgn: s.unitCostNgn,
        supplier: s.supplier,
        ...(s.inventoryAccount ? { accountCode: s.inventoryAccount } : {}),
      })),
    );
    setPickerOpen(false);
  }

  function changeItem(index: number, line: TransactionLineItem, text: string) {
    const match = catalog.find((c) => c.name.toLowerCase() === text.trim().toLowerCase());
    if (!match) {
      onUpdateLine(index, { description: text, ...(line.itemId ? { itemId: undefined } : {}) });
      return;
    }
    // A stock item picked by name brings its cost, preferred supplier and stock account.
    onUpdateLine(index, {
      description: match.name,
      itemId: match.itemId,
      ...(line.unitPriceNgn > 0 ? {} : { unitPriceNgn: match.unitCostNgn }),
      ...(line.supplier?.trim() ? {} : { supplier: match.supplier }),
      ...(match.inventoryAccount ? { accountCode: match.inventoryAccount } : {}),
    });
  }

  function changeQty(index: number, line: TransactionLineItem, text: string) {
    const cleaned = text.replace(/,/g, "").trim();
    if (cleaned.startsWith("-")) {
      setQtyErrors((e) => ({ ...e, [line.id]: "A quantity can't be below zero." }));
      return;
    }
    const n = Number(cleaned);
    if (cleaned !== "" && !Number.isFinite(n)) {
      setQtyErrors((e) => ({ ...e, [line.id]: "Enter a number." }));
      return;
    }
    setQtyErrors((e) => {
      const { [line.id]: _gone, ...rest } = e;
      return rest;
    });
    onUpdateLine(index, { quantity: cleaned === "" ? 0 : Math.round(n * 1000) / 1000 });
  }

  const approvedNote = details.approvedBy
    ? `Approved by ${details.approvedBy}${details.approvedAt ? ` on ${displayDateTime(details.approvedAt)}` : ""}${
        details.selfApproved === "true" ? " (the same person who asked for it)" : ""
      }.`
    : "";

  return (
    <div className="space-y-5" data-testid="requisition-panel">
      {/* Where things stand, and the next step for a saved batch. */}
      <div className="flex flex-col gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={STAGE_TONE[stage]}>{stageLabel(stage)}</StatusPill>
            <span className="text-xs text-mutedInk">Doesn&apos;t affect your books until goods are received.</span>
          </div>
          {details.requestedBy && <p className="text-xs text-mutedInk">Requested by {details.requestedBy}.</p>}
          {approvedNote && <p className="text-xs text-mutedInk">{approvedNote}</p>}
          {actions && stage === "approved" && (
            <p className="text-xs text-mutedInk">Saving changes to the items sends it back for approval.</p>
          )}
          {orders.length > 0 && (
            <p className="text-xs text-ink">
              Purchase orders:{" "}
              {orders.map((o, i) => (
                <React.Fragment key={o.id}>
                  {i > 0 && ", "}
                  <Link className="font-semibold underline" href={`/transactions/purchase-orders/${encodeURIComponent(o.id)}`}>
                    {o.reference}
                  </Link>{" "}
                  ({o.supplier})
                </React.Fragment>
              ))}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap gap-2">
            {stage === "waiting" && (
              <button type="button" className={PRIMARY} disabled={actions.busy} onClick={actions.onApprove}>
                <ThumbsUp className="h-4 w-4" aria-hidden="true" />
                <span>Approve</span>
              </button>
            )}
            {stage === "approved" && (
              <button
                type="button"
                className={PRIMARY}
                disabled={actions.busy || noSupplier > 0 || active.length === 0}
                title={noSupplier > 0 ? "Every item needs a supplier first" : undefined}
                onClick={actions.onConvert}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                <span>
                  Create {toOrder.length || ""} purchase order{toOrder.length === 1 ? "" : "s"}
                </span>
              </button>
            )}
            <button type="button" className={BUTTON} disabled={actions.busy} onClick={actions.onExport}>
              <Download className="h-4 w-4 text-mutedInk" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            {(stage === "draft" || stage === "waiting" || stage === "approved") && (
              <button
                type="button"
                className={BUTTON}
                disabled={actions.busy}
                aria-expanded={confirmCancel}
                onClick={() => setConfirmCancel(true)}
              >
                <XCircle className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                <span>Cancel request</span>
              </button>
            )}
          </div>
        )}
      </div>

      {actions && confirmCancel && (
        <div
          role="alertdialog"
          aria-labelledby={`${uid}-cancel-title`}
          className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-destructiveSoft px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p id={`${uid}-cancel-title`} className="text-sm font-medium text-destructiveSoftInk">
            Cancel this request? It stays in the list marked Cancelled and can&apos;t be ordered from.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={() => setConfirmCancel(false)}>
              Keep it
            </button>
            <button
              type="button"
              className={PRIMARY}
              disabled={actions.busy}
              onClick={() => {
                setConfirmCancel(false);
                actions.onCancel();
              }}
            >
              Cancel request
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="req-warehouse" className="block text-xs font-semibold text-ink">
            Deliver to warehouse
          </label>
          <select
            id="req-warehouse"
            value={warehouse}
            disabled={locked}
            onChange={(e) => onWarehouseChange(e.target.value)}
            className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
          >
            <option value="">Any warehouse</option>
            {warehouseOptions.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-mutedInk">
            {warehouseOptions.length > 0
              ? "From the warehouses on your stock items (Admin → Inventory)."
              : "Add a warehouse location to your stock items in Admin → Inventory to pick one here."}
          </p>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">Items to buy</h3>
          {!locked && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={BUTTON}
                onClick={() => (pickerOpen ? setPickerOpen(false) : openPicker())}
                aria-expanded={pickerOpen}
                aria-controls={`${uid}-low-stock`}
              >
                <PackageSearch className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                <span>Fill from low stock{suggestions.length > 0 ? ` (${suggestions.length})` : ""}</span>
              </button>
              <button type="button" className={BUTTON} onClick={() => onAddLines([{}])}>
                <Plus className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                <span>Add item</span>
              </button>
            </div>
          )}
        </div>

        {pickerOpen && !locked && (
          <section
            id={`${uid}-low-stock`}
            aria-label="Stock at or below its reorder point"
            className="space-y-3 rounded-2xl border border-borderInteractive bg-surface p-4"
          >
            {suggestions.length === 0 ? (
              <p className="text-sm text-mutedInk">
                Nothing is at or below its reorder point{warehouse ? ` in ${warehouse}` : ""}. Set a “Minimum Reorder
                Stock” on your stock items in Admin → Inventory for them to show here.
              </p>
            ) : (
              <>
                <p className="text-xs text-mutedInk">
                  Suggested quantities bring what is available (on hand less what is promised on sales orders) back up
                  to twice the reorder point. You can change them after adding.
                </p>
                <ul className="divide-y divide-borderSubtle overflow-hidden rounded-xl border border-borderSubtle">
                  {suggestions.map((s) => {
                    const on = picked.has(s.itemId);
                    return (
                      <li key={s.itemId}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          aria-label={`Add ${s.name}: ${s.available} available, reorder at ${s.reorderPoint}, order ${s.suggestedQty}`}
                          onClick={() =>
                            setPicked((prev) => {
                              const next = new Set(prev);
                              if (next.has(s.itemId)) next.delete(s.itemId);
                              else next.add(s.itemId);
                              return next;
                            })
                          }
                          className="flex min-h-[44px] w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-surfaceAlt"
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                              on ? "border-transparent bg-primary text-primary-foreground" : "border-borderInteractive"
                            }`}
                          >
                            {on && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-ink">{s.name}</span>
                            <span className="block text-xs text-mutedInk">
                              {s.available.toLocaleString("en-NG")} available · reorder at{" "}
                              {s.reorderPoint.toLocaleString("en-NG")}
                              {s.supplier ? ` · ${s.supplier}` : " · no preferred supplier"}
                              {s.warehouse ? ` · ${s.warehouse}` : ""}
                            </span>
                          </span>
                          <span className="shrink-0 text-right text-xs">
                            <span className="block font-semibold tabular-nums text-ink">
                              Order {s.suggestedQty.toLocaleString("en-NG")}
                            </span>
                            <span className="block tabular-nums text-mutedInk">
                              {formatNaira(s.suggestedQty * s.unitCostNgn)}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" className={BUTTON} onClick={() => setPickerOpen(false)}>
                    Close
                  </button>
                  <button type="button" className={PRIMARY} disabled={picked.size === 0} onClick={addPicked}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>
                      Add {picked.size} item{picked.size === 1 ? "" : "s"}
                    </span>
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        <datalist id={itemListId}>
          {catalog.map((c) => (
            <option key={c.itemId} value={c.name} />
          ))}
        </datalist>
        <datalist id={supplierListId}>
          {supplierNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>

        {lines.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-3 text-xs font-medium text-mutedInk">
            No items yet. Use Fill from low stock, or Add item.
          </p>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-borderSubtle bg-surface">
            <div
              aria-hidden="true"
              className={`${ROW} hidden border-b border-borderSubtle bg-surfaceAlt text-xs font-semibold text-mutedInk min-[1100px]:grid`}
            >
              <span className="w-7" />
              <span>Item</span>
              <span className="text-right">Qty</span>
              <span className="text-right">Unit cost</span>
              <span>Supplier</span>
              <span className="text-right">Total</span>
              <span />
            </div>
            <ul className="divide-y divide-borderSubtle">
              {lines.map((line, index) => {
                const n = index + 1;
                const included = line.selected !== false;
                const err = qtyErrors[line.id];
                return (
                  <li key={line.id} className={`${ROW} ${included ? "" : "opacity-60"}`} data-testid={`req-line-${n}`}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={included}
                      aria-label={`Include line ${n}${line.description ? `, ${line.description}` : ""}`}
                      disabled={locked}
                      onClick={() => onUpdateLine(index, { selected: !included })}
                      className={`row-span-4 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition min-[1100px]:row-span-1 min-[1100px]:h-7 min-[1100px]:w-7 ${
                        included ? "border-transparent bg-surfaceSubtle text-ink" : "border-borderInteractive bg-surface text-transparent"
                      }`}
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <div className="min-w-0">
                      <label htmlFor={`req-item-${line.id}`} className={CELL_LABEL}>
                        Item
                      </label>
                      <input
                        id={`req-item-${line.id}`}
                        type="text"
                        list={itemListId}
                        aria-label={`Line ${n} item`}
                        value={line.description}
                        disabled={locked}
                        placeholder="Stock item or what to buy"
                        onChange={(e) => changeItem(index, line, e.target.value)}
                        className={`${INPUT} font-semibold`}
                      />
                    </div>
                    <div className="col-start-2 grid grid-cols-2 gap-2 min-[1100px]:contents">
                      <div>
                        <label htmlFor={`req-qty-${line.id}`} className={CELL_LABEL}>
                          Qty
                        </label>
                        <input
                          id={`req-qty-${line.id}`}
                          type="text"
                          inputMode="decimal"
                          aria-label={`Line ${n} quantity`}
                          aria-invalid={err ? true : undefined}
                          aria-describedby={err ? `req-qty-err-${line.id}` : undefined}
                          value={line.quantity ? String(line.quantity) : ""}
                          disabled={locked}
                          placeholder="0"
                          onChange={(e) => changeQty(index, line, e.target.value)}
                          className={`${INPUT} text-right tabular-nums`}
                        />
                      </div>
                      <div>
                        <label htmlFor={`req-cost-${line.id}`} className={CELL_LABEL}>
                          Unit cost (₦)
                        </label>
                        <MoneyInput
                          id={`req-cost-${line.id}`}
                          aria-label={`Line ${n} unit cost (NGN)`}
                          value={line.unitPriceNgn}
                          disabled={locked}
                          onValueChange={(v) => onUpdateLine(index, { unitPriceNgn: Math.round(Math.max(0, v) * 100) / 100 })}
                          className={`${INPUT} text-right tabular-nums`}
                        />
                      </div>
                    </div>
                    <div className="col-start-2 min-w-0 min-[1100px]:col-start-auto">
                      <label htmlFor={`req-supplier-${line.id}`} className={CELL_LABEL}>
                        Supplier
                      </label>
                      <input
                        id={`req-supplier-${line.id}`}
                        type="text"
                        list={supplierListId}
                        aria-label={`Line ${n} supplier`}
                        value={line.supplier ?? ""}
                        disabled={locked}
                        placeholder="Who to buy from"
                        onChange={(e) => onUpdateLine(index, { supplier: e.target.value })}
                        className={INPUT}
                      />
                    </div>
                    <div className="col-start-2 flex items-center justify-between gap-2 min-[1100px]:col-start-auto min-[1100px]:contents">
                      <p className="text-sm font-semibold tabular-nums text-ink min-[1100px]:text-right" aria-label={`Line ${n} total`}>
                        <span className="mr-1 text-xs font-medium text-mutedInk min-[1100px]:hidden">Total</span>
                        {formatNaira(lineTotalNgn(line))}
                      </p>
                      {!locked && (
                        <button
                          type="button"
                          onClick={() => onRemoveLine(index)}
                          aria-label={`Remove line ${n}${line.description ? `, ${line.description}` : ""}`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk min-[1100px]:h-9 min-[1100px]:w-9"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    {err && (
                      <p id={`req-qty-err-${line.id}`} role="alert" className="col-start-2 text-xs font-medium text-destructiveSoftInk min-[1100px]:col-span-6">
                        {err}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {toOrder.length > 0 && !locked && (
          <div className="rounded-2xl bg-surfaceAlt px-4 py-3 text-xs text-ink" data-testid="supplier-summary">
            <p className="font-semibold">
              {orders.length > 0
                ? "Purchase orders still to make:"
                : `${toOrder.length} purchase order${toOrder.length === 1 ? "" : "s"} when this is converted:`}
            </p>
            <ul className="mt-1 space-y-0.5">
              {toOrder.map((g) => (
                <li key={g.supplier} className="flex justify-between gap-3">
                  <span className="truncate">
                    {g.supplier} · {g.lines.length} item{g.lines.length === 1 ? "" : "s"}
                  </span>
                  <span className="tabular-nums">{formatNaira(g.totalNgn)} before VAT</span>
                </li>
              ))}
            </ul>
            {noSupplier > 0 && (
              <p className="mt-1 font-medium text-warningSoftInk">
                {noSupplier} item{noSupplier === 1 ? " has" : "s have"} no supplier yet.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
