"use client";

/**
 * Everything the transaction editor needs for a staff time / expense ticket (blueprint flag
 * `staffTicket`), kept out of the shared editor: who paid and the account it left, the customer
 * to bill, submitting for approval and approving, every save problem at once, the invoice it was
 * billed on, and paying the staff member back. Rules: staff-ticket-rules.ts. Saved records and
 * the signed-in member are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions, upsertTransaction } from "@/components/transactions/transactions-store";
import { payFromOptions } from "@/components/transactions/supplier-payment-rules";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";
import {
  approvedTicketDetails,
  claimsToReimburse,
  customerOfJob,
  reimbursementPayout,
  sentBackDetails,
  submittedDetails,
  suggestPaidFrom,
  ticketActions,
  ticketBilledOn,
  ticketOutstandingNgn,
  ticketReimbursements,
  ticketSaveIssues,
  ticketTotalLabel,
  ticketVoidBlocker,
  type ClaimToPay,
  type TicketActions,
  type TicketUser,
} from "@/components/transactions/staff-ticket-rules";
import { getNextTransactionReference } from "@/lib/numbering-service";
import type { PostingChartAccount } from "@/lib/posting-rules";
import { TICKET_PAYMENT_METHODS, ticketHasMoneyLines, ticketPaidBy, type TicketPaidBy } from "@/lib/staff-ticket-posting";

/** What a ticket button does besides saving: submit, approve, or send back to draft. */
export type TicketSaveAction = "submit" | "approve" | "send-back";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly counterparty: string;
  readonly counterpartyId?: string;
  readonly paymentMethod: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so saved records are read again. */
  readonly refreshKey?: unknown;
  readonly updateDetail: (key: string, value: string) => void;
  readonly setPaymentMethod: (method: string) => void;
}

export interface PreparedTicketSave {
  readonly record?: TransactionRecord;
  readonly note?: string;
  readonly error?: string;
}

export interface StaffTicketPanelProps {
  readonly locked: boolean;
  readonly paidBy: TicketPaidBy;
  readonly method: string;
  readonly methods: readonly string[];
  readonly onMethodChange: (method: string) => void;
  readonly paidFromCode: string;
  readonly paidFromOptions: readonly DepositAccountOption[];
  readonly onPaidFromChange: (code: string) => void;
  readonly hasMoney: boolean;
  readonly billable: boolean;
  readonly customerId: string;
  readonly customerName: string;
  readonly customers: readonly AdminRecord[];
  readonly onCustomerChange: (id: string) => void;
  /** A job name typed on an older ticket (before jobs were picked from Admin). */
  readonly olderJobName: string;
  readonly billedOn: { readonly id: string; readonly reference: string } | null;
  readonly approval: {
    readonly awaiting: boolean;
    readonly submittedBy: string;
    readonly submittedAt: string;
    readonly approvedBy: string;
    readonly approvedAt: string;
  };
}

export interface ReimbursePanelProps {
  readonly staffName: string;
  readonly thisTicketOutstandingNgn: number;
  readonly paidBack: readonly { readonly id: string; readonly reference: string; readonly amountNgn: number }[];
  readonly claims: readonly ClaimToPay[];
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly picked: ReadonlySet<string>;
  readonly onTogglePicked: (ticketId: string) => void;
  readonly payFromCode: string;
  readonly payFromOptions: readonly DepositAccountOption[];
  readonly onPayFromChange: (code: string) => void;
  readonly date: string;
  readonly onDateChange: (iso: string) => void;
  readonly busy: boolean;
  readonly error: string | null;
  readonly done: string | null;
  readonly onPay: () => void;
}

