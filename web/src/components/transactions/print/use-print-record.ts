"use client";

/**
 * Loads one saved transaction for printing, with its customer/supplier/employee record and
 * what is still owed, from the browser's synced stores (after mount, refreshed on change).
 */
import { useEffect, useState } from "react";
import { ADMIN_STORE_EVENT, loadAdminRecords } from "@/components/admin/admin-store";
import { TRANSACTIONS_STORE_EVENT, findTransactionById } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { findCounterpartyRecord } from "@/components/transactions/party-links";
import { openDocumentsForParty } from "@/components/reports/ledger-report-rows";
import { isPostingTransaction } from "@/lib/posting-rules";
import type { PrintParty } from "./parts";
import { PRINTABLE_TYPES } from "./print-documents";

export interface PrintRecord {
  readonly tx: TransactionRecord | undefined;
  readonly party: PrintParty | undefined;
  readonly balanceDueNgn: number | undefined;
  readonly remainingByDocument: Readonly<Record<string, number>> | undefined;
}

const INVOICE_TYPES = new Set(["sales-invoicing", "invoice-time-expenses", "finance-charge"]);

function loadPrintRecord(recordId: string): PrintRecord {
  const tx = findTransactionById(recordId);
  if (!tx) return { tx, party: undefined, balanceDueNgn: undefined, remainingByDocument: undefined };
  const module = PRINTABLE_TYPES[tx.typeId]?.partyModule;
  const records = loadAdminRecords();
  const rec = module
    ? (tx.counterpartyId ? records.find((r) => r.id === tx.counterpartyId) : undefined) ??
      findCounterpartyRecord(records, module, tx.counterparty.split("—")[0]!.trim())
    : undefined;

  let balanceDueNgn: number | undefined;
  if (INVOICE_TYPES.has(tx.typeId) && isPostingTransaction(tx)) {
    const open = openDocumentsForParty(tx.counterparty, "receivable").find((d) => d.txId === tx.id);
    balanceDueNgn = open ? open.outstandingNgn : 0;
  }

  let remainingByDocument: Record<string, number> | undefined;
  if ((tx.typeId === "receive-money" || tx.typeId === "payments") && isPostingTransaction(tx)) {
    const side = tx.typeId === "receive-money" ? "receivable" : "payable";
    const open = new Map(openDocumentsForParty(tx.counterparty, side).map((d) => [d.txId, d.outstandingNgn]));
    remainingByDocument = {};
    for (const line of tx.lineItems) {
      if (line.linkedTxId) remainingByDocument[line.linkedTxId] = open.get(line.linkedTxId) ?? 0;
    }
  }

  return {
    tx,
    party: rec ? { name: rec.name, details: rec.details } : undefined,
    balanceDueNgn,
    remainingByDocument,
  };
}

/** `null` until loaded after mount. */
export function usePrintRecord(recordId: string): PrintRecord | null {
  const [loaded, setLoaded] = useState<PrintRecord | null>(null);
  useEffect(() => {
    const refresh = () => setLoaded(loadPrintRecord(recordId));
    refresh();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, refresh);
    window.addEventListener(ADMIN_STORE_EVENT, refresh);
    return () => {
      window.removeEventListener(TRANSACTIONS_STORE_EVENT, refresh);
      window.removeEventListener(ADMIN_STORE_EVENT, refresh);
    };
  }, [recordId]);
  return loaded;
}
