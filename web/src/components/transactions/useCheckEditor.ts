"use client";

/**
 * Everything the transaction editor needs for a cheque or direct payout (blueprint flag
 * `checkPayment`), kept out of the shared editor: how it was paid, the bank or cash account it
 * left from, the cheque leaf on that bank, a transfer reference, bank charges, the book balance
 * after it, and the payee's unpaid bills. Rules: check-rules.ts. Saved records, balances and
 * bills come from browser storage, so they are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import { openDocumentsForParty, postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import { bookBalance } from "@/components/transactions/payment-run-rules";
import { payFromOptions, suggestPayFrom } from "@/components/transactions/supplier-payment-rules";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { isPurchaseLineAccount } from "@/components/transactions/purchase-order-rules";
import {
  CHECK_METHODS,
  balanceAfterPayment,
  checkMethodOf,
  checkMoney,
  checkSavedDetails,
  checkSaveIssue,
  duplicateChequeLeaf,
  isChequeMethod,
  isTransferMethod,
  leafFromMethod,
  nextChequeLeaf,
  openBillsNote,
  overdraws,
  type CheckMoney,
  type OpenBillsNote,
} from "@/components/transactions/check-rules";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";
import type { PostingChartAccount } from "@/lib/posting-rules";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly locked: boolean;
  readonly date: string;
  readonly counterparty: string;
  readonly paymentMethod: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  readonly totals: { readonly grandTotal: number; readonly whtAmount: number };
  /** Bumped after a save, so balances and cheque leaves are read again. */
  readonly refreshKey?: unknown;
  readonly updateDetail: (key: string, value: string) => void;
  readonly setPaymentMethod: (method: string) => void;
}

export interface CheckPaymentPanelProps {
  readonly locked: boolean;
  readonly method: string;
  readonly methods: readonly string[];
  readonly onMethodChange: (method: string) => void;
  readonly payFromCode: string;
  readonly payFromOptions: readonly DepositAccountOption[];
  /** An older cheque's bank, saved as a name only. */
  readonly legacyBankLabel?: string;
  readonly onPayFromChange: (code: string) => void;
  readonly isCheque: boolean;
  readonly isTransfer: boolean;
  readonly chequeNumber: string;
  readonly onChequeNumberChange: (value: string) => void;
  readonly suggestedLeaf: string | null;
  readonly duplicateLeafRef: string | null;
  readonly bankReference: string;
  readonly onBankReferenceChange: (value: string) => void;
  readonly bankCharges: number;
  readonly onBankChargesChange: (value: number) => void;
  readonly money: CheckMoney;
  readonly bookBalance: number | null;
  readonly balanceAfter: number | null;
  readonly overdrawn: boolean;
  readonly openBills: OpenBillsNote | null;
  readonly payee: string;
}

export interface CheckEditor {
  readonly money: CheckMoney;
  readonly panelProps: CheckPaymentPanelProps;
  readonly saveIssue: (status: string) => string | null;
  readonly savedDetails: (details: Readonly<Record<string, string>>) => Record<string, string>;
}

const num = (v: string | undefined) => {
  const n = Number(v ?? "");
  return Number.isFinite(n) ? n : 0;
};

export function useCheckEditor(input: Input): CheckEditor {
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

  // How it was paid: one of today's ways (an older "Zenith Cheque #004108" reads as a cheque).
  const method = checkMethodOf(input.paymentMethod);
  const options = useMemo(() => (enabled ? payFromOptions(input.chart) : []), [enabled, input.chart]);
  const payFromCode = details.payFromAccountCode ?? "";

  // A new cheque: the plain method name, and a bank that suits it.
  useEffect(() => {
    if (!enabled || mode !== "create") return;
    if (input.paymentMethod !== method) input.setPaymentMethod(method);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, input.paymentMethod]);
  useEffect(() => {
    if (!enabled || mode !== "create" || payFromCode || options.length === 0) return;
    const code = suggestPayFrom(method, options);
    if (code) input.updateDetail("payFromAccountCode", code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, payFromCode, options]);
  const onMethodChange = (next: string) => {
    input.setPaymentMethod(next);
    const code = suggestPayFrom(next, options, payFromCode);
    if (code && code !== payFromCode) input.updateDetail("payFromAccountCode", code);
  };

  const chequeNumber = details.chequeNumber ?? (mode === "edit" ? leafFromMethod(input.paymentMethod) : "");
  const bankCharges = num(details.bankChargesNgn);
  const money = useMemo(() => checkMoney(input.totals, bankCharges), [input.totals, bankCharges]);

  const balance = useMemo(() => {
    if (!enabled || !mounted || !payFromCode) return null;
    return bookBalance(postedLedgerMovements(input.recordId), payFromCode, input.date || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mounted, payFromCode, input.recordId, input.date, records]);

  const duplicate = useMemo(
    () => (isChequeMethod(method) ? duplicateChequeLeaf(records, payFromCode, chequeNumber, input.recordId) : null),
    [records, method, payFromCode, chequeNumber, input.recordId],
  );
  const suggestedLeaf = useMemo(
    () => (isChequeMethod(method) && !input.locked ? nextChequeLeaf(records, payFromCode, input.recordId) : null),
    [records, method, payFromCode, input.recordId, input.locked],
  );

  const openBills = useMemo(() => {
    if (!enabled || !mounted || input.locked) return null;
    return openBillsNote(input.counterparty, openDocumentsForParty(input.counterparty, "payable", input.recordId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mounted, input.counterparty, input.recordId, input.locked, records]);

  const purchaseCodes = useMemo(
    () => (input.chart.length > 0 ? new Set(input.chart.filter(isPurchaseLineAccount).map((a) => a.code)) : null),
    [input.chart],
  );

  return {
    money,
    panelProps: {
      locked: input.locked,
      method,
      methods: CHECK_METHODS,
      onMethodChange,
      payFromCode,
      payFromOptions: options,
      legacyBankLabel: details.bankAccount,
      onPayFromChange: (code) => input.updateDetail("payFromAccountCode", code),
      isCheque: isChequeMethod(method),
      isTransfer: isTransferMethod(method),
      chequeNumber,
      onChequeNumberChange: (v) => input.updateDetail("chequeNumber", v),
      suggestedLeaf: suggestedLeaf && suggestedLeaf !== chequeNumber ? suggestedLeaf : null,
      duplicateLeafRef: duplicate?.reference ?? null,
      bankReference: details.bankReference ?? "",
      onBankReferenceChange: (v) => input.updateDetail("bankReference", v),
      bankCharges,
      onBankChargesChange: (v) => input.updateDetail("bankChargesNgn", v > 0 ? String(v) : ""),
      money,
      bookBalance: balance,
      balanceAfter: balanceAfterPayment(balance, money.fromBankNgn),
      overdrawn: overdraws(balance, money.fromBankNgn),
      openBills,
      payee: input.counterparty.trim(),
    },
    saveIssue: (status) =>
      checkSaveIssue({
        status,
        method,
        payFromCode,
        payFromRequired: options.length > 0,
        payFromOptions: options,
        chequeNumber,
        duplicateLeaf: duplicate,
        lines: input.lineItems,
        purchaseAccountCodes: purchaseCodes,
      }),
    savedDetails: (d) => checkSavedDetails(chequeNumber && !d.chequeNumber ? { ...d, chequeNumber } : d, method, options),
  };
}
