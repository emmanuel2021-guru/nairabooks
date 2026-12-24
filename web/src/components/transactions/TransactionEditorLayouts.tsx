"use client";

import React from "react";
import type { OpenDocument } from "@/components/reports/ledger-report-rows";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, Plus, Scale, Trash2 } from "lucide-react";
import {
  formatNaira,
  parseAmountNumber,
  type TransactionLineItem,
  type TransactionTypeId,
} from "@/components/transactions/transactions-data";
import type { EditorLayoutKind } from "@/components/transactions/transaction-editor-schemas";
import { MoneyInput } from "@/components/transactions/MoneyInput";
import { WHT_RATE_OPTIONS } from "@/components/transactions/invoice-rules";
import { LINE_KIND_LABELS, lineKindOf, type LineKind } from "@/components/transactions/time-billing";
import { ADMIN_STORE_EVENT, loadAdminRecords } from "@/components/admin/admin-store";
import { loadTransactions } from "@/components/transactions/transactions-store";
import { onHandLabel, type Overpayment } from "@/components/transactions/receipt-rules";
import { describeLineIssues, lineIssues } from "@/components/transactions/document-lines";
import { LineDescriptionField, type StockOption } from "@/components/transactions/LineDescriptionField";
import {
  computeStockCount,
  computeStockOnHand,
  isTrackedStockItem,
  parseAccountCode,
  roundNaira,
  runInventoryCosting,
  stockItemUnitCost,
  stockItemUnitPrice,
} from "@/lib/posting-rules";

/** A line cell: a stacked block in the card layout, a table cell from 1100px. */
const CELL = "block min-w-0 min-[1100px]:table-cell min-[1100px]:px-3 min-[1100px]:py-2 min-[1100px]:align-middle";
/** A field's name above it in the card layout (the table header names it on wide screens). */
const STACK_LABEL = "mb-1 block text-2xs font-semibold text-mutedInk min-[1100px]:hidden";

/** A bill line copied from a goods receipt: its quantity and price are fixed. */
function isLineFromReceipt(typeId: string, line: { readonly linkedTxId?: string }): boolean {
  return typeId === "bills" && Boolean(line.linkedTxId);
}
const FROM_RECEIPT_TITLE = "Copied from the goods receipt. Remove the line to change it, or add another line for any difference.";

/** Types whose lines buy stock in (priced at cost) rather than sell it (priced at list). */
const PURCHASE_LINE_TYPES: ReadonlySet<string> = new Set([
  "purchase-orders",
  "select-for-purchase-orders",
  "purchases-receive-inventory",
  "bills",
  "write-checks",
  "vendor-credit-memos",
]);

/**
 * Account choices for a line: the company's chart, plus the line's current value if it is
 * not in the chart (older records) and an empty "automatic" choice.
 */
function AccountOptions({
  options,
  value,
  emptyLabel,
}: {
  readonly options: readonly string[];
  readonly value: string;
  readonly emptyLabel: string;
}) {
  return (
    <>
      {/* The blank choice only while nothing is picked: it is not something to pick again. */}
      {!value && <option value="">{emptyLabel}</option>}
      {value && !options.includes(value) && <option value={value}>{value}</option>}
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
    </>
  );
}

interface LayoutCanvasProps {
  readonly layout: EditorLayoutKind;
  readonly typeId: TransactionTypeId;
  readonly isFullMode: boolean;
  readonly accountOptions: readonly string[];
  readonly lineItems: readonly TransactionLineItem[];
  readonly onUpdateLine: (index: number, patch: Partial<TransactionLineItem>) => void;
  readonly onAddLine: (entryKind?: TransactionLineItem["entryKind"]) => void;
  readonly onRemoveLine: (index: number) => void;
  readonly details: Readonly<Record<string, string>>;
  readonly onUpdateDetail: (key: string, value: string) => void;
  readonly vatEnabled: boolean;
  readonly memo: string;
  readonly onMemoChange: (value: string) => void;
  /** Receipts / payments: the party's unpaid invoices or bills, to tick off. */
  readonly openDocuments?: readonly OpenDocument[];
  readonly counterparty?: string;
  readonly onLinkDocument?: (doc: OpenDocument) => void;
  /** Time & expense invoices: each line is Time, Expense or Item. */
  readonly lineKinds?: boolean;
  readonly onSetLineKind?: (index: number, kind: LineKind) => void;
  /** Live stock on hand by item id: the stock picker shows it instead of the opening count. */
  readonly stockOnHand?: ReadonlyMap<string, number>;
  /**
   * Customer receipts: plain labels (cash sale items, invoices being paid, customer credit),
   * invoice numbers locked once picked, and a fix for paying more than an invoice owes.
   */
  readonly receiptMode?: boolean;
  readonly overpayments?: readonly Overpayment[];
  readonly onKeepExtraAsCredit?: (over: Overpayment) => void;
  readonly onAddCustomerCredit?: () => void;
  /**
   * Supplier payments: bills first, plain labels (bills being paid, older amounts owed, advances,
   * items bought for cash), bill numbers locked once picked, and fixes for paying too much.
   */
  readonly supplierMode?: boolean;
  readonly onKeepExtraAsAdvance?: (over: Overpayment) => void;
  readonly onAddAdvance?: () => void;
  readonly canAddAdvance?: boolean;
  /** Older amounts typed beyond what is owed outside the open bills. */
  readonly oldBalanceExtraNgn?: number;
  readonly owedOutsideBillsNgn?: number | null;
  readonly onMoveOldExtraToAdvance?: () => void;
  /** Document layout: a calmer line table that reads like the printed document. */
  readonly documentStyle?: boolean;
  /** No stock search on the lines (a late fee or other charge is never a stock item). */
  readonly noStockPicker?: boolean;
  /** Placeholder for a line's description (default "Item or service description"). */
  readonly linePlaceholder?: string;
  /**
   * Credit notes: a stock item keeps the line on the document's account (Sales Returns), and
   * stock lines get a "Back in stock" tick (returnToStock).
   */
  readonly creditNoteLines?: boolean;
  /** Bills: each line can carry its own WHT rate (Full mode); blank uses the document's rate. */
  readonly lineWhtRates?: boolean;
  readonly documentWhtRatePct?: number;
  /** Each line's account picker shows in Simple mode too (cheques: rent isn't diesel). */
  readonly simpleLineAccounts?: boolean;
  /** Heading of the line account column (default "GL Account"). */
  readonly accountLabel?: string;
}

