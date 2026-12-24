"use client";

/**
 * Everything the transaction editor needs to void a cheque (blueprint flag `chequeVoid`), kept
 * out of the shared editor: the cheques that can be voided (stale ones first), the cheque
 * picked, the void date and reason, the entry that takes the cheque out, and what happens once
 * it posts (the cheque marked Voided, void and reissue). Rules: cheque-void-rules.ts. Saved
 * records and financial years are read after mount only (browser storage and the server).
 */
import { useEffect, useMemo, useState } from "react";
import { draftJournalPreview } from "@/components/reports/ledger-report-rows";
import { TRANSACTIONS_STORE_EVENT, loadTransactions, upsertTransaction } from "@/components/transactions/transactions-store";
import {
  chequeVoidBlocker,
  chequeVoidDetails,
  chequeVoidLine,
  chequeVoidSaveIssue,
  isLinkedVoid,
  parseJournal,
  reissueHref,
  reverseJournal,
  searchCheques,
  staleCheques,
  toVoidable,
  voidableCheques,
  voidDateAdvice,
  voidedCheque,
  VOID_DETAIL_KEYS,
  type JournalLine,
  type PeriodLike,
  type VoidableCheque,
  type VoidDateAdvice,
} from "@/components/transactions/cheque-void-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly details: Readonly<Record<string, string>>;
  /** Bumped after a save, so the cheques are read again. */
  readonly refreshKey?: unknown;
  readonly locked: boolean;
  readonly setDetails: (update: (d: Readonly<Record<string, string>>) => Readonly<Record<string, string>>) => void;
  readonly setCounterparty: (name: string) => void;
  readonly setLines: (lines: TransactionLineItem[]) => void;
  readonly setDate: (iso: string) => void;
}

export const VOID_REASONS = [
  "Spoiled leaf",
  "Wrong payee name",
  "Wrong amount",
  "Lost or stolen",
  "Stale (over 6 months)",
  "Payee refused it",
] as const;

export interface ChequeVoidPanelProps {
  readonly mode: "create" | "edit";
  readonly status: string;
  readonly locked: boolean;
  /** An older void saved without its cheque (it posted Bank against Trade Payables). */
  readonly legacy: boolean;
  readonly loading: boolean;
  readonly query: string;
  readonly onQueryChange: (q: string) => void;
  readonly cheques: readonly VoidableCheque[];
  readonly matches: readonly VoidableCheque[];
  readonly stale: readonly VoidableCheque[];
  readonly picked: VoidableCheque | null;
  readonly chequeMissing: boolean;
  readonly blocker: string | null;
  readonly onPick: (id: string) => void;
  readonly onClear: () => void;
  readonly advice: VoidDateAdvice | null;
  readonly date: string;
  readonly today: string;
  readonly onUseDate: (iso: string) => void;
  readonly periodsUnknown: boolean;
  readonly reason: string;
  readonly onReasonChange: (v: string) => void;
  readonly reasons: readonly string[];
  readonly reversal: readonly JournalLine[];
  readonly reversalVoucherNumber: string;
  readonly originalVoucherNumber: string;
  readonly chequeHref: string | null;
  readonly reissueHref: string | null;
  readonly printHref: string | null;
}

export interface ChequeVoidEditor {
  /** The void is of a cheque picked here (not an older free-standing void). */
  readonly linked: boolean;
  readonly payee: string;
  readonly panelProps: ChequeVoidPanelProps;
  readonly saveIssue: (status: string) => string | null;
  readonly savedDetails: (details: Readonly<Record<string, string>>) => Record<string, string>;
  /** Once the void has posted: the cheque is saved as Voided, linked back to the void. */
  readonly afterPost: (saved: TransactionRecord) => void;
}

/** The cheque's entry, from the same posting rules the ledger uses. */
function chequeJournal(cheque: TransactionRecord): JournalLine[] {
  return (draftJournalPreview({ ...cheque, status: "Posted", vatEnabled: cheque.vatAmountNgn > 0 }) ?? []).map((l) => ({
    account: l.account,
    memo: l.memo,
    debit: l.debit,
    credit: l.credit,
  }));
}

