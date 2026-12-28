"use client";

/**
 * Everything the transaction editor needs for a supplier payment run (blueprint flag
 * `paymentRun`), kept out of the shared editor: every supplier's unpaid bills to pick from, the
 * bank account it is paid from and whether its book balance covers the run, WHT held back per
 * bill, supplier bank details, the bank upload file, and draft → approval → scheduled → paid.
 * Rules: payment-run-rules.ts. Saved bills and balances are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT } from "@/components/transactions/transactions-store";
import { todayIso } from "@/components/transactions/calendar-rules";
import { depositAccountOptions } from "@/components/transactions/receipt-rules";
import { openPayablesAllSuppliers, postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import { downloadTextFile, requestRunApproval } from "@/components/transactions/payment-run-actions";
import {
  RUN_STAGE_LABELS,
  bankCover,
  bankUploadCsv,
  bookBalance,
  filterRunBills,
  runActionNeedsApproval,
  runButtons,
  runDetailsFor,
  runIssuesMessage,
  runLineFromBill,
  runLinesLocked,
  runSaveIssues,
  runSaveTarget,
  runStageOf,
  runSupplierGroups,
  runSuppliers,
  runTotals,
  supplierBankFromDetails,
  withoutBlankRunLines,
  type RunAction,
  type RunBill,
  type RunButton,
  type RunWhtRate,
  type SupplierBank,
} from "@/components/transactions/payment-run-rules";
import type { PaymentRunPanelProps } from "@/components/transactions/PaymentRunPanel";
import type { PostingChartAccount } from "@/lib/posting-rules";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly reference: string;
  readonly status: string;
  readonly date: string;
  readonly counterparty: string;
  readonly paymentMethod: string;
  readonly paymentMethods: readonly string[];
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so bills and balances are read again. */
  readonly refreshKey?: unknown;
  readonly updateDetail: (key: string, value: string) => void;
  readonly setPaymentMethod: (method: string) => void;
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => TransactionLineItem[]) => void;
}

export interface PreparedRunSave {
  readonly record?: TransactionRecord;
  readonly note?: string;
  readonly error?: string;
}

export interface PaymentRunEditor {
  readonly stage: ReturnType<typeof runStageOf>;
  /** A paid or voided run can't be changed (void a paid one to reverse it). */
  readonly locked: boolean;
  readonly buttons: readonly RunButton[];
  readonly busy: boolean;
  /** What leaves the bank (bills less WHT held back). */
  readonly netNgn: number;
  readonly panelProps: Omit<PaymentRunPanelProps, "preview">;
  readonly saveIssue: (action: RunAction) => string | null;
  readonly prepareSave: (record: TransactionRecord, action: RunAction) => Promise<PreparedRunSave>;
}