interface IndexedLineRow {
  readonly line: TransactionLineItem;
  readonly originalIndex: number;
}

interface LineItemsTableProps {
  readonly title: string;
  readonly addButtonLabel: string;
  readonly rowAriaPrefix: string;
  readonly typeId: TransactionTypeId;
  readonly descriptionPlaceholder: string;
  readonly emptyMessage?: string;
  readonly rows: readonly IndexedLineRow[];
  readonly totalLineCount: number;
  readonly isFullMode: boolean;
  readonly accountOptions: readonly string[];
  readonly vatEnabled: boolean;
  readonly prefersReduced: boolean | null;
  readonly onAdd: () => void;
  readonly onUpdateLine: (index: number, patch: Partial<TransactionLineItem>) => void;
  readonly onRemoveLine: (index: number) => void;
  readonly lineKinds?: boolean;
  readonly onSetLineKind?: (index: number, kind: LineKind) => void;
  readonly stockOnHand?: ReadonlyMap<string, number>;
  readonly documentStyle?: boolean;
  readonly noStockPicker?: boolean;
  readonly creditNoteLines?: boolean;
  readonly lineWhtRates?: boolean;
  readonly documentWhtRatePct?: number;
  readonly showAccounts?: boolean;
  readonly accountLabel?: string;
}