export function useChequeVoidEditor(input: Input): ChequeVoidEditor {
  const { enabled, mode, details } = input;

  const [storeTick, setStoreTick] = useState(0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    setMounted(true);
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);
  const records = useMemo(
    () => (enabled && mounted ? loadTransactions() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, mounted, storeTick, input.refreshKey],
  );

  // Financial years, to keep a void out of a closed year. Unknown (offline) → no check here; the
  // server still refuses a closed year when it reverses the cheque.
  const [periods, setPeriods] = useState<readonly PeriodLike[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetch("/api/ledger/periods", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { items?: PeriodLike[] } | null) => {
        if (live) setPeriods(Array.isArray(body?.items) ? body.items : []);
      })
      .catch(() => {
        if (live) setPeriods([]);
      });
    return () => {
      live = false;
    };
  }, [enabled]);

  const [query, setQuery] = useState("");
  const chequeId = details.originalTxId?.trim() ?? "";
  const legacy = enabled && mode === "edit" && !chequeId;
  const cheque = useMemo(() => (chequeId ? records.find((t) => t.id === chequeId) ?? null : null), [records, chequeId]);
  const chequeMissing = mounted && chequeId !== "" && !cheque;
  const list = useMemo(
    () => (enabled && mounted ? voidableCheques(records, input.today, input.recordId) : []),
    [enabled, mounted, records, input.today, input.recordId],
  );
  // The stale ones have their own box; a search looks through them all.
  const matches = useMemo(
    () => (query.trim() ? searchCheques(list, query) : list.filter((c) => !c.stale)),
    [list, query],
  );
  // A posted void: its cheque is Voided by now, so it is shown as saved, never re-checked.
  const posted = mode === "edit" && input.status !== "Draft";
  const blocker = cheque && !posted ? chequeVoidBlocker(cheque, records, input.recordId) : null;
  const advice = cheque ? voidDateAdvice(cheque.date, input.today, periods ?? []) : null;

  // The entry that takes the cheque out: saved on the void once posted, else worked out now.
  const reversal = useMemo(() => {
    const saved = parseJournal(details.reversalJournal);
    if (saved.length > 0 || !cheque || posted) return saved;
    return reverseJournal(chequeJournal(cheque));
  }, [details.reversalJournal, cheque, posted]);

  const pick = (id: string) => {
    const t = records.find((r) => r.id === id);
    if (!t) return;
    input.setDetails((d) => ({ ...d, originalTxId: t.id }));
    input.setCounterparty(t.counterparty);
    input.setLines([chequeVoidLine(t, "line-1", chequeJournal(t))]);
    setQuery("");
  };
  const clear = () => {
    input.setDetails((d) => {
      const { originalTxId: _drop, ...rest } = d;
      return rest;
    });
    input.setCounterparty("");
    input.setLines([]);
  };

  const reason = details.voidReason ?? "";
  const pickedView = useMemo(() => (cheque ? toVoidable(cheque, input.today, chequeJournal(cheque)) : null), [cheque, input.today]);

  return {
    linked: Boolean(chequeId),
    payee: cheque?.counterparty ?? "",
    panelProps: {
      mode,
      status: input.status,
      locked: input.locked,
      legacy,
      loading: !mounted,
      query,
      onQueryChange: setQuery,
      cheques: list,
      matches,
      stale: staleCheques(list),
      picked: pickedView,
      chequeMissing,
      blocker,
      onPick: pick,
      onClear: clear,
      advice,
      date: input.date,
      today: input.today,
      onUseDate: input.setDate,
      periodsUnknown: periods !== null && periods.length === 0,
      reason,
      onReasonChange: (v) => input.setDetails((d) => ({ ...d, voidReason: v })),
      reasons: VOID_REASONS,
      reversal,
      reversalVoucherNumber: details.reversalVoucherNumber ?? "",
      originalVoucherNumber: details.originalVoucherNumber ?? cheque?.voucherNumber ?? "",
      chequeHref: chequeId && (cheque || details.originalTypeId)
        ? `/transactions/${cheque?.typeId ?? details.originalTypeId}/${encodeURIComponent(chequeId)}`
        : null,
      reissueHref: posted && cheque && cheque.status === "Voided" ? reissueHref(cheque) : null,
      printHref: mode === "edit" && input.recordId ? `/transactions/void-checks/${encodeURIComponent(input.recordId)}/print` : null,
    },
    saveIssue: (status) =>
      legacy
        ? null
        : chequeVoidSaveIssue({
            status,
            cheque,
            chequeMissing,
            blocker,
            reason,
            voidDate: input.date,
            periods: periods ?? [],
          }),
    savedDetails: (d) => {
      if (!cheque) return { ...d };
      const keep: Record<string, string> = {};
      // Anything the page doesn't own (a job tag, say) is kept; what it says about the cheque is
      // written afresh, so nothing is left over from a cheque picked earlier.
      const own = new Set<string>(Object.values(VOID_DETAIL_KEYS));
      for (const [k, v] of Object.entries(d)) if (v !== "" && !own.has(k)) keep[k] = v;
      return { ...keep, ...chequeVoidDetails(cheque, { reason, chequeJournal: chequeJournal(cheque) }) };
    },
    afterPost: (saved) => {
      if (!cheque || saved.status === "Draft" || !isLinkedVoid(saved)) return;
      upsertTransaction(voidedCheque(cheque, saved, reason));
    },
  };
}
