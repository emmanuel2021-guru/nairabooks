"use client";

/**
 * The stock count page (blueprint flag `stockCount`), kept out of the shared editor: the items
 * offered, each line's book quantity and value kept up to date with the count date and saved
 * records, and approval. Rules: stock-count-rules.ts. Saved records are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { hydrateAdminFromServer } from "@/components/admin/admin-store";
import { sendRecordPushes } from "@/components/records/records-sync";
import {
  preparePayrollSave,
  useSessionMember,
  type PayrollSaveAction,
  type PreparedPayrollSave,
} from "@/components/transactions/payroll-approval";
import type { PayrollActions } from "@/components/transactions/payroll-batch-rules";
import {
  addItems,
  blankSheetHref,
  countableItems,
  itemsAt,
  removeUncounted,
  stockCountActions,
  stockCountSaveIssues,
  stockPlaces,
  withLineFigures,
  type CountItem,
  type CountLine,
} from "@/components/transactions/stock-count-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, hydrateTransactionsFromServer, loadTransactions } from "@/components/transactions/transactions-store";
import { evaluateStockCount, stockCountTotals, type StockCountTotals } from "@/lib/stock-count-costing";

type Details = Readonly<Record<string, string>>;

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly place: string;
  readonly memo: string;
  readonly details: Details;
  readonly lineItems: readonly CountLine[];
  readonly adminRecords: readonly AdminRecord[];
  readonly setMemo: (memo: string) => void;
  readonly setDetails: (update: (details: Details) => Details) => void;
  readonly setLines: (update: (lines: readonly CountLine[]) => readonly CountLine[]) => void;
}

export interface StockCountPanelProps {
  readonly locked: boolean;
  readonly lines: readonly CountLine[];
  /** Every item that keeps stock; only active ones can be added. */
  readonly items: readonly CountItem[];
  readonly places: readonly string[];
  readonly blankSheetHref: string;
  readonly onAdd: (items: readonly CountItem[]) => void;
  readonly onAddPlace: (place: string) => void;
  readonly onRemoveUncounted: () => void;
  readonly onLine: (index: number, update: (line: CountLine) => CountLine) => void;
  readonly onRemoveLine: (index: number) => void;
  readonly details: Details;
  readonly onDetail: (key: string, value: string) => void;
  readonly memo: string;
  readonly onMemoChange: (memo: string) => void;
  readonly approval: {
    readonly awaiting: boolean;
    readonly submittedBy: string;
    readonly submittedAt: string;
    readonly approvedBy: string;
    readonly approvedAt: string;
  };
}

export interface StockCountEditor {
  readonly actions: PayrollActions;
  readonly saveIssues: (status: string) => string[];
  readonly prepareSave: (record: TransactionRecord, action?: PayrollSaveAction) => Promise<PreparedPayrollSave>;
  readonly totals: StockCountTotals;
  /** Why the accounting preview is empty. */
  readonly previewNote: string;
  readonly panelProps: StockCountPanelProps;
}

export function useStockCountEditor(input: Input): StockCountEditor {
  const { enabled, mode, recordId, date, details, lineItems, adminRecords, setLines } = input;
  const actions = stockCountActions(mode, input);
  const { locked } = actions;
  const me = useSessionMember(enabled);

  const items = useMemo<readonly CountItem[]>(
    () => (enabled ? countableItems(adminRecords) : []),
    [enabled, adminRecords],
  );

  const [storeTick, setStoreTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);

  // Book quantities and values follow the count date and whatever else was saved. Once posted or
  // waiting for approval, the sheet keeps the figures it was saved with.
  useEffect(() => {
    if (!enabled || locked || lineItems.length === 0) return;
    const worked = evaluateStockCount(lineItems, { recordId, date, items, history: loadTransactions() }).map(withLineFigures);
    if (JSON.stringify(worked) !== JSON.stringify(lineItems)) setLines(() => worked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locked, lineItems, recordId, date, items, storeTick]);

  const totals = useMemo(() => stockCountTotals(enabled ? lineItems : []), [enabled, lineItems]);

  return {
    actions,
    totals,
    previewNote:
      totals.counted === 0
        ? "Nothing to post yet: add an item and type how many you counted."
        : "The count matches the books, so there is nothing to post. Posting keeps it as proof that the stock was checked.",
    saveIssues: (status) => stockCountSaveIssues({ status, date, today: input.today, lines: lineItems, items }),
    prepareSave: async (record, action) => {
      // The server works the sheet out from the saved records, so they go up first.
      await sendRecordPushes();
      const result = await preparePayrollSave({
        record,
        action,
        me,
        locked,
        noun: "stock count",
        endpoint: "/api/stock-counts/approve",
      });
      if (result.errorCode === "STOCK_CHANGED") {
        // Someone else saved a sale or purchase: fetch it, and the sheet works itself out again.
        await Promise.all([hydrateTransactionsFromServer(), hydrateAdminFromServer()]);
      }
      if (result.record?.status === "Posted" && totals.writtenOffNgn === 0 && totals.addedNgn === 0) {
        return {
          ...result,
          banner: `Saved ${record.reference}. ${totals.short + totals.over === 0 ? "The count matched the books" : "The differences have no value"}, so nothing was posted.`,
        };
      }
      return result;
    },
    panelProps: {
      locked,
      lines: lineItems,
      items,
      places: stockPlaces(items),
      blankSheetHref: enabled ? blankSheetHref(lineItems, date, input.place) : "",
      onAdd: (picked) => setLines((lines) => addItems(lines, picked)),
      onAddPlace: (place) => setLines((lines) => addItems(lines, itemsAt(items, place))),
      onRemoveUncounted: () => setLines(removeUncounted),
      onLine: (index, update) => setLines((lines) => lines.map((l, i) => (i === index ? update(l) : l))),
      onRemoveLine: (index) => setLines((lines) => lines.filter((_, i) => i !== index)),
      details,
      onDetail: (key, value) =>
        input.setDetails((d) => {
          const { [key]: _old, ...rest } = d;
          return value === "" ? rest : { ...rest, [key]: value };
        }),
      memo: input.memo,
      onMemoChange: input.setMemo,
      approval: {
        awaiting: actions.awaitingApproval,
        submittedBy: details.submittedBy ?? "",
        submittedAt: details.submittedAt ?? "",
        approvedBy: details.approvedBy ?? "",
        approvedAt: details.approvedAt ?? "",
      },
    },
  };
}
