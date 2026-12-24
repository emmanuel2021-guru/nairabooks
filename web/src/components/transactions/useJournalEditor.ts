"use client";

/**
 * The General Journal page (blueprint flag `journalEntry`), kept out of the shared editor: the
 * accounts and balances offered, templates, pasted lines, copying a saved journal, submitting for
 * approval, and the automatic reversal that posts (and is voided) with its journal. Rules:
 * journal-rules.ts. Saved records and the signed-in member are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { jobChoicesFor, readJobPhases } from "@/components/admin/job-rules";
import { postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import {
  JOURNAL_TEMPLATES,
  accountBalances,
  addJournalLines,
  blankJournalLine,
  fillDifference,
  firstOfNextMonth,
  isBlankJournalLine,
  journalAccountOptions,
  journalActions,
  journalCopy,
  journalSaveIssues,
  journalTotals,
  journalWarnings,
  newJournalLines,
  parsePastedJournal,
  protectedJournalLines,
  reversalOf,
  templateLines,
  type JournalAccountOption,
  type JournalLine,
  type JournalTemplate,
  type JournalTotals,
} from "@/components/transactions/journal-rules";
import {
  preparePayrollSave,
  useSessionMember,
  type PayrollSaveAction,
  type PreparedPayrollSave,
} from "@/components/transactions/payroll-approval";
import type { PayrollActions } from "@/components/transactions/payroll-batch-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import {
  TRANSACTIONS_STORE_EVENT,
  findTransactionById,
  loadTransactions,
  upsertTransaction,
} from "@/components/transactions/transactions-store";
import type { JournalAccount } from "@/lib/journal-posting";
import { getNextTransactionReference } from "@/lib/numbering-service";

type Details = Readonly<Record<string, string>>;

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly title: string;
  readonly memo: string;
  readonly details: Details;
  readonly lineItems: readonly JournalLine[];
  readonly chart: readonly JournalAccount[];
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so balances and the reversal are read again. */
  readonly refreshKey?: unknown;
  readonly setTitle: (title: string) => void;
  readonly setMemo: (memo: string) => void;
  readonly setDetails: (update: (details: Details) => Details) => void;
  readonly setLines: (update: (lines: readonly JournalLine[]) => readonly JournalLine[]) => void;
}

export interface JournalJobChoice {
  /** "jobId" or "jobId|phaseId". */
  readonly value: string;
  readonly label: string;
}

