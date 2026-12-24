"use client";

/**
 * Everything the transaction editor needs for a supplier payment (blueprint flag
 * `supplierPayment`), kept out of the shared editor: the bank or cash account it was paid from,
 * bank charges, paying the oldest bills first, advances (paid before a bill, and used later),
 * overpayments, the supplier's balance before and after, possible duplicates, WHT withheld
 * (certificate and the month's schedule), the remittance advice and approval above a limit.
 * Rules: supplier-payment-rules.ts. Saved records and balances are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { livePartyBalance } from "@/components/admin/party-balances";
import type { OpenDocument } from "@/components/reports/ledger-report-rows";
import { postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { bookBalance } from "@/components/transactions/payment-run-rules";
import { downloadTextFile } from "@/components/transactions/payment-run-actions";
import { requestPaymentApproval } from "@/components/transactions/supplier-payment-actions";
import {
  PAYMENT_METHODS,
  addToAdvance,
  advanceHeld,
  advanceVoidBlocker,
  allocatePayment,
  approvedDetails,
  awaitingApprovalDetails,
  moveOldBalanceExtraToAdvance,
  moveOverpaymentToAdvance,
  oldBalanceExtra,
  overpaidBills,
  payFromOptions,
  paymentMoney,
  paymentSaveIssue,
  possibleDuplicates,
  remittanceShareText,
  suggestPayFrom,
  supplierBalanceAfter,
  supplierPaymentActions,
  whatsAppRemittanceUrl,
  whtAlreadyDeducted,
  whtRemitDueDate,
  whtScheduleCsv,
  whtScheduleRows,
  whtScheduleTotal,
  isBillLine,
  type PaymentMoney,
  type PossibleDuplicate,
  type WhtScheduleRow,
} from "@/components/transactions/supplier-payment-rules";
import type { Overpayment, DepositAccountOption } from "@/components/transactions/receipt-rules";
import type { PostingChartAccount } from "@/lib/posting-rules";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly reference: string;
  readonly status: string;
  readonly date: string;
  readonly counterparty: string;
  readonly pickedParty: AdminRecord | null;
  readonly adminRecords: readonly AdminRecord[];
  readonly paymentMethod: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  readonly totals: { readonly grandTotal: number; readonly vatAmount: number; readonly whtAmount: number };
  readonly whtRatePct: number;
  readonly openBills: readonly OpenDocument[];
  readonly companyName: string;
  /** Bumped after a save, so balances are read again. */
  readonly refreshKey?: unknown;
  /** What the supplier receives for these lines, by the ledger's own rules. */
  readonly paidFor: (lines: readonly TransactionLineItem[]) => number;
  readonly updateDetail: (key: string, value: string) => void;
  readonly setPaymentMethod: (method: string) => void;
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => TransactionLineItem[]) => void;
}

export interface PreparedPaymentSave {
  readonly record?: TransactionRecord;
  readonly note?: string;
  readonly error?: string;
}

export interface SupplierPaymentPanelProps {
  readonly locked: boolean;
  readonly method: string;
  readonly methods: readonly string[];
  readonly payFromCode: string;
  readonly payFromOptions: readonly DepositAccountOption[];
  readonly legacyBankLabel?: string;
  readonly bankBalance: number | null;
  readonly onMethodChange: (method: string) => void;
  readonly onPayFromChange: (code: string) => void;
  readonly money: PaymentMoney;
  readonly amountToPay: number | null;
  readonly canAllocate: boolean;
  readonly onAmountToPayChange: (value: number | null) => void;
  readonly onAllocate: () => void;
  readonly bankCharges: number;
  readonly onBankChargesChange: (value: number) => void;
  readonly advanceAvailable: number;
  readonly advanceUsed: number;
  readonly onAdvanceUsedChange: (value: number) => void;
  readonly supplierName: string;
  readonly isRegisteredSupplier: boolean;
  readonly balanceBefore: number | null;
  readonly balanceAfter: number | null;
  readonly duplicates: readonly PossibleDuplicate[];
  readonly whtAlreadyDeductedOn: readonly string[];
  readonly approvalNote: string | null;
}