export interface StaffTicketEditor {
  readonly actions: TicketActions;
  readonly totalLabel: string;
  readonly panelProps: StaffTicketPanelProps;
  /** Paying the staff member back: a posted ticket they paid for. */
  readonly reimburseProps: ReimbursePanelProps | null;
  readonly saveIssues: (status: string) => string[];
  readonly voidBlocker: () => string | null;
  readonly prepareSave: (record: TransactionRecord, action?: TicketSaveAction) => Promise<PreparedTicketSave>;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

function staffPayableLabel(chart: readonly PostingChartAccount[]): string {
  const acct =
    chart.find((a) => a.code === "2230") ??
    chart.find((a) => a.category === "LIABILITY" && /staff expense|reimburse/i.test(a.name));
  return acct ? `${acct.code} ${acct.name}` : "2230 Staff Expense Claims Payable";
}

export function useStaffTicketEditor(input: Input): StaffTicketEditor {
  const { enabled, mode, details, chart } = input;
  const record = { typeId: "time-expense", status: input.status, details };
  const actions = ticketActions(mode, record);
  const locked = actions.locked;

  // Saved records, re-read when the store changes (and after this page's saves).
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

  // The signed-in member: stamped on a ticket submitted for approval.
  const [me, setMe] = useState<TicketUser | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { user?: { id?: string; fullName?: string; email?: string } } | null) => {
        const user = body?.user;
        if (cancelled || !user?.id) return;
        setMe({ id: user.id, name: user.fullName?.trim() || user.email?.trim() || "A team member" });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const paidBy = ticketPaidBy(input.paymentMethod);
  const paidFromOpts = useMemo(() => (enabled ? payFromOptions(chart) : []), [enabled, chart]);
  const hasMoney = ticketHasMoneyLines(input.lineItems);

  // Card or petty cash: start on a suitable account; paid by staff: no account.
  const paidFromCode = details.paidFromAccountCode ?? "";
  useEffect(() => {
    if (!enabled || locked) return;
    if (paidBy === "staff") {
      if (paidFromCode) input.updateDetail("paidFromAccountCode", "");
      return;
    }
    const next = suggestPaidFrom(paidBy, paidFromOpts, paidFromCode);
    if (next && next !== paidFromCode) input.updateDetail("paidFromAccountCode", next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locked, paidBy, paidFromOpts, paidFromCode]);

  const customers = useMemo(
    () => input.adminRecords.filter((r) => r.module === "customers" && (r.isActive || r.id === details.customerId)),
    [input.adminRecords, details.customerId],
  );
  // Picking a job for a customer fills that customer in (when none is picked yet).
  const jobId = details.jobId ?? "";
  useEffect(() => {
    if (!enabled || locked || !jobId || details.customerId) return;
    const job = input.adminRecords.find((r) => r.module === "jobs" && r.id === jobId);
    const customer = customerOfJob(job, customers);
    if (customer) {
      input.updateDetail("customerId", customer.id);
      input.updateDetail("client", customer.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, locked, jobId]);

  const onCustomerChange = (id: string) => {
    const c = customers.find((x) => x.id === id);
    input.updateDetail("customerId", c?.id ?? "");
    input.updateDetail("client", c?.name ?? "");
  };

  // ---- Paying the staff member back -------------------------------------------------
  const thisTicket = records.find((t) => t.id === input.recordId);
  const staff = { name: input.counterparty, id: input.counterpartyId };
  const claims = useMemo(
    () => (thisTicket ? claimsToReimburse(staff, records) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [thisTicket, records, input.counterparty, input.counterpartyId],
  );
  const thisOutstanding = thisTicket ? ticketOutstandingNgn(thisTicket, records) : 0;
  const paidBack = thisTicket ? ticketReimbursements(thisTicket.id, records) : [];
  const [payOpen, setPayOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [payFromCode, setPayFromCode] = useState("");
  const [payDate, setPayDate] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [payDone, setPayDone] = useState<string | null>(null);
  const openPay = (open: boolean) => {
    setPayOpen(open);
    setPayError(null);
    if (open) {
      setPicked(new Set(thisTicket ? [thisTicket.id] : []));
      setPayFromCode((c) => c || (suggestPaidFrom("card", paidFromOpts) ?? ""));
      setPayDate((d) => d || todayIso());
      setPayDone(null);
    }
  };
  const togglePicked = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pay = async () => {
    setPayError(null);
    const chosen = claims.filter((c) => picked.has(c.ticket.id));
    if (chosen.length === 0) return setPayError("Tick at least one claim to pay back.");
    const from = paidFromOpts.find((o) => o.code === payFromCode);
    if (!from) return setPayError("Pick the bank or cash account the money leaves from.");
    if (!payDate) return setPayError("Enter the date the money was paid.");
    const id = `tx-write-checks-${Date.now()}`;
    const payout = reimbursementPayout({
      id,
      reference: getNextTransactionReference("write-checks", undefined, Number(payDate.slice(0, 4))),
      date: payDate,
      staffName: input.counterparty.trim(),
      ...(input.counterpartyId ? { staffId: input.counterpartyId } : {}),
      claims: chosen,
      payFrom: from,
      staffPayableLabel: staffPayableLabel(chart),
    });
    setPayBusy(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payout, vatEnabled: false, autoReference: true }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !data || data.posted !== true) {
        const why = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
        setPayError(`The payout wasn't posted: ${why}`);
        return;
      }
      const reference = typeof data.reference === "string" && data.reference ? data.reference : payout.reference;
      upsertTransaction({
        ...payout,
        reference,
        voucherId: String(data.voucherId ?? ""),
        voucherNumber: String(data.voucherNumber ?? ""),
        isPostedToLedger: true,
      });
      setPayOpen(false);
      setPayDone(`Posted ${reference}: ${input.counterparty.trim()} paid back for ${chosen.map((c) => c.ticket.reference).join(", ")}.`);
    } catch {
      setPayError("The payout wasn't posted: the server couldn't be reached. Try again when you are back online.");
    } finally {
      setPayBusy(false);
    }
  };

  const showReimburse =
    mode === "edit" && input.status === "Posted" && paidBy === "staff" && (thisOutstanding > 0 || paidBack.length > 0 || !!payDone);

  const panelProps: StaffTicketPanelProps = {
    locked,
    paidBy,
    method: input.paymentMethod,
    methods: TICKET_PAYMENT_METHODS,
    onMethodChange: input.setPaymentMethod,
    paidFromCode,
    paidFromOptions: paidFromOpts,
    onPaidFromChange: (code) => input.updateDetail("paidFromAccountCode", code),
    hasMoney,
    billable: !/^no\b/i.test(details.billableToClient ?? "Yes"),
    customerId: details.customerId ?? "",
    customerName: details.client ?? "",
    customers,
    onCustomerChange,
    olderJobName: details.jobRef?.trim() ?? "",
    billedOn: ticketBilledOn(details),
    approval: {
      awaiting: actions.awaitingApproval,
      submittedBy: details.submittedBy ?? "",
      submittedAt: details.submittedAt ?? "",
      approvedBy: details.approvedBy ?? "",
      approvedAt: details.approvedAt ?? "",
    },
  };
  const reimburseProps: ReimbursePanelProps | null = showReimburse
      ? {
          staffName: input.counterparty.trim(),
          thisTicketOutstandingNgn: thisOutstanding,
          paidBack,
          claims,
          open: payOpen,
          onOpen: openPay,
          picked,
          onTogglePicked: togglePicked,
          payFromCode,
          payFromOptions: paidFromOpts,
          onPayFromChange: setPayFromCode,
          date: payDate,
          onDateChange: setPayDate,
          busy: payBusy,
          error: payError,
          done: payDone,
          onPay: () => void pay(),
        }
      : null;

  const saveIssues = (status: string) =>
    ticketSaveIssues({
      status,
      staffName: input.counterparty,
      details,
      paymentMethod: input.paymentMethod,
      lines: input.lineItems,
      chart,
      paidFromOptions: paidFromOpts,
    });

  const voidBlocker = () => {
    const all = loadTransactions();
    const saved = all.find((t) => t.id === input.recordId);
    return saved ? ticketVoidBlocker(saved, all) : null;
  };

  const prepareSave = async (rec: TransactionRecord, action?: TicketSaveAction): Promise<PreparedTicketSave> => {
    // Only a card or petty-cash ticket keeps the account it was paid from.
    const cleaned = (d: Readonly<Record<string, string>>) => {
      if (ticketPaidBy(rec.paymentMethod) !== "staff") return { ...d };
      const { paidFromAccountCode: _p, ...rest } = d;
      return rest;
    };
    const base: TransactionRecord = { ...rec, details: cleaned(rec.details ?? {}) };
    const timeOnly = !ticketHasMoneyLines(base.lineItems);
    const timeNote = timeOnly && action !== "submit" && base.status === "Posted"
      ? " Time only, so nothing posts to the books: the hours wait to be billed on an invoice."
      : "";
    if (action === "submit") {
      return {
        record: { ...base, status: "Pending", details: submittedDetails(base.details ?? {}, me, new Date().toISOString()) },
        note: " It is waiting for a manager to approve it, and posts nothing until then.",
      };
    }
    if (action === "send-back") {
      return { record: { ...base, status: "Draft", details: sentBackDetails(base.details ?? {}) } };
    }
    if (action === "approve") {
      try {
        const res = await fetch("/api/staff-tickets/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ record: { ...base, status: "Pending" } }),
        });
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok || !data || typeof data.approvedAt !== "string") {
          const why = data && typeof data.message === "string" ? data.message : `HTTP ${res.status}`;
          return { error: `This ticket wasn't approved: ${why}` };
        }
        const approval = {
          approvedBy: String(data.approvedBy ?? ""),
          approvedById: String(data.approvedById ?? ""),
          approvedAt: data.approvedAt,
        };
        return {
          record: { ...base, status: "Posted", details: approvedTicketDetails(base.details ?? {}, approval) },
          note: ` Approved by ${approval.approvedBy}.${timeNote}`,
        };
      } catch {
        return { error: "This ticket wasn't approved: the server couldn't be reached. Try again when you are back online." };
      }
    }
    return { record: base, note: timeNote };
  };

  return {
    actions,
    totalLabel: ticketTotalLabel(paidBy, hasMoney),
    panelProps,
    reimburseProps,
    saveIssues,
    voidBlocker,
    prepareSave,
  };
}