export interface JournalPanelProps {
  readonly locked: boolean;
  readonly saved: boolean;
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly lines: readonly JournalLine[];
  readonly totals: JournalTotals;
  readonly options: readonly JournalAccountOption[];
  readonly balances: ReadonlyMap<string, number>;
  readonly jobs: readonly JournalJobChoice[];
  readonly warnings: readonly string[];
  readonly protectedLines: readonly { readonly line: number; readonly account: string }[];
  readonly onLine: (index: number, update: (line: JournalLine) => JournalLine) => void;
  readonly onAddLine: () => void;
  readonly onRemoveLine: (index: number) => void;
  readonly onFillDifference: () => void;
  readonly pendingTemplate: JournalTemplate | null;
  readonly templateHint: string | null;
  readonly onTemplate: (id: string) => void;
  readonly onPendingTemplate: (replace: boolean) => void;
  /** Adds the pasted rows and returns what needs a look. */
  readonly onPaste: (text: string) => { readonly added: number; readonly problems: readonly string[] };
  readonly reverseOn: string;
  readonly onReverseOn: (date: string) => void;
  readonly suggestedReverseOn: string;
  /** The entry that reverses this journal, once posted, and the one this journal reverses. */
  readonly reversal: { readonly id: string; readonly reference: string; readonly date: string; readonly status: string } | null;
  readonly reversalOf: { readonly id: string; readonly reference: string } | null;
  readonly copiedFrom: string | null;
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

export interface JournalEditor {
  readonly actions: PayrollActions;
  readonly saveIssues: (status: string) => string[];
  readonly prepareSave: (record: TransactionRecord, action?: PayrollSaveAction) => Promise<PreparedPayrollSave>;
  /** After it posts: make the reversal. Returns what to add to the message. */
  readonly afterPost: (record: TransactionRecord) => Promise<AfterSave>;
  /** After it is voided: void its reversal too. */
  readonly afterVoid: (record: TransactionRecord, reason: string) => Promise<AfterSave>;
  readonly panelProps: JournalPanelProps;
}

interface AfterSave {
  readonly record: TransactionRecord;
  readonly note: string;
  readonly error?: string;
}

const NO_CHOICES: readonly JournalJobChoice[] = [];

function jobChoices(records: readonly AdminRecord[], lines: readonly JournalLine[]): readonly JournalJobChoice[] {
  const used = new Set(lines.map((l) => l.jobId).filter(Boolean));
  const jobs = new Map(jobChoicesFor(records, "general-journal", undefined).map((j) => [j.id, j]));
  for (const r of records) if (r.module === "jobs" && used.has(r.id)) jobs.set(r.id, r);
  return [...jobs.values()].flatMap((j) => {
    const name = `${j.code} ${j.name}`;
    const phases = j.details?.trackPhases === "true" ? readJobPhases(j.details) : [];
    return [{ value: j.id, label: name }, ...phases.map((p) => ({ value: `${j.id}|${p.id}`, label: `${name}: ${p.name}` }))];
  });
}

/** Post (or void) the reversal through the usual route, and keep it on this device's list. */
async function postRecord(
  record: TransactionRecord,
  autoReference: boolean,
): Promise<{ readonly saved: TransactionRecord } | { readonly error: string }> {
  try {
    const res = await fetch("/api/transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...record, vatEnabled: false, ...(autoReference ? { autoReference: true } : {}) }),
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data) return { error: data && typeof data.message === "string" ? data.message : `HTTP ${res.status}` };
    const { voucherId: _v, voucherNumber: _n, ...rest } = record;
    const saved: TransactionRecord = {
      ...rest,
      reference: typeof data.reference === "string" && data.reference.trim() ? data.reference : record.reference,
      isPostedToLedger: data.posted === true,
      ...(data.posted === true ? { voucherId: String(data.voucherId ?? ""), voucherNumber: String(data.voucherNumber ?? "") } : {}),
    };
    upsertTransaction(saved);
    return { saved };
  } catch {
    return { error: "the server couldn't be reached." };
  }
}

export function useJournalEditor(input: Input): JournalEditor {
  const { enabled, mode, details, lineItems, chart, adminRecords, recordId, date } = input;
  const actions = journalActions(mode, input);
  const me = useSessionMember(enabled);
  const setLines = input.setLines;

  // The ledger holds accounts it added itself (bank charges, finance income…) that aren't in Admin.
  const [ledger, setLedger] = useState<readonly JournalAccount[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/ledger/accounts", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { items?: readonly (JournalAccount & { readonly isActive?: boolean })[] } | null) => {
        if (!cancelled && Array.isArray(body?.items)) setLedger(body.items.filter((a) => a.isActive !== false));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const options = useMemo(() => {
    const adminCodes = new Set(adminRecords.filter((r) => r.module === "accounts").map((r) => r.code));
    return enabled ? journalAccountOptions(chart, ledger, adminCodes) : [];
  }, [enabled, chart, ledger, adminRecords]);

  const [storeTick, setStoreTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);
  const balances = useMemo(
    () => (enabled ? accountBalances(adminRecords, postedLedgerMovements()) : new Map<string, number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, adminRecords, storeTick, input.refreshKey],
  );
  const reversal = useMemo(() => {
    const found = enabled && details.reversalId ? findTransactionById(details.reversalId) : undefined;
    return found ? { id: found.id, reference: found.reference, date: found.date, status: found.status } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, details.reversalId, storeTick, input.refreshKey]);
  const jobs = useMemo(() => (enabled ? jobChoices(adminRecords, lineItems) : NO_CHOICES), [enabled, adminRecords, lineItems]);

  // "Copy to a new journal" (?copyFrom=<id>). Saved journals arrive shortly after a fresh page load.
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || mode !== "create") return;
    const id = new URLSearchParams(window.location.search).get("copyFrom");
    if (!id) return;
    const apply = (): boolean => {
      const source = findTransactionById(id);
      if (!source || source.typeId !== "general-journal") return false;
      const copy = journalCopy(source);
      input.setTitle(copy.title);
      input.setMemo(copy.memo);
      input.setLines(() => copy.lines);
      setCopiedFrom(source.reference);
      return true;
    };
    if (apply()) return;
    const retry = () => {
      if (apply()) window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    };
    window.addEventListener(TRANSACTIONS_STORE_EVENT, retry);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, retry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);