export interface WhtSchedulePanelProps {
  readonly month: string;
  readonly rows: readonly WhtScheduleRow[];
  readonly totalNgn: number;
  readonly dueDate: string;
  readonly thisPaymentWhtNgn: number;
  readonly certificateHref: string | null;
  readonly onDownload: () => void;
}

export interface SupplierPaymentCanvasProps {
  readonly supplierMode: true;
  readonly overpayments: readonly Overpayment[];
  readonly onKeepExtraAsAdvance: (over: Overpayment) => void;
  readonly onAddAdvance: () => void;
  readonly canAddAdvance: boolean;
  readonly oldBalanceExtraNgn: number;
  readonly owedOutsideBillsNgn: number | null;
  readonly onMoveOldExtraToAdvance: () => void;
}

export interface SupplierPaymentEditor {
  readonly actions: ReturnType<typeof supplierPaymentActions>;
  readonly money: PaymentMoney;
  readonly panelProps: SupplierPaymentPanelProps;
  readonly canvasProps: SupplierPaymentCanvasProps;
  readonly whtProps: WhtSchedulePanelProps;
  readonly remittanceWhatsAppUrl: string | null;
  readonly supplierEmail: string;
  readonly saveIssue: (status: string) => string | null;
  readonly voidBlocker: () => string | null;
  /** Posting asks the server first (approval limit): posted, or saved waiting for approval. */
  readonly prepareSave: (record: TransactionRecord) => Promise<PreparedPaymentSave>;
  /** Details as saved: empty boxes left out. */
  readonly savedDetails: (details: Readonly<Record<string, string>>) => Record<string, string>;
}

const num = (v: string | undefined) => {
  const n = Number(v ?? "");
  return Number.isFinite(n) ? n : 0;
};