export function usePaymentRunEditor(input: Input): PaymentRunEditor {
  const { enabled, mode, details } = input;

  // Saved bills and posted movements, re-read when the store changes (and after this page's saves).
  const [storeTick, setStoreTick] = useState(0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    setMounted(true);
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);

  const bills: readonly RunBill[] = useMemo(
    () => (enabled && mounted ? openPayablesAllSuppliers(input.recordId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, mounted, storeTick, input.refreshKey, input.recordId],
  );
  const billsById = useMemo(() => new Map(bills.map((b) => [b.txId, b])), [bills]);
  const outstanding = useMemo(() => new Map(bills.map((b) => [b.txId, b.outstandingNgn])), [bills]);
  const references = useMemo(() => new Map(bills.map((b) => [b.txId, b.reference])), [bills]);

  const today = mounted ? todayIso() : "";
  const stage = mode === "create" ? "draft" : runStageOf({ status: input.status, details });
  const linesLocked = runLinesLocked(mode, stage);
  const locked = enabled && mode === "edit" && (stage === "paid" || stage === "voided");

  // Who prepared it: the signed-in member, stamped on a new run (shown beside the approval).
  const hasPreparer = !!details.preparedById;
  useEffect(() => {
    if (!enabled || mode !== "create" || hasPreparer) return;
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { user?: { id?: string; fullName?: string; email?: string } } | null) => {
        const user = body?.user;
        if (cancelled || !user?.id) return;
        input.updateDetail("preparedById", user.id);
        const name = user.fullName?.trim() || user.email?.trim();
        if (name) input.updateDetail("preparedBy", name);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, hasPreparer]);

  // Banks and tills only: a run never pays out of a clearing account.
  const bankOptions = useMemo(
    () =>
      enabled
        ? depositAccountOptions(input.chart)
            .filter((o) => o.kind !== "clearing")
            .filter((o, i, all) => all.findIndex((x) => x.code === o.code) === i)
            .map((o) => ({ code: o.code, label: o.label }))
        : [],
    [enabled, input.chart],
  );
  const payFromCode = details.payFromAccountCode ?? "";
  // A new run starts on the first bank account.
  useEffect(() => {
    if (!enabled || mode !== "create" || payFromCode || bankOptions.length === 0) return;
    input.updateDetail("payFromAccountCode", bankOptions[0]!.code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, payFromCode, bankOptions]);

  // Filters for the bill picker.
  const [dueBy, setDueBy] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const pickedIds = useMemo(
    () => new Set(input.lineItems.flatMap((l) => (l.linkedTxId ? [l.linkedTxId] : []))),
    [input.lineItems],
  );
  const visibleBills = useMemo(
    () => filterRunBills(bills, { dueBy, supplier: supplierFilter, overdueOnly, today }, pickedIds),
    [bills, dueBy, supplierFilter, overdueOnly, today, pickedIds],
  );

  const addBills = (picked: readonly RunBill[]) => {
    if (picked.length === 0) return;
    const seed = Date.now().toString(36);
    input.setLines((lines) => [
      // Drop an untouched blank row left from a new form.
      ...withoutBlankRunLines(lines),
      ...picked.map((b) => runLineFromBill(b, seed)),
    ]);
  };
  const updateLine = (lineId: string, patch: Partial<TransactionLineItem>) =>
    input.setLines((lines) => lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)));

  // Supplier bank details from Admin (by name, case ignored).
  const supplierBanks = useMemo(() => {
    const out = new Map<string, SupplierBank>();
    for (const r of input.adminRecords) {
      if (r.module !== "vendors") continue;
      const bank = supplierBankFromDetails(r.name, r.details);
      if (bank) out.set(r.name.trim().toLowerCase(), bank);
    }
    return out;
  }, [input.adminRecords]);

  // The blank row a new form starts with is not a payment.
  const runLines = useMemo(() => withoutBlankRunLines(input.lineItems), [input.lineItems]);
  const groups = useMemo(() => runSupplierGroups(runLines, input.counterparty), [runLines, input.counterparty]);
  const totals = useMemo(() => runTotals(runLines, input.counterparty), [runLines, input.counterparty]);

  // Book balance of the bank on the payment date (posted records, this run left out).
  const balance = useMemo(() => {
    if (!enabled || !mounted || !payFromCode) return null;
    return bookBalance(postedLedgerMovements(input.recordId), payFromCode, input.date || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mounted, payFromCode, input.recordId, input.date, storeTick, input.refreshKey]);
  // A paid run is already out of the bank: the check is only for runs still to be paid.
  const cover = stage === "paid" || stage === "voided" ? { kind: "unknown" as const } : bankCover(balance, totals.netNgn);

  const [busy, setBusy] = useState(false);
  const [fileNote, setFileNote] = useState<string | null>(null);

  const downloadBankFile = () => {
    const { csv, rows, missing } = bankUploadCsv(
      { reference: input.reference, date: input.date, counterparty: input.counterparty, lineItems: runLines },
      supplierBanks,
    );
    if (rows === 0) {
      setFileNote(
        missing.length > 0
          ? `No file made: add bank details for ${missing.join(", ")} in Admin → Vendors first.`
          : "No file made: tick at least one bill first.",
      );
      return;
    }
    downloadTextFile(`${input.reference || "payment-run"}-bank-upload.csv`, csv);
    setFileNote(
      missing.length > 0
        ? `Downloaded ${rows} transfer${rows === 1 ? "" : "s"}. Left out (no bank details in Admin): ${missing.join(", ")}.`
        : `Downloaded ${rows} transfer${rows === 1 ? "" : "s"} for your bank's bulk upload.`,
    );
  };

  // The saved method stays listed even when it isn't one of today's options.
  const methodOptions = input.paymentMethods.includes(input.paymentMethod) || !input.paymentMethod
    ? input.paymentMethods
    : [...input.paymentMethods, input.paymentMethod];

  const panelProps: Omit<PaymentRunPanelProps, "preview"> = {
    stageLabel: RUN_STAGE_LABELS[stage],
    stage,
    linesLocked,
    approvedBy: details.approvedBy,
    approvedAt: details.approvedAt,
    preparedBy: details.preparedBy,
    bankOptions,
    payFromCode,
    legacyBankLabel: !payFromCode && mode === "edit" ? details.payingBank : undefined,
    onPayFromChange: (code) => input.updateDetail("payFromAccountCode", code),
    cover,
    paymentMethod: input.paymentMethod,
    methodOptions,
    onPaymentMethodChange: input.setPaymentMethod,
    filters: { dueBy, supplier: supplierFilter, overdueOnly },
    suppliers: runSuppliers(bills),
    onFiltersChange: (f) => {
      if (f.dueBy !== undefined) setDueBy(f.dueBy);
      if (f.supplier !== undefined) setSupplierFilter(f.supplier);
      if (f.overdueOnly !== undefined) setOverdueOnly(f.overdueOnly);
    },
    today,
    loaded: mounted,
    visibleBills,
    onAddBill: (b) => addBills([b]),
    onAddAll: () => addBills(visibleBills),
    groups: groups.map((g) => ({
      supplier: g.supplier,
      bank: supplierBanks.get(g.supplier.toLowerCase()) ?? null,
      grossNgn: g.grossNgn,
      whtNgn: g.whtNgn,
      netNgn: g.netNgn,
      lines: g.lines.map((l) => {
        const bill = l.linkedTxId ? billsById.get(l.linkedTxId) : undefined;
        return {
          id: l.id,
          reference: bill?.reference ?? l.description.split(" · ")[0]!.trim(),
          linked: Boolean(l.linkedTxId),
          dueDate: bill?.dueDate,
          owedNgn: l.linkedTxId ? (outstanding.get(l.linkedTxId) ?? 0) : undefined,
          amountNgn: l.unitPriceNgn,
          whtRatePct: (l.whtRatePct ?? 0) as RunWhtRate,
          // A bill that deducted WHT itself has none held back again.
          whtAllowed: (l.whtBaseRatio ?? 1) > 0,
        };
      }),
    })),
    onAmountChange: (id, amount) => updateLine(id, { unitPriceNgn: amount }),
    onWhtRateChange: (id, rate) => updateLine(id, { whtRatePct: rate }),
    onRemoveLine: (id) => input.setLines((lines) => lines.filter((l) => l.id !== id)),
    totals,
    onDownloadBankFile: downloadBankFile,
    fileNote,
  };

  const saveIssue = (action: RunAction): string | null =>
    enabled
      ? runIssuesMessage(
          runSaveIssues({
            action,
            date: input.date,
            today: todayIso(),
            payFromCode,
            lines: runLines,
            outstanding,
            references,
          }),
        )
      : null;

  /**
   * The record an action saves. Scheduling, approving and paying ask the server first: within the
   * member's approval limit the run carries their stamp; above it the run waits for approval.
   */
  async function prepareSave(record: TransactionRecord, action: RunAction): Promise<PreparedRunSave> {
    const target = runSaveTarget(action);
    const base: TransactionRecord = {
      ...record,
      // Only ticked bills are kept on the run.
      lineItems: withoutBlankRunLines(record.lineItems),
    };
    if (!runActionNeedsApproval(action, stage)) {
      return {
        record: { ...base, status: target.status, details: runDetailsFor(base.details ?? {}, target.stage) },
      };
    }
    setBusy(true);
    const asked = await requestRunApproval({ ...base, status: target.status });
    setBusy(false);
    if (asked.kind === "error") return { error: `${record.reference} wasn't saved: ${asked.message}` };
    if (asked.kind === "needs-approval") {
      if (stage === "awaiting-approval") return { error: asked.message };
      return {
        record: { ...base, status: "Pending", details: runDetailsFor(base.details ?? {}, "awaiting-approval") },
        note: ` ${asked.message}`,
      };
    }
    return {
      record: { ...base, status: target.status, details: runDetailsFor(base.details ?? {}, target.stage, asked.approval) },
      note: target.stage === "scheduled" ? ` Approved by ${asked.approval.approvedBy}; it posts when you mark it paid.` : "",
    };
  }

  return {
    stage,
    locked,
    buttons: enabled ? runButtons(mode, stage) : [],
    busy,
    netNgn: totals.netNgn,
    panelProps,
    saveIssue,
    prepareSave,
  };
}