  const [pendingTemplate, setPendingTemplate] = useState<JournalTemplate | null>(null);
  const [templateHint, setTemplateHint] = useState<string | null>(null);
  const setReverseOn = (iso: string) =>
    input.setDetails((d) => {
      const { reverseOn: _old, ...rest } = d;
      return iso ? { ...rest, reverseOn: iso } : rest;
    });
  const applyTemplate = (t: JournalTemplate) => {
    input.setTitle(t.title);
    setLines(() => templateLines(t, options));
    setReverseOn(t.reverses && date ? firstOfNextMonth(date) : "");
    setTemplateHint(t.hint);
    setPendingTemplate(null);
  };

  return {
    actions,
    saveIssues: (status) =>
      journalSaveIssues({ status, title: input.title, date, reverseOn: details.reverseOn ?? "", lines: lineItems, options }),
    prepareSave: (record, action) =>
      preparePayrollSave({ record, action, me, locked: actions.locked, noun: "journal", endpoint: "/api/journals/approve" }),
    afterPost: async (record) => {
      if (record.status !== "Posted" || !record.details?.reverseOn || record.details.reversalId) return { record, note: "" };
      const year = Number(record.details.reverseOn.slice(0, 4));
      const draft = reversalOf(record, getNextTransactionReference("general-journal", undefined, year));
      const result = await postRecord(draft, true);
      if ("error" in result) {
        return {
          record,
          note: "",
          error: `${record.reference} was posted, but its reversal on ${record.details.reverseOn} wasn't: ${result.error} Copy the journal and post the opposite entry on that date.`,
        };
      }
      const linked: TransactionRecord = {
        ...record,
        details: { ...record.details, reversalId: result.saved.id, reversalRef: result.saved.reference },
      };
      upsertTransaction(linked);
      return { record: linked, note: ` It reverses on ${result.saved.date} (${result.saved.reference}).` };
    },
    afterVoid: async (record, reason) => {
      const live = record.details?.reversalId ? loadTransactions().find((t) => t.id === record.details?.reversalId) : undefined;
      if (!live || live.status === "Voided") return { record, note: "" };
      const result = await postRecord(
        { ...live, status: "Voided", details: { ...live.details, voidedOn: record.details?.voidedOn ?? "", voidReason: `Its journal ${record.reference} was voided: ${reason}` } },
        false,
      );
      return "error" in result
        ? { record, note: "", error: `${record.reference} was voided, but its reversal ${live.reference} is still in the books: ${result.error} Open ${live.reference} and void it.` }
        : { record, note: ` Its reversal ${live.reference} was voided too.` };
    },
    panelProps: {
      locked: actions.locked,
      saved: mode === "edit",
      recordId,
      status: input.status,
      date,
      lines: lineItems,
      totals: journalTotals(lineItems),
      options,
      balances,
      jobs,
      warnings: journalWarnings(lineItems),
      protectedLines: enabled && !actions.locked && input.status !== "Voided" ? protectedJournalLines(lineItems, [...ledger, ...chart]) : [],
      onLine: (index, update) => setLines((lines) => lines.map((l, i) => (i === index ? update(l) : l))),
      onAddLine: () => setLines((lines) => [...lines, blankJournalLine()]),
      onRemoveLine: (index) =>
        setLines((lines) => {
          const left = lines.filter((_, i) => i !== index);
          return left.length === 0 ? newJournalLines() : left;
        }),
      onFillDifference: () => setLines(fillDifference),
      pendingTemplate,
      templateHint,
      onTemplate: (id) => {
        const t = JOURNAL_TEMPLATES.find((x) => x.id === id);
        if (!t) return;
        if (lineItems.every(isBlankJournalLine) && !input.title.trim()) applyTemplate(t);
        else setPendingTemplate(t);
      },
      onPendingTemplate: (replace) => (replace && pendingTemplate ? applyTemplate(pendingTemplate) : setPendingTemplate(null)),
      onPaste: (text) => {
        const pasted = parsePastedJournal(text, options);
        if (pasted.lines.length > 0) setLines((lines) => addJournalLines(lines, pasted.lines));
        return { added: pasted.lines.length, problems: pasted.problems };
      },
      reverseOn: details.reverseOn ?? "",
      onReverseOn: setReverseOn,
      suggestedReverseOn: date ? firstOfNextMonth(date) : "",
      reversal,
      reversalOf: details.reversalOfId ? { id: details.reversalOfId, reference: details.reversalOfRef ?? "the journal" } : null,
      copiedFrom,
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
