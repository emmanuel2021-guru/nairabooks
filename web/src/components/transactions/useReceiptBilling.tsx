"use client";

/**
 * Bills (blueprint flag `billFromReceipts`): the supplier's goods receipts still waiting for
 * their bill, to copy in with one click (or straight from a receipt's "Record the supplier's
 * bill", ?fromReceipt=<id>), and the duplicate supplier invoice check. Rules: goods-receipt-rules.ts.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { PackageCheck, Plus } from "lucide-react";
import { loadTransactions, TRANSACTIONS_STORE_EVENT } from "@/components/transactions/transactions-store";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { formatNaira } from "@/components/admin/party-rules";
import {
  billLinesFromReceipt,
  duplicateSupplierInvoice,
  receiptValueNgn,
  unbilledReceipts,
} from "@/components/transactions/goods-receipt-rules";
import type { PostingChartAccount } from "@/lib/posting-rules";

const GRNI_FALLBACK = "2125 Goods Received Not Invoiced";
const BUTTON =
  "inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-full border border-borderInteractive bg-surface px-3.5 py-2 text-sm font-medium text-ink transition hover:bg-surfaceAlt disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]";

/** The chart's "goods received, not yet billed" account as a line account label. */
export function grniAccountLabel(chart: readonly PostingChartAccount[]): string {
  const a = chart.find((c) => c.category === "LIABILITY" && /not (yet )?(invoiced|billed)|grni/i.test(c.name));
  return a ? `${a.code} ${a.name}` : GRNI_FALLBACK;
}

/** Lines still blank (the starting line), which a copied receipt replaces. */
function isBlank(l: TransactionLineItem): boolean {
  return !l.description.trim() && !(l.unitPriceNgn > 0) && !l.linkedTxId;
}

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly locked: boolean;
  readonly recordId: string;
  readonly counterparty: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  readonly refreshKey?: unknown;
  readonly setCounterparty: (name: string) => void;
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => TransactionLineItem[]) => void;
  readonly setStatusBanner: (message: string | null) => void;
}

export interface ReceiptBilling {
  readonly panel: React.ReactNode;
  readonly saveIssue: () => string | null;
}

export function useReceiptBilling(input: Input): ReceiptBilling {
  const { enabled } = input;
  const [transactions, setTransactions] = useState<readonly TransactionRecord[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setTransactions(loadTransactions());
    refresh();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, [enabled, input.refreshKey]);

  const account = grniAccountLabel(input.chart);
  const onBill = new Set(input.lineItems.flatMap((l) => (l.linkedTxId ? [l.linkedTxId] : [])));
  const waiting = useMemo(
    () => (enabled && input.counterparty.trim() ? unbilledReceipts(input.counterparty, transactions, input.recordId) : []),
    [enabled, input.counterparty, transactions, input.recordId],
  );

  const addReceipt = (receipt: TransactionRecord) => {
    const stamp = Date.now().toString(36);
    const copied = billLinesFromReceipt(receipt, account, (i) => `grn-${i + 1}-${stamp}`);
    input.setLines((lines) => [...lines.filter((l) => !isBlank(l)), ...copied]);
    input.setStatusBanner(`Added ${receipt.reference}: its goods are billed at the value received. Add a separate line for any price difference.`);
  };

  // "Record the supplier's bill" on a receipt opens this page with ?fromReceipt=<id>.
  const applied = useRef(false);
  useEffect(() => {
    if (!enabled || input.mode !== "create" || applied.current) return;
    const id = new URLSearchParams(window.location.search).get("fromReceipt");
    if (!id) return;
    const receipt = transactions.find((t) => t.id === id);
    if (!receipt) return; // waits for the store to load
    applied.current = true;
    input.setCounterparty(receipt.counterparty);
    addReceipt(receipt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, input.mode, transactions]);

  const headingId = useId();
  const offered = waiting.filter((r) => !onBill.has(r.id));
  const panel =
    enabled && !input.locked && offered.length > 0 ? (
      <section
        aria-labelledby={headingId}
        data-testid="receipts-to-bill"
        className="space-y-3 rounded-2xl border border-borderSubtle bg-surfaceAlt p-4"
      >
        <div>
          <h2 id={headingId} className="text-sm font-semibold text-ink">
            Goods received, waiting for this bill
          </h2>
          <p className="text-xs text-mutedInk">
            Add the deliveries this bill is for. Stock is already in from the receipt, so the bill only records what you owe.
          </p>
        </div>
        <ul className="space-y-2">
          {offered.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2 text-ink">
                <PackageCheck className="h-4 w-4 text-mutedInk" aria-hidden="true" />
                <span className="font-semibold">{r.reference}</span>
                <span className="text-mutedInk">
                  {r.date} · {formatNaira(receiptValueNgn(r))}
                </span>
              </span>
              <button type="button" className={BUTTON} onClick={() => addReceipt(r)} aria-label={`Add ${r.reference} to this bill`}>
                <Plus className="h-3.5 w-3.5 text-mutedInk" aria-hidden="true" />
                <span>Add to bill</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  return {
    panel,
    saveIssue: () => {
      if (!enabled) return null;
      const dup = duplicateSupplierInvoice(
        { id: input.recordId, supplier: input.counterparty, invoiceNo: input.details.vendorInvoiceNo },
        loadTransactions(),
      );
      return dup ? `Supplier invoice ${input.details.vendorInvoiceNo} is already on ${dup.reference}. Check it isn't the same invoice entered twice.` : null;
    },
  };
}
