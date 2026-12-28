"use client";

/**
 * "Record bill" on a purchase order opens a new bill with ?fromPo=<order id> (blueprint flag
 * `prefillFromPurchaseOrder`): the supplier, what is still to come on each line (linked back to
 * the order line), VAT, the order's payment terms and a link to the order come across.
 */
import { useEffect, useState } from "react";
import { loadTransactions, TRANSACTIONS_STORE_EVENT } from "@/components/transactions/transactions-store";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { linesFromOrder, receivedAgainstOrder } from "@/components/transactions/purchase-order-rules";

export interface OrderPrefill {
  readonly counterparty: string;
  readonly vatEnabled: boolean;
  readonly memo: string;
  readonly lineItems: TransactionLineItem[];
  readonly details: Record<string, string>;
}

/** What a bill raised from this order starts with (pure, for tests). */
export function billPrefillFromOrder(order: TransactionRecord, all: readonly TransactionRecord[], stamp: string): OrderPrefill {
  const received = receivedAgainstOrder(order, all);
  return {
    counterparty: order.counterparty,
    vatEnabled: order.vatAmountNgn > 0,
    memo: `Billed from purchase order ${order.reference}`,
    lineItems: linesFromOrder(order, received, (i) => `line-${i + 1}-${stamp}`),
    details: {
      linkedPoId: order.id,
      linkedPoNumber: order.reference,
      ...(order.details?.paymentTerms ? { paymentTerms: order.details.paymentTerms } : {}),
    },
  };
}

export function useOrderPrefill(input: {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly apply: (prefill: OrderPrefill, order: TransactionRecord) => void;
}): string | null {
  const [orderRef, setOrderRef] = useState<string | null>(null);
  useEffect(() => {
    if (!input.enabled || input.mode !== "create") return;
    const orderId = new URLSearchParams(window.location.search).get("fromPo");
    if (!orderId) return;
    // Saved orders arrive from the server shortly after a fresh page load: wait for them.
    const tryApply = (): boolean => {
      const all = loadTransactions();
      const order = all.find((t) => t.id === orderId);
      if (!order || order.typeId !== "purchase-orders") return false;
      input.apply(billPrefillFromOrder(order, all, Date.now().toString(36)), order);
      setOrderRef(order.reference);
      return true;
    };
    if (tryApply()) return;
    const retry = () => {
      if (tryApply()) window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    };
    window.addEventListener(TRANSACTIONS_STORE_EVENT, retry);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.enabled, input.mode]);
  return orderRef;
}