function LineItemsTable({
  title,
  addButtonLabel,
  rowAriaPrefix,
  typeId,
  descriptionPlaceholder,
  emptyMessage,
  rows,
  totalLineCount,
  isFullMode,
  accountOptions,
  vatEnabled,
  prefersReduced,
  onAdd,
  onUpdateLine,
  onRemoveLine,
  lineKinds = false,
  onSetLineKind,
  stockOnHand,
  documentStyle = false,
  noStockPicker = false,
  creditNoteLines = false,
  lineWhtRates = false,
  documentWhtRatePct = 0,
  showAccounts = isFullMode,
  accountLabel = "GL Account",
}: LineItemsTableProps) {
  // The line being typed in isn't reported as unfinished until you leave it.
  const [activeLineId, setActiveLineId] = React.useState<string | null>(null);
  // A minus typed into a quantity or price is refused; this says why, instead of nothing happening.
  const [refusedNote, setRefusedNote] = React.useState<string | null>(null);
  const refuse = (rowNum: number, what: "quantity" | "price") =>
    setRefusedNote(
      `${rowAriaPrefix} ${rowNum}: a ${what} can't be negative.${
        PURCHASE_LINE_TYPES.has(typeId) ? " For goods returned or a refund, record a supplier credit." : " For a refund or return, use a credit note."
      }`,
    );
  const issues = documentStyle
    ? lineIssues(rows.map((r) => r.line)).filter((i) => i.lineId !== activeLineId)
    : [];
  // A lone line can't be removed, so the Action column only appears with two or more.
  const showActions = totalLineCount > 1;
  // Stock items arrive from the server shortly after a fresh page load: follow the store.
  const [inventoryItems, setInventoryItems] = React.useState(() =>
    loadAdminRecords().filter((r) => r.module === "inventory"),
  );
  React.useEffect(() => {
    const refresh = () => setInventoryItems(loadAdminRecords().filter((r) => r.module === "inventory"));
    refresh();
    window.addEventListener(ADMIN_STORE_EVENT, refresh);
    return () => window.removeEventListener(ADMIN_STORE_EVENT, refresh);
  }, []);
  // Stock as the description box lists it: sale price (cost on purchases) and quantity on hand.
  const isPurchase = PURCHASE_LINE_TYPES.has(typeId);
  const activeStockCount = inventoryItems.filter((i) => i.isActive).length;
  const stockOptions: StockOption[] = inventoryItems.map((inv) => {
    const price = isPurchase ? stockItemUnitCost(inv) : stockItemUnitPrice(inv);
    // Quantity only: the headline's stock value is at cost, not for a sales screen.
    const onHand = stockOnHand
      ? isTrackedStockItem(inv)
        ? onHandLabel(stockOnHand.get(inv.id) ?? 0).trim().replace(/^\(|\)$/g, "")
        : ""
      : (inv.primaryMetricValue?.split(" · ")[0] ?? "");
    return {
      id: inv.id,
      code: inv.code,
      name: inv.name,
      isActive: inv.isActive,
      detail: [price > 0 ? formatNaira(price) : "", onHand].filter(Boolean).join(" · ") || undefined,
    };
  });
  const pickStockItem = (originalIndex: number, line: TransactionLineItem, itemId: string) => {
    const item = inventoryItems.find((i) => i.id === itemId);
    if (!item) return;
    const price = isPurchase ? stockItemUnitCost(item) : stockItemUnitPrice(item);
    const glCode = parseAccountCode(isPurchase ? item.details?.glInventoryAcct : item.details?.glSalesAcct);
    const glOption = glCode ? accountOptions.find((opt) => parseAccountCode(opt) === glCode) : undefined;
    const typedDescription = isPurchase ? item.details?.purchaseDescription : item.details?.salesDescription;
    onUpdateLine(originalIndex, {
      description: typedDescription?.trim() || item.name,
      unitPriceNgn: price > 0 ? price : line.unitPriceNgn,
      // A credit note credits Sales Returns whatever the item normally sells to.
      accountCode: creditNoteLines ? line.accountCode : (glOption ?? line.accountCode),
      itemId: item.id,
      ...(creditNoteLines ? { returnToStock: true } : {}),
    });
  };
  const addButton = (
    <button
      type="button"
      data-enter-add=""
      onClick={onAdd}
      className={
        documentStyle
          ? "inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink transition hover:bg-surfaceAlt sm:min-h-[36px]"
          : "inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink transition hover:bg-surfaceAlt sm:min-h-[38px]"
      }
    >
      <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
      <span>{addButtonLabel}</span>
    </button>
  );
  return (
    <div className={documentStyle ? "nb-doc-lines space-y-2" : "space-y-3"} data-enter-lines="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-ink">{title}</p>
        {refusedNote ? (
          <p role="status" data-testid="line-refused" className="text-xs font-medium text-warningSoftInk">
            {refusedNote}
          </p>
        ) : documentStyle ? (
          // Lines started but not finished, e.g. "Line 2 needs a price".
          <p role="status" data-testid="line-issues" className="text-xs font-medium text-warningSoftInk">
            {describeLineIssues(issues, rowAriaPrefix)}
          </p>
        ) : (
          addButton
        )}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-4 text-xs font-medium text-mutedInk">
          {emptyMessage ?? "No items added yet."}
        </div>
      ) : (
        // Wide screens: a table; in Full mode Description gets 36% and GL Account the rest of the free width.
        // Below 1100px each line is a card with its fields stacked, so nothing is cut off.
        // Document style: no box, just rules above and below, like the printed table.
        <div className={documentStyle ? "border-y border-borderInteractive" : "overflow-hidden rounded-2xl border border-borderSubtle"}>
          <table className="block w-full border-collapse bg-surface text-left text-xs min-[1100px]:table min-[1100px]:table-fixed">
            <thead
              className={`hidden border-b border-borderSubtle text-xs font-semibold text-mutedInk min-[1100px]:table-header-group ${
                documentStyle ? "uppercase tracking-wider [&_th]:text-2xs" : "bg-surfaceAlt"
              }`}
            >
              <tr>
                <th scope="col" className={`px-3 py-2.5 ${showAccounts ? "w-[36%]" : ""}`}>Description</th>
                {showAccounts && <th scope="col" className="px-3 py-2.5">{accountLabel}</th>}
                <th scope="col" className="w-[68px] px-3 py-2.5 text-right">{lineKinds ? "Qty / Hrs" : "Qty"}</th>
                <th scope="col" className="w-[124px] px-3 py-2.5 text-right">{lineKinds ? "Price / Rate (₦)" : "Unit Price (₦)"}</th>
                {vatEnabled && <th scope="col" className="w-[56px] px-3 py-2.5 text-center">VAT 7.5%</th>}
                <th scope="col" className="w-[116px] px-3 py-2.5 text-right">Line Total</th>
                {showActions && <th scope="col" className="w-[52px] px-3 py-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="block divide-y divide-borderSubtle min-[1100px]:table-row-group">
              <AnimatePresence initial={false}>
                {rows.map(({ line, originalIndex }, displayIndex) => {
                  const lineBase = line.quantity * line.unitPriceNgn;
                  const rowNum = displayIndex + 1;
                  const kind = lineKinds ? lineKindOf(line) : null;
                  // On a time & expense invoice the stock picker is for Item lines only.
                  const showStockPicker = !noStockPicker && inventoryItems.length > 0 && (kind === null || kind === "item");
                  return (
                    <motion.tr
                      key={line.id}
                      onFocus={documentStyle ? () => setActiveLineId(line.id) : undefined}
                      onBlur={
                        documentStyle
                          ? (e) => {
                              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setActiveLineId(null);
                            }
                          : undefined
                      }
                      data-enter-row=""
                      data-enter-blank={!line.description.trim() && line.unitPriceNgn === 0 ? "" : undefined}
                      initial={prefersReduced ? false : { opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={prefersReduced ? undefined : { opacity: 0 }}
                      className="grid grid-cols-2 gap-x-3 gap-y-2.5 p-3 sm:grid-cols-4 min-[1100px]:table-row min-[1100px]:p-0"
                    >
                      <td className={`${CELL} col-span-2 sm:col-span-4`}>
                        <span className={STACK_LABEL} aria-hidden="true">Line {rowNum}</span>
                        {kind && (
                          <div className="mb-1 flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`${rowAriaPrefix} ${rowNum} type`}
                              value={kind}
                              onChange={(e) => onSetLineKind?.(originalIndex, e.target.value as LineKind)}
                              className="min-h-[44px] rounded-[10px] border border-borderInteractive bg-surface px-3 text-xs font-semibold text-ink min-[1100px]:min-h-[32px]"
                            >
                              {(Object.keys(LINE_KIND_LABELS) as LineKind[]).map((k) => (
                                <option key={k} value={k}>
                                  {LINE_KIND_LABELS[k]}
                                </option>
                              ))}
                            </select>
                            {line.sourceTicketId && (
                              <span className="rounded-full bg-surfaceAlt px-2 py-0.5 text-2xs font-medium text-mutedInk">
                                From a staff ticket
                              </span>
                            )}
                          </div>
                        )}
                        {/* One box: type a description, or search stock and pick an item. */}
                        <LineDescriptionField
                          id={`line-${line.id}-description`}
                          aria-label={`${rowAriaPrefix} ${rowNum} Description`}
                          value={line.description}
                          onChange={(description) => onUpdateLine(originalIndex, { description })}
                          options={showStockPicker ? stockOptions : []}
                          pickedId={line.itemId}
                          onPick={(itemId) => pickStockItem(originalIndex, line, itemId)}
                          placeholder={
                            showStockPicker
                              ? `Type a description or search stock (${activeStockCount} items)`
                              : descriptionPlaceholder
                          }
                          className="min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2.5 text-xs font-medium text-ink min-[1100px]:min-h-[38px]"
                        />
                        {creditNoteLines && line.itemId && (
                          <label className="mt-1.5 inline-flex min-h-[44px] items-center gap-2 text-xs font-medium text-ink min-[1100px]:min-h-[28px]">
                            <input
                              type="checkbox"
                              aria-label={`${rowAriaPrefix} ${rowNum} Back in stock`}
                              checked={line.returnToStock !== false}
                              onChange={(e) => onUpdateLine(originalIndex, { returnToStock: e.target.checked })}
                              className="h-4 w-4 accent-night"
                            />
                            <span>Back in stock</span>
                            <span className="text-mutedInk">
                              {line.returnToStock === false ? "(not returned, or written off)" : "(added back at cost)"}
                            </span>
                          </label>
                        )}
                      </td>
                      {showAccounts && (
                        <td className={`${CELL} col-span-2 sm:col-span-4`}>
                          <span className={STACK_LABEL} aria-hidden="true">{accountLabel}</span>
                          <select
                            aria-label={`${rowAriaPrefix} ${rowNum} Account`}
                            title={line.accountCode || "Usual account for this document"}
                            value={line.accountCode}
                            onChange={(e) =>
                              onUpdateLine(originalIndex, { accountCode: e.target.value })
                            }
                            className="min-h-[38px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2 text-xs font-medium text-ink"
                          >
                            <AccountOptions
                              options={accountOptions}
                              value={line.accountCode}
                              emptyLabel="Usual account for this document"
                            />
                          </select>
                          {lineWhtRates && isFullMode && (
                            <select
                              aria-label={`${rowAriaPrefix} ${rowNum} WHT rate`}
                              value={line.whtRatePct === undefined ? "" : String(line.whtRatePct)}
                              onChange={(e) =>
                                onUpdateLine(originalIndex, {
                                  whtRatePct: e.target.value === "" ? undefined : (Number(e.target.value) as 0 | 2 | 5 | 10),
                                })
                              }
                              className="mt-1.5 min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2 text-xs font-medium text-ink min-[1100px]:min-h-[34px]"
                            >
                              <option value="">WHT: bill rate ({documentWhtRatePct}%)</option>
                              {WHT_RATE_OPTIONS.map((o) => (
                                <option key={o.value} value={String(o.value)}>
                                  WHT: {o.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                      )}
                      <td className={`${CELL} min-[1100px]:text-right`}>
                        <span className={STACK_LABEL} aria-hidden="true">{kind === "time" ? "Hours" : "Qty"}</span>
                        <input
                          aria-label={`${rowAriaPrefix} ${rowNum} Quantity`}
                          type="number"
                          min="0"
                          step="any"
                          // A bill line copied from a goods receipt clears that receipt exactly.
                          readOnly={isLineFromReceipt(typeId, line)}
                          title={isLineFromReceipt(typeId, line) ? FROM_RECEIPT_TITLE : undefined}
                          value={line.quantity}
                          onChange={(e) => {
                            const typed = Number(e.target.value);
                            if (typed < 0 || e.target.value.trim().startsWith("-")) {
                              refuse(rowNum, "quantity");
                              return;
                            }
                            setRefusedNote(null);
                            // Part units (0.5 hr, 2.5 kg) are allowed; a zero quantity is caught on save.
                            onUpdateLine(originalIndex, { quantity: typed || 0 });
                          }}
                          className="min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2 text-right tabular-nums text-xs font-semibold text-ink min-[1100px]:min-h-[38px]"
                        />
                      </td>
                      <td className={`${CELL} min-[1100px]:text-right`}>
                        <span className={STACK_LABEL} aria-hidden="true">{kind === "time" ? "Rate (₦/hr)" : "Unit Price (₦)"}</span>
                        <MoneyInput
                          aria-label={`${rowAriaPrefix} ${rowNum} Unit Price (NGN)`}
                          readOnly={isLineFromReceipt(typeId, line)}
                          title={isLineFromReceipt(typeId, line) ? FROM_RECEIPT_TITLE : undefined}
                          value={line.unitPriceNgn}
                          onRefusedMinus={() => refuse(rowNum, "price")}
                          onValueChange={(price) => {
                            setRefusedNote(null);
                            // Naira prices are kept to the kobo.
                            onUpdateLine(originalIndex, {
                              unitPriceNgn: Math.max(0, roundNaira(price)),
                            });
                          }}
                          className="min-h-[44px] w-full rounded-[10px] border border-borderInteractive bg-surface px-2.5 text-right tabular-nums text-xs font-semibold text-ink min-[1100px]:min-h-[38px]"
                        />
                      </td>
                      {vatEnabled && (
                        <td className={`${CELL} min-[1100px]:text-center`}>
                          <span className={STACK_LABEL} aria-hidden="true">VAT 7.5%</span>
                          {/* A 44px tap target around the 16px tick box. */}
                          <label className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center min-[1100px]:min-h-[38px]">
                            <input
                              aria-label={`${rowAriaPrefix} ${rowNum} Apply 7.5% VAT`}
                              type="checkbox"
                              checked={line.vatApplicable}
                              onChange={(e) =>
                                onUpdateLine(originalIndex, { vatApplicable: e.target.checked })
                              }
                              className="h-4 w-4 accent-night"
                            />
                          </label>
                        </td>
                      )}
                      <td className={`${CELL} nb-money-cell text-xs font-semibold text-ink`}>
                        <span className={STACK_LABEL} aria-hidden="true">Line Total</span>
                        <span className="inline-flex min-h-[38px] items-center">{formatNaira(lineBase)}</span>
                      </td>
                      {showActions && (
                      <td className={`${CELL} text-right`}>
                        {(
                          <button
                            type="button"
                            onClick={() => onRemoveLine(originalIndex)}
                            aria-label={`Remove ${rowAriaPrefix.toLowerCase()} ${rowNum}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk min-[1100px]:h-8 min-[1100px]:w-8"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </td>
                      )}
                    </motion.tr>
                  );
                })}
              </AnimatePresence>
            </tbody>
          </table>
        </div>
      )}
      {/* Document style: add the next line where you would write it, under the last one. */}
      {documentStyle && <div>{addButton}</div>}
    </div>
  );
}

export function TransactionLayoutCanvas({
  layout,
  typeId,
  isFullMode,
  accountOptions,
  lineItems,
  onUpdateLine,
  onAddLine,
  onRemoveLine,
  details,
  onUpdateDetail,
  vatEnabled,
  memo,
  onMemoChange,
  openDocuments = [],
  counterparty = "",
  onLinkDocument,
  lineKinds = false,
  onSetLineKind,
  stockOnHand,
  receiptMode = false,
  supplierMode = false,
  onKeepExtraAsAdvance,
  onAddAdvance,
  canAddAdvance = false,
  oldBalanceExtraNgn = 0,
  owedOutsideBillsNgn = null,
  onMoveOldExtraToAdvance,
  overpayments = [],
  onKeepExtraAsCredit,
  onAddCustomerCredit,
  documentStyle = false,
  noStockPicker = false,
  linePlaceholder,
  creditNoteLines = false,
  lineWhtRates = false,
  documentWhtRatePct = 0,
  simpleLineAccounts = false,
  accountLabel,
}: LayoutCanvasProps) {
  const prefersReduced = useReducedMotion();

  if (layout === "inventory-bom") {
    const isAssembly = typeId === "assemblies";
    const count = computeStockCount(typeId, details);
    const yieldQty = count.deltaQty;
    const deltaQty = count.deltaQty;
    const totalImpact = count.value;
    const allStockItems = loadAdminRecords().filter(
      (r) => r.module === "inventory" && isTrackedStockItem(r),
    );
    // Inactive items can't be counted or built, except the one this record already uses.
    const stockItems = allStockItems.filter((r) => r.isActive || r.id === details.itemId);

    function pickStockItem(itemId: string) {
      onUpdateDetail("itemId", itemId);
      const item = stockItems.find((i) => i.id === itemId);
      if (!item) return;
      // IAS 2: the item's current cost under its formula (FIFO or weighted average).
      const position = runInventoryCosting(allStockItems, loadTransactions()).positions.get(item.id);
      const cost = roundNaira(position?.unitCost ?? stockItemUnitCost(item));
      if (cost > 0) onUpdateDetail("unitCost", String(cost));
      if (!isAssembly) {
        const onHand = computeStockOnHand(allStockItems, loadTransactions()).get(item.id) ?? 0;
        onUpdateDetail("systemQty", String(onHand));
        onUpdateDetail("actualQty", String(onHand));
      }
    }

    return (
      <div className="space-y-4">
        {stockItems.length > 0 && (
          <div>
            <label htmlFor="inv-item" className="block text-xs font-semibold text-ink">
              {isAssembly ? "Finished Item Built" : "Stock Item Counted"}
            </label>
            <select
              id="inv-item"
              value={details.itemId ?? ""}
              onChange={(e) => pickStockItem(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 text-sm font-medium text-ink"
            >
              <option value="">-- Choose a stock item ({stockItems.length}) --</option>
              {stockItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} — {item.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {isAssembly ? (
            <div>
              <label htmlFor="inv-yield-qty" className="block text-xs font-semibold text-ink">
                Finished Units to Build
              </label>
              <input
                id="inv-yield-qty"
                type="number"
                min="1"
                value={details.yieldQuantity ?? "50"}
                onChange={(e) => onUpdateDetail("yieldQuantity", e.target.value)}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 tabular-nums text-sm font-semibold text-ink"
              />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="inv-sys-qty" className="block text-xs font-semibold text-ink">
                  System Quantity on Hand
                </label>
                <input
                  id="inv-sys-qty"
                  type="number"
                  value={details.systemQty ?? "206"}
                  onChange={(e) => onUpdateDetail("systemQty", e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 tabular-nums text-sm font-semibold text-ink"
                />
              </div>
              <div>
                <label htmlFor="inv-act-qty" className="block text-xs font-semibold text-ink">
                  Actual Physical Count
                </label>
                <input
                  id="inv-act-qty"
                  type="number"
                  value={details.actualQty ?? "200"}
                  onChange={(e) => onUpdateDetail("actualQty", e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 tabular-nums text-sm font-semibold text-ink"
                />
              </div>
            </>
          )}
          <div>
            <label htmlFor="inv-unit-cost" className="block text-xs font-semibold text-ink">
              Weighted Unit Cost (₦)
            </label>
            <input
              id="inv-unit-cost"
              type="number"
              min="0"
              value={details.unitCost ?? "7600"}
              onChange={(e) => onUpdateDetail("unitCost", e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3 tabular-nums text-sm font-semibold text-ink"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-borderSubtle bg-surfaceAlt px-4 py-3">
          <div>
            <p className="text-xs font-semibold text-ink">
              {isAssembly
                ? `Assembly Yield: +${yieldQty} finished units`
                : `Stock Variance: ${deltaQty >= 0 ? `+${deltaQty}` : deltaQty} units`}
            </p>
            <p className="text-xs text-mutedInk">
              IAS 2 cost impact automatically reflected in Inventory &amp; Shrinkage/BOM accounts.
            </p>
          </div>
          <p className="nb-money-cell text-base font-semibold text-ink">
            {formatNaira(totalImpact)}
          </p>
        </div>
      </div>
    );
  }

  if (layout === "settlement") {
    const supportsDirectManualItems = typeId === "receive-money" || typeId === "payments";
    const indexedLines: IndexedLineRow[] = lineItems.map((line, originalIndex) => ({
      line,
      originalIndex,
    }));
    const manualRows = supportsDirectManualItems
      ? indexedLines.filter((item) => item.line.entryKind === "manual-item")
      : [];
    const settlementRows = supportsDirectManualItems
      ? indexedLines.filter((item) => item.line.entryKind !== "manual-item")
      : indexedLines;
    const isReceipt = typeId === "receive-money";
    const hasParty = counterparty.trim() !== "";
    const itemsBlock = !supportsDirectManualItems ? null : supplierMode && manualRows.length === 0 ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-borderInteractive px-4 py-3">
        <p className="text-xs text-mutedInk">Bought something without a bill (diesel, repairs, supplies)? Add it here.</p>
        <button
          type="button"
          onClick={() => onAddLine("manual-item")}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt"
        >
          <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
          <span>Add an item bought (no bill)</span>
        </button>
      </div>
    ) : (

          <LineItemsTable
            typeId={typeId}
            title={
              supplierMode
                ? "Items Bought Now (No Bill)"
                : receiptMode
                ? "Cash Sale Items (Paid Now, No Invoice)"
                : isReceipt
                  ? "Direct Items Received (No Invoice Needed)"
                  : "Direct Items Paid (No Bill / Invoice Needed)"
            }
            addButtonLabel={receiptMode ? "Add Cash Sale Item" : supplierMode ? "Add Item" : "Add Manual Item"}
            rowAriaPrefix={receiptMode ? "Cash Sale Item" : supplierMode ? "Item Bought" : "Manual Item"}
            descriptionPlaceholder={
              isReceipt
                ? "Walk-in sale, service, or item paid on this receipt"
                : "Item, utility, supply, or direct expense paid"
            }
            emptyMessage={
              receiptMode
                ? "No cash sale items. Add one for goods or services paid for on the spot without an invoice."
                : "No direct manual items yet. Click Add Manual Item to pay or receive items without creating an invoice first."
            }
            rows={manualRows}
            totalLineCount={receiptMode ? Math.max(2, lineItems.length) : lineItems.length}
            isFullMode={isFullMode}
            accountOptions={accountOptions}
            vatEnabled={vatEnabled}
            prefersReduced={prefersReduced}
            onAdd={() => onAddLine("manual-item")}
            onUpdateLine={onUpdateLine}
            onRemoveLine={onRemoveLine}
            stockOnHand={stockOnHand}
          />
    );

    return (
      <div className="space-y-5">
        {!supplierMode && itemsBlock}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink">
              {receiptMode
                ? "Invoices Being Paid"
                : supplierMode
                  ? "Bills Being Paid"
                  : supportsDirectManualItems
                  ? isReceipt
                    ? "Apply to Open Customer Invoices (Optional)"
                    : "Apply to Open Supplier Bills (Optional)"
                  : "Tick Invoices, Bills, or Batches Included"}
            </p>
            {supplierMode ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onAddLine("invoice-link")}
                  disabled={!hasParty}
                  title={hasParty ? "An opening balance, or a bill that isn't in NairaBooks" : "Pick the supplier first"}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Pay an older amount owed</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAddAdvance?.()}
                  disabled={!canAddAdvance}
                  title={canAddAdvance ? "Money paid before the supplier's bill, held until their next bill" : "Pick a supplier from Admin first"}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                  <span>Pay an advance</span>
                </button>
              </div>
            ) : receiptMode ? (
              <button
                type="button"
                onClick={() => onAddCustomerCredit?.()}
                disabled={!hasParty}
                title={hasParty ? "Money paid ahead of an invoice, held on the customer's account" : "Pick the customer first"}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Add Customer Credit (On Account)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  onAddLine(supportsDirectManualItems ? "invoice-link" : undefined)
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surfaceAlt"
              >
                <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>
                  {supportsDirectManualItems
                    ? isReceipt
                      ? "Enter Invoice Manually"
                      : "Enter Bill Manually"
                    : "Add Item"}
                </span>
              </button>
            )}
          </div>

          {supportsDirectManualItems && (() => {
            const unlinked = openDocuments.filter((d) => !lineItems.some((l) => l.linkedTxId === d.txId));
            const docWord = isReceipt ? "invoice" : "bill";
            if (!hasParty) {
              return (
                <p className="text-xs text-mutedInk">
                  Choose the {isReceipt ? "customer" : "supplier"} above to see their unpaid {docWord}s.
                </p>
              );
            }
            if (unlinked.length === 0) {
              return openDocuments.length === 0 ? (
                <p className="text-xs text-mutedInk">
                  {counterparty.trim()} has no unpaid {docWord}s.
                </p>
              ) : null;
            }
            return (
              <ul aria-label={`Unpaid ${docWord}s for ${counterparty.trim()}`} className="space-y-2">
                {unlinked.map((doc) => (
                  <li key={doc.txId}>
                    <button
                      type="button"
                      onClick={() => onLinkDocument?.(doc)}
                      aria-label={`Pay ${docWord} ${doc.reference}, ${formatNaira(doc.outstandingNgn)} owed`}
                      className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border border-borderInteractive bg-surface px-4 py-2.5 text-left transition-colors duration-nb-fast hover:bg-surfaceAlt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Plus className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-ink">{doc.reference}</span>
                          <span className="block text-xs text-mutedInk">
                            Issued {doc.date} · due {doc.dueDate}
                            {doc.outstandingNgn < doc.totalNgn ? ` · part-paid of ${formatNaira(doc.totalNgn)}` : ""}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block tabular-nums text-sm font-semibold text-ink">
                          {formatNaira(doc.outstandingNgn)}
                        </span>
                        <span className="block text-xs text-mutedInk">owed</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            );
          })()}

          {settlementRows.length === 0 ? (
            supplierMode ? null : (
            <div className="rounded-2xl border border-dashed border-borderInteractive bg-surfaceAlt px-4 py-3 text-xs font-medium text-mutedInk">
              {receiptMode
                ? "No invoices picked. Pick one above, or use Amount Received to pay the oldest first."
                : isReceipt
                  ? "No open customer invoices linked. Leave blank for direct non-invoiced receipts."
                  : "No open vendor bills linked. Leave blank for direct non-invoiced payments."}
            </div>
            )
          ) : (
            <div className="divide-y divide-borderSubtle overflow-hidden rounded-2xl border border-borderSubtle bg-surface">
              {settlementRows.map(({ line, originalIndex }, displayIndex) => {
                const isChecked = line.selected !== false;
                const rowNum = displayIndex + 1;
                const locked = (receiptMode || supplierMode) && !!line.linkedTxId;
                const onAccount = receiptMode && !line.linkedTxId;
                const isAdvance = supplierMode && line.entryKind === "supplier-advance";
                const isOlder = supplierMode && !line.linkedTxId && !isAdvance;
                const over = line.linkedTxId ? overpayments.find((o) => o.linkedTxId === line.linkedTxId) : undefined;
                const creditNum =
                  settlementRows.slice(0, displayIndex + 1).filter((r) => !r.line.linkedTxId).length;
                const rowName = supplierMode
                  ? isAdvance
                    ? "Advance to supplier"
                    : isOlder
                      ? `Older amount ${rowNum}`
                      : `Bill ${line.description || rowNum}`
                  : receiptMode
                  ? onAccount
                    ? `Customer credit ${creditNum}`
                    : `Invoice ${line.description || rowNum}`
                  : `Settlement ${rowNum}`;
                return (
                  <div
                    key={line.id}
                    className={`flex flex-col gap-3 px-4 py-3 transition ${
                      isChecked ? "bg-positiveSoft/35" : "bg-surface opacity-70"
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-1 items-center gap-3">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        aria-label={`Include ${line.description || `item ${rowNum}`}`}
                        onClick={() => onUpdateLine(originalIndex, { selected: !isChecked })}
                        className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition sm:h-7 sm:w-7 ${
                          isChecked
                            ? "border-transparent bg-surfaceSubtle text-ink"
                            : "border-borderInteractive bg-surface text-transparent"
                        }`}
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <label htmlFor={`settle-desc-${line.id}`} className="sr-only">
                          {receiptMode || supplierMode ? `${rowName} Description` : `Settlement ${rowNum} Reference or Description`}
                        </label>
                        <input
                          id={`settle-desc-${line.id}`}
                          type="text"
                          value={line.description}
                          readOnly={locked || isAdvance}
                          title={locked ? "The invoice this pays. Remove the row to pay a different one." : undefined}
                          onChange={(e) =>
                            onUpdateLine(originalIndex, { description: e.target.value })
                          }
                          placeholder={
                            isOlder
                              ? "What is it for? (e.g. opening balance, or their bill 0045)"
                              : onAccount
                              ? "What is it for? (e.g. advance for January order)"
                              : isReceipt
                                ? "Customer invoice # or reference"
                                : "Vendor bill # or reference"
                          }
                          className={`min-h-[44px] w-full rounded-[10px] border border-borderSubtle px-3 text-xs font-semibold text-ink sm:min-h-[38px] ${
                            locked ? "bg-surfaceAlt" : "bg-surface"
                          }`}
                        />
                        {isAdvance && (
                          <p className="mt-1 text-xs text-mutedInk">
                            Held as an advance (an asset) and used against their next bills. No WHT is taken until then.
                          </p>
                        )}
                        {onAccount && (
                          <p className="mt-1 text-xs text-mutedInk">
                            Kept on the customer&apos;s account and set against their invoices, oldest first.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label htmlFor={`settle-amt-${line.id}`} className="sr-only">
                        {receiptMode || supplierMode ? `${rowName} Amount (NGN)` : `Settlement ${rowNum} Amount (NGN)`}
                      </label>
                      <MoneyInput
                        id={`settle-amt-${line.id}`}
                        value={line.unitPriceNgn}
                        onValueChange={(amount) =>
                          onUpdateLine(originalIndex, {
                            unitPriceNgn: Math.max(0, roundNaira(amount)),
                          })
                        }
                        className="min-h-[44px] w-36 rounded-[10px] border border-borderInteractive bg-surface px-3 text-right tabular-nums text-xs font-semibold text-ink sm:min-h-[38px]"
                      />
                      {(receiptMode || supplierMode || lineItems.length > 1) && (
                        <button
                          type="button"
                          onClick={() => onRemoveLine(originalIndex)}
                          aria-label={receiptMode || supplierMode ? `Remove ${rowName}` : `Remove settlement line ${rowNum}`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mutedInk hover:bg-destructiveSoft hover:text-destructiveSoftInk sm:h-9 sm:w-9"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    </div>
                    {over && (
                      <div
                        role="status"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warningSoft px-3 py-2 text-xs font-semibold text-ink"
                      >
                        <span>
                          {formatNaira(over.extra)} more than the {formatNaira(over.owed)} owed on {over.reference}.
                        </span>
                        <button
                          type="button"
                          onClick={() => (supplierMode ? onKeepExtraAsAdvance?.(over) : onKeepExtraAsCredit?.(over))}
                          className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-3 text-xs font-medium text-ink hover:bg-surfaceAlt sm:min-h-[36px]"
                        >
                          {supplierMode ? "Record the extra as an advance" : "Keep the extra as customer credit"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {supplierMode && oldBalanceExtraNgn > 0 && (
            <div
              role="status"
              data-testid="old-balance-extra"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warningSoft px-3 py-2 text-xs font-semibold text-ink"
            >
              <span>
                {formatNaira(oldBalanceExtraNgn)} more than the {formatNaira(Math.max(0, owedOutsideBillsNgn ?? 0))} owed outside{" "}
                {counterparty.trim() || "the supplier"}&apos;s open bills.
              </span>
              <button
                type="button"
                onClick={() => onMoveOldExtraToAdvance?.()}
                className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-3 text-xs font-medium text-ink hover:bg-surfaceAlt sm:min-h-[36px]"
              >
                Record the extra as an advance
              </button>
            </div>
          )}
        </div>
        {supplierMode && itemsBlock}
      </div>
    );
  }

  if (layout === "reconcile-clear" || layout === "workflow-note") {
    const firstAmt = lineItems[0]?.unitPriceNgn ?? 0;
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="wf-summary-desc" className="block text-xs font-semibold text-ink">
              {layout === "reconcile-clear" ? "Reconciliation / Cheque Summary" : "Task / Notice Summary"}
            </label>
            <input
              id="wf-summary-desc"
              type="text"
              value={lineItems[0]?.description ?? ""}
              onChange={(e) => onUpdateLine(0, { description: e.target.value })}
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm font-medium text-ink"
            />
          </div>
          <div>
            <label htmlFor="wf-amount" className="block text-xs font-semibold text-ink">
              Amount / Value Involved (₦)
            </label>
            <input
              id="wf-amount"
              type="number"
              min="0"
              value={firstAmt}
              onChange={(e) =>
                onUpdateLine(0, { unitPriceNgn: Math.max(0, Number(e.target.value) || 0) })
              }
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 tabular-nums text-sm font-semibold text-ink"
            />
          </div>
        </div>
        <div>
          <label htmlFor="wf-body-memo" className="block text-xs font-semibold text-ink">
            Detailed Notes / Letter Content
          </label>
          <textarea
            id="wf-body-memo"
            rows={4}
            value={memo}
            onChange={(e) => onMemoChange(e.target.value)}
            placeholder="Write clear plain-English notes, audit justification, or letter message..."
            className="mt-1.5 w-full rounded-xl border border-borderInteractive bg-surface p-3.5 text-sm text-ink"
          />
        </div>
      </div>
    );
  }

  // Default: "line-items" (Invoices, Quotes, POs, Bills, Credit Memos, Checks, Register, Time/Expense)
  return (
    <LineItemsTable
      typeId={typeId}
      title="Line Items & Amounts"
      addButtonLabel="Add Line Item"
      rowAriaPrefix="Line"
      descriptionPlaceholder={linePlaceholder ?? "Item or service description"}
      rows={lineItems.map((line, originalIndex) => ({ line, originalIndex }))}
      totalLineCount={lineItems.length}
      isFullMode={isFullMode}
      accountOptions={accountOptions}
      vatEnabled={vatEnabled}
      prefersReduced={prefersReduced}
      onAdd={() => onAddLine()}
      onUpdateLine={onUpdateLine}
      onRemoveLine={onRemoveLine}
      lineKinds={lineKinds}
      onSetLineKind={onSetLineKind}
      documentStyle={documentStyle}
      noStockPicker={noStockPicker}
      creditNoteLines={creditNoteLines}
      lineWhtRates={lineWhtRates}
      documentWhtRatePct={documentWhtRatePct}
      showAccounts={isFullMode || simpleLineAccounts}
      accountLabel={accountLabel}
      stockOnHand={stockOnHand}
    />
  );
}
