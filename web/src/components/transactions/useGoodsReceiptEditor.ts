"use client";

/**
 * Everything the transaction editor needs for a goods receipt (blueprint flag `goodsReceipt`),
 * kept out of the shared editor: how it is settled and from which bank, the purchase order it
 * receives against, landed costs, whether its bill has been recorded, the save and void checks,
 * the "what you owe" line, and the delivery note attachments. Rules: goods-receipt-rules.ts.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { loadTransactions, TRANSACTIONS_STORE_EVENT } from "@/components/transactions/transactions-store";
import type { TransactionLineItem, TransactionRecord, TransactionStatus } from "@/components/transactions/transactions-data";
import { todayIso } from "@/components/transactions/calendar-rules";
import { depositAccountOptions } from "@/components/transactions/receipt-rules";
import { openOrders } from "@/components/transactions/purchase-order-rules";
import { billPrefillFromOrder, type OrderPrefill } from "@/components/transactions/useOrderPrefill";
import {
  RECEIPT_SETTLEMENT_LABELS,
  billForReceipt,
  duplicateSupplierInvoice,
  issuesMessage,
  overReceivedLines,
  parseLandedCosts,
  poLineReceipts,
  receiptOwedLine,
  receiptSaveIssues,
  receiptSettlementOf,
  receivedByPoLine,
  serializeLandedCosts,
  type LandedCost,
  type ReceiptSettlement,
} from "@/components/transactions/goods-receipt-rules";
import type { GoodsReceiptPanelProps } from "@/components/transactions/GoodsReceiptPanel";
import { useRecordAttachments } from "@/components/transactions/useRecordAttachments";
import type { PostingChartAccount } from "@/lib/posting-rules";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly locked: boolean;
  readonly recordId: string;
  readonly status: TransactionStatus;
  readonly counterparty: string;
  readonly date: string;
  readonly dueDate: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly pickedParty: AdminRecord | undefined;
  readonly chart: readonly PostingChartAccount[];
  readonly totals: { readonly subtotal: number; readonly grandTotal: number; readonly whtAmount: number };
  /** Bumped after a save, so links and attachments are read again. */
  readonly refreshKey?: unknown;
  readonly updateDetail: (key: string, value: string) => void;
  readonly setPaymentMethod: (label: string) => void;
  readonly applyOrder: (prefill: OrderPrefill) => void;
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => TransactionLineItem[]) => void;
}

export interface GoodsReceiptEditor {
  readonly settlement: ReceiptSettlement;
  /** VAT and WHT apply (not on a receipt waiting for its bill). */
  readonly carriesTax: boolean;
  readonly panelProps: GoodsReceiptPanelProps;
  /** Every problem stopping a save, as one message, or null. */
  readonly saveIssue: (status: TransactionStatus) => string | null;
  readonly voidBlocker: () => string | null;
  readonly owedLine: { readonly label: string; readonly amountNgn: number } | null;
  readonly supplierMissing: boolean;
}