export function useSupplierPaymentEditor(input: Input): SupplierPaymentEditor {
  const { enabled, mode, details } = input;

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

  // Who prepared it: the signed-in member, stamped on a new payment (for approval).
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

  // Where the money left from: the company's own bank and cash accounts.
  const options = useMemo(() => (enabled ? payFromOptions(input.chart) : []), [enabled, input.chart]);
  const payFromCode = details.payFromAccountCode ?? "";
  useEffect(() => {
    if (!enabled || mode !== "create" || payFromCode || options.length === 0) return;
    const code = suggestPayFrom(input.paymentMethod, options);
    if (code) input.updateDetail("payFromAccountCode", code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, payFromCode, options]);
  const onMethodChange = (method: string) => {
    input.setPaymentMethod(method);
    const code = suggestPayFrom(method, options, payFromCode);
    if (code && code !== payFromCode) input.updateDetail("payFromAccountCode", code);
  };
  const bankBalance = useMemo(() => {
    if (!enabled || !mounted || !payFromCode) return null;
    return bookBalance(postedLedgerMovements(input.recordId), payFromCode, input.date || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mounted, payFromCode, input.recordId, input.date, records]);

  // The money.
  const advanceUsed = num(details.advanceAppliedNgn);
  const bankCharges = num(details.bankChargesNgn);
  const money = useMemo(
    () => paymentMoney(input.totals, input.lineItems, advanceUsed, bankCharges),
    [input.totals, input.lineItems, advanceUsed, bankCharges],
  );
  const owedNgn = Math.round((input.totals.grandTotal - input.totals.whtAmount) * 100) / 100;
  const amountToPay = details.amountToPay ? num(details.amountToPay) : null;

  // The supplier: balance, advances held, what is owed outside their open bills.
  const supplier = input.pickedParty?.module === "vendors" ? input.pickedParty : null;
  const partyRef = supplier ? { id: supplier.id, name: supplier.name } : { name: input.counterparty };
  const others = useMemo(() => records.filter((t) => t.id !== input.recordId), [records, input.recordId]);
  const balanceBefore = useMemo(
    () => (supplier && mounted ? livePartyBalance(supplier, others) : null),
    [supplier, mounted, others],
  );
  const advanceAvailable = useMemo(
    () => (mounted && input.counterparty.trim() ? advanceHeld(others, partyRef) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mounted, others, supplier?.id, input.counterparty],
  );
  const openBillsTotal = input.openBills.reduce((s, d) => s + Math.max(0, d.outstandingNgn), 0);
  const owedOutsideBills = balanceBefore === null ? null : Math.round((balanceBefore - openBillsTotal) * 100) / 100;
  const overpayments = useMemo(() => overpaidBills(input.lineItems, input.openBills), [input.lineItems, input.openBills]);
  const oldExtra = owedOutsideBills === null ? 0 : oldBalanceExtra(input.lineItems, owedOutsideBills);

  const duplicates = useMemo(
    () =>
      enabled && mounted && input.status !== "Voided"
        ? possibleDuplicates(
            {
              id: input.recordId,
              counterparty: input.counterparty,
              counterpartyId: supplier?.id,
              date: input.date,
              lineItems: input.lineItems as TransactionLineItem[],
              amountNgn: input.totals.grandTotal,
            },
            records,
          )
        : [],
    [enabled, mounted, input.status, input.recordId, input.counterparty, supplier?.id, input.date, input.lineItems, input.totals.grandTotal, records],
  );

  // WHT: the month's schedule (every deduction from suppliers) and when it is due.
  const month = (input.date || "").slice(0, 7);
  const vendorsByName = useMemo(
    () => new Map(input.adminRecords.filter((r) => r.module === "vendors").map((r) => [r.name.trim().toLowerCase(), r])),
    [input.adminRecords],
  );
  const tinFor = (name: string, tx: TransactionRecord) =>
    tx.details?.vendorTin?.trim() || vendorsByName.get(name.trim().toLowerCase())?.details?.tinNumber?.trim() || "";
  const scheduleRows = useMemo(
    () => (enabled && mounted && month ? whtScheduleRows(records, month, tinFor) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, mounted, month, records, vendorsByName],
  );

  // Remittance advice.
  const bills = input.lineItems.filter((l) => l.selected !== false && isBillLine(l) && l.unitPriceNgn > 0).map((l) => l.description);
  const remittanceText = remittanceShareText({
    companyName: input.companyName,
    reference: input.reference,
    date: input.date,
    supplier: supplier?.name ?? input.counterparty,
    toSupplierNgn: money.toSupplierNgn,
    bills,
    whtNgn: money.whtNgn,
    advanceNgn: money.advanceNgn,
    bankReference: details.bankReference,
  });
  const remittanceWhatsAppUrl = supplier ? whatsAppRemittanceUrl(supplier.details?.phone1, remittanceText) : null;
  const supplierEmail = supplier?.details?.email?.trim() ?? "";

  const actions = supplierPaymentActions(mode, { typeId: "payments", status: input.status, details });
  const locked = enabled && actions.locked;

  const saveIssue = (status: string) =>
    paymentSaveIssue({
      status,
      date: input.date,
      counterparty: input.counterparty,
      isRegisteredSupplier: supplier !== null,
      lines: input.lineItems,
      money,
      owedNgn,
      openBills: input.openBills,
      owedOutsideBills,
      advanceAvailable,
      advanceUsed,
      bankCharges,
      amountToPay,
      payFromRequired: options.length > 0,
      payFromCode,
    });

  const prepareSave = async (record: TransactionRecord): Promise<PreparedPaymentSave> => {
    if (record.status !== "Posted") return { record };
    const asked = await requestPaymentApproval(record);
    if (asked.kind === "error") return { error: `This payment wasn't posted: ${asked.message}` };
    if (asked.kind === "needs-approval") {
      if (actions.awaitingApproval) return { error: asked.message };
      return {
        record: { ...record, status: "Pending", details: awaitingApprovalDetails(record.details ?? {}) },
        note: ` ${asked.message}`,
      };
    }
    const selfNote = asked.approval.selfApproved ? "" : ` Approved by ${asked.approval.approvedBy}.`;
    return { record: { ...record, details: approvedDetails(record.details ?? {}, asked.approval) }, note: selfNote };
  };

  const savedDetails = (d: Readonly<Record<string, string>>) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(d)) if (v !== "" && v !== "0") out[k] = v;
    // A payment-voucher label for the account, so a printout names it without the chart.
    const picked = options.find((o) => o.code === out.payFromAccountCode);
    if (picked) out.payFromAccountLabel = picked.label;
    return out;
  };

  const approvalNote = actions.awaitingApproval
    ? `Waiting for approval${details.preparedBy ? ` (prepared by ${details.preparedBy})` : ""}. Nothing has been posted yet: someone whose approval limit covers ${money.fromBankNgn.toLocaleString("en-NG", { style: "currency", currency: "NGN" })} can approve and post it.`
    : details.approvedBy && mode === "edit"
      ? `Approved by ${details.approvedBy}${details.approvedAt ? ` on ${details.approvedAt.slice(0, 10)}` : ""}.`
      : null;

  return {
    actions,
    money,
    panelProps: {
      locked,
      method: input.paymentMethod,
      methods: PAYMENT_METHODS.map((m) => m.value),
      payFromCode,
      payFromOptions: options,
      legacyBankLabel: !payFromCode && mode === "edit" ? details.payingBank : undefined,
      bankBalance,
      onMethodChange,
      onPayFromChange: (code) => input.updateDetail("payFromAccountCode", code),
      money,
      amountToPay,
      canAllocate: amountToPay !== null && amountToPay > 0 && input.openBills.length > 0,
      onAmountToPayChange: (v) => input.updateDetail("amountToPay", v === null ? "" : String(v)),
      onAllocate: () => {
        if (amountToPay === null) return;
        input.setLines((lines) =>
          allocatePayment({
            amountToPay,
            whtRatePct: input.whtRatePct,
            openBills: input.openBills,
            lines,
            paidFor: input.paidFor,
          }),
        );
      },
      bankCharges,
      onBankChargesChange: (v) => input.updateDetail("bankChargesNgn", v > 0 ? String(v) : ""),
      advanceAvailable,
      advanceUsed,
      onAdvanceUsedChange: (v) => input.updateDetail("advanceAppliedNgn", v > 0 ? String(v) : ""),
      supplierName: supplier?.name ?? input.counterparty.trim(),
      isRegisteredSupplier: supplier !== null,
      balanceBefore,
      balanceAfter: balanceBefore === null ? null : supplierBalanceAfter(balanceBefore, money),
      duplicates,
      whtAlreadyDeductedOn: whtAlreadyDeducted(input.lineItems, input.whtRatePct),
      approvalNote,
    },
    canvasProps: {
      supplierMode: true,
      overpayments,
      onKeepExtraAsAdvance: (o) => input.setLines((lines) => moveOverpaymentToAdvance(lines, o)),
      onAddAdvance: () => input.setLines((lines) => addToAdvance(lines, 0)),
      canAddAdvance: supplier !== null,
      oldBalanceExtraNgn: oldExtra,
      owedOutsideBillsNgn: owedOutsideBills,
      onMoveOldExtraToAdvance: () => input.setLines((lines) => moveOldBalanceExtraToAdvance(lines, oldExtra)),
    },
    whtProps: {
      month,
      rows: scheduleRows,
      totalNgn: whtScheduleTotal(scheduleRows),
      dueDate: month ? whtRemitDueDate(`${month}-01`) : "",
      thisPaymentWhtNgn: money.whtNgn,
      certificateHref:
        mode === "edit" && money.whtNgn > 0 && input.status !== "Draft" && input.status !== "Voided" && !actions.awaitingApproval
          ? `/transactions/payments/${encodeURIComponent(input.recordId)}/print?doc=wht-certificate`
          : null,
      onDownload: () => downloadTextFile(`wht-schedule-${month}.csv`, whtScheduleCsv(scheduleRows)),
    },
    remittanceWhatsAppUrl,
    supplierEmail,
    saveIssue,
    voidBlocker: () =>
      advanceVoidBlocker(
        { id: input.recordId, typeId: "payments", counterparty: input.counterparty, counterpartyId: supplier?.id, lineItems: input.lineItems } as TransactionRecord,
        records,
      ),
    prepareSave,
    savedDetails,
  };
}