export function useGoodsReceiptEditor(input: Input): GoodsReceiptEditor {
  const { enabled, mode, details } = input;
  // Saved documents, re-read when the store changes (after this page's own saves too).
  const [transactions, setTransactions] = useState<readonly TransactionRecord[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setTransactions(loadTransactions());
    refresh();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
  }, [enabled, input.refreshKey]);

  // A new receipt starts as "the supplier will send a bill" (older receipts keep their posting).
  useEffect(() => {
    if (!enabled || mode !== "create" || details.receiptSettlement) return;
    input.updateDetail("receiptSettlement", "bill-later");
    input.setPaymentMethod(RECEIPT_SETTLEMENT_LABELS["bill-later"]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);

  const settlement = receiptSettlementOf({ typeId: "purchases-receive-inventory", details });
  const supplier = input.counterparty.trim();
  const saved = mode === "edit";

  const bankOptions = useMemo(
    () => (enabled ? depositAccountOptions(input.chart)
            .filter((o, i, all) => all.findIndex((x) => x.code === o.code) === i) // one row per account code
            .map((o) => ({ code: o.code, label: o.label })) : []),
    [enabled, input.chart],
  );

  // Purchase order: the one linked, or the supplier's open ones to pick from.
  const linkedPoRecord = details.linkedPoId ? transactions.find((t) => t.id === details.linkedPoId) : undefined;
  const linkedPo = details.linkedPoId || details.linkedPoNumber
    ? { ...(linkedPoRecord ? { id: linkedPoRecord.id } : {}), reference: linkedPoRecord?.reference ?? details.linkedPoNumber ?? "" }
    : null;
  const others = useMemo(() => transactions.filter((t) => t.id !== input.recordId), [transactions, input.recordId]);
  const poProgress = useMemo(() => (linkedPoRecord ? poLineReceipts(linkedPoRecord, others) : []), [linkedPoRecord, others]);
  const overReceived = useMemo(
    () => (linkedPoRecord ? overReceivedLines({ id: input.recordId, lineItems: input.lineItems }, linkedPoRecord, transactions) : []),
    [linkedPoRecord, input.recordId, input.lineItems, transactions],
  );
  const supplierOrders = useMemo(
    () =>
      enabled && supplier && !linkedPo
        ? openOrders(transactions, (o) => receivedByPoLine(o, transactions), todayIso(), supplier)
        : [],
    [enabled, supplier, linkedPo, transactions],
  );
  const pickOrder = (orderId: string) => {
    const order = transactions.find((t) => t.id === orderId);
    if (!order) return;
    input.applyOrder(billPrefillFromOrder(order, transactions, Date.now().toString(36)));
  };
  const unlinkOrder = () => {
    input.updateDetail("linkedPoId", "");
    input.updateDetail("linkedPoNumber", "");
    input.setLines((lines) => lines.map(({ sourceLineId: _s, ...l }) => l));
  };

  // Landed costs.
  const landedCosts = useMemo(() => parseLandedCosts(details), [details]);
  // Rows being typed (amount still 0) are kept on screen until they are filled in or removed.
  const [draftCosts, setDraftCosts] = useState<LandedCost[] | null>(null);
  const shownCosts = draftCosts ?? landedCosts;
  const changeLandedCosts = (costs: LandedCost[]) => {
    setDraftCosts(costs);
    input.updateDetail("landedCosts", serializeLandedCosts(costs.filter((c) => c.amountNgn > 0)));
  };

  // The supplier's bill for this receipt.
  const bill = saved ? billForReceipt(input.recordId, transactions) : undefined;
  const billing: GoodsReceiptPanelProps["billing"] =
    !saved || input.status === "Draft" || input.status === "Voided" || settlement !== "bill-later"
      ? { state: "none" }
      : bill
        ? { state: "billed", billRef: bill.reference, billId: bill.id }
        : { state: "waiting" };

  const duplicate = duplicateSupplierInvoice(
    { id: input.recordId, supplier, invoiceNo: details.vendorInvoiceNo },
    transactions,
  );

  // Attachments (saved receipts only): useRecordAttachments.ts.
  const files = useRecordAttachments({ enabled, saved, recordId: input.recordId, refreshKey: input.refreshKey });

  const panelProps: GoodsReceiptPanelProps = {
    locked: input.locked,
    saved,
    recordId: input.recordId,
    supplierPicked: Boolean(supplier),
    settlement,
    onSettlementChange: (s) => {
      input.updateDetail("receiptSettlement", s);
      input.setPaymentMethod(RECEIPT_SETTLEMENT_LABELS[s]);
      if (s === "paid-now" && !details.depositAccountCode && bankOptions.length === 1) {
        input.updateDetail("depositAccountCode", bankOptions[0]!.code);
      }
    },
    bankOptions,
    bankCode: details.depositAccountCode ?? "",
    onBankChange: (code) => input.updateDetail("depositAccountCode", code),
    openOrders: supplierOrders,
    linkedPo,
    poProgress,
    overReceived,
    onPickOrder: pickOrder,
    onUnlinkOrder: unlinkOrder,
    landedCosts: shownCosts,
    onLandedCostsChange: changeLandedCosts,
    billing,
    ...(duplicate ? { duplicateOf: duplicate.reference } : {}),
    attachments: files.attachments,
    attachmentBusy: files.busy,
    attachmentError: files.error,
    onAttach: (file) => void files.attach(file),
  };

  const saveIssue = (status: TransactionStatus): string | null =>
    issuesMessage(
      receiptSaveIssues({
        status,
        supplier: input.counterparty,
        supplierIsRegistered: input.pickedParty?.module === "vendors",
        date: input.date,
        ...(settlement === "invoice-with-goods" && input.dueDate ? { dueDate: input.dueDate } : {}),
        settlement,
        ...(details.depositAccountCode ? { bankAccountCode: details.depositAccountCode } : {}),
        lines: input.lineItems,
        ...(duplicate ? { duplicateOf: duplicate.reference } : {}),
      }),
    );

  return {
    settlement,
    carriesTax: settlement !== "bill-later",
    panelProps,
    saveIssue,
    voidBlocker: () => {
      const b = billForReceipt(input.recordId, loadTransactions());
      return b ? `This receipt is on bill ${b.reference}. Void that bill first, then void the receipt.` : null;
    },
    owedLine: enabled ? receiptOwedLine(settlement, input.totals) : null,
    supplierMissing: !supplier,
  };
}
