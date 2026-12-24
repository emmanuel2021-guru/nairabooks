"use client";

/**
 * The single payslip (blueprint flag `payslipFromStaff`), kept out of the shared editor: picking a
 * staff member loads their pay, PAYE follows the pay until someone types their own figure, typed
 * pay is never replaced without asking, and approval, copying, what is owed and emailing. Rules:
 * payslip-rules.ts. Saved records and the signed-in member are read after mount only.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { employeePay } from "@/components/admin/employee-rules";
import { payslipRuleDetails, withPayslipRules } from "@/components/admin/payroll-rules";
import {
  payrollActions,
  payslipKind,
  periodKey,
  periodOptions,
  type PaidStaff,
  type PayrollActions,
} from "@/components/transactions/payroll-batch-rules";
import {
  preparePayrollSave,
  useSessionMember,
  type PayrollSaveAction,
  type PreparedPayrollSave,
} from "@/components/transactions/payroll-approval";
import {
  blankPay,
  copiedPayslip,
  hasTypedPay,
  isNewStylePayslip,
  keepTypedPay,
  loadedPay,
  payCycleLabel,
  payeGap,
  payslipDue,
  payslipLoadKey,
  payslipPaye,
  payslipSaveIssues,
  previousPayslip,
  upgradedDraft,
  withPeriod,
  type PayeGap,
  type PayslipDue,
} from "@/components/transactions/payslip-rules";
import { payFromOptions, suggestPayFrom } from "@/components/transactions/supplier-payment-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { computePayslip, payslipProblem, type Payslip, type PostingChartAccount } from "@/lib/posting-rules";

type Details = Readonly<Record<string, string>>;

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly employeeName: string;
  readonly employee: AdminRecord | null;
  readonly paymentMethod: string;
  readonly memo: string;
  readonly details: Details;
  readonly chart: readonly PostingChartAccount[];
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so saved records are read again. */
  readonly refreshKey?: unknown;
  readonly setMemo: (memo: string) => void;
  readonly setPaymentMethod: (method: string) => void;
  readonly setDetails: (update: (details: Details) => Details) => void;
}

export interface PayslipPanelProps {
  readonly locked: boolean;
  readonly kind: PaidStaff["kind"];
  readonly cycle: string;
  readonly onCycleChange: (cycle: string) => void;
  /** A cycle picked that would replace typed pay, waiting for a yes or no. */
  readonly pendingCycle: string | null;
  readonly onPendingCycle: (change: boolean) => void;
  readonly period: string;
  readonly periods: readonly string[];
  readonly onPeriodChange: (period: string) => void;
  readonly paymentMethod: string;
  readonly onPaymentMethodChange: (method: string) => void;
  readonly payFromCode: string;
  readonly banks: readonly { readonly code: string; readonly label: string }[];
  readonly details: Details;
  /** A pay box or one-off amount was typed. */
  readonly onPayTyped: (changes: Record<string, string>) => void;
  readonly onDetail: (key: string, value: string) => void;
  readonly slip: Payslip;
  readonly payeGap: PayeGap | null;
  readonly payeTyped: boolean;
  readonly onPayeTyped: (value: number) => void;
  readonly onPayeAuto: () => void;
  readonly problem: string | null;
  readonly employee: { readonly id: string; readonly name: string } | null;
  /** The picked person has no pay in Admin. */
  readonly noPayInAdmin: boolean;
  /** Typed pay is on the slip and someone else has been picked since. */
  readonly askWhosePay: boolean;
  readonly onUseTheirPay: () => void;
  readonly onKeepTyped: () => void;
  readonly previousReference: string | null;
  readonly onCopyPrevious: () => void;
  readonly copyNote: string | null;
  readonly due: readonly PayslipDue[];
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

export interface PayslipEditor {
  readonly actions: PayrollActions;
  readonly slip: Payslip;
  readonly panelProps: PayslipPanelProps;
  /** Where the payslip would be emailed; blank when Admin has no address. */
  readonly employeeEmail: string;
  /** Said in the accounting preview when nothing can post yet. */
  readonly previewNote: string;
  readonly saveIssues: (status: string) => string[];
  readonly prepareSave: (record: TransactionRecord, action?: PayrollSaveAction) => Promise<PreparedPayrollSave>;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function usePayslipEditor(input: Input): PayslipEditor {
  const { enabled, mode, employee, details, chart, setDetails } = input;
  const actions = payrollActions(mode, { typeId: "payroll-entry", status: input.status, details });
  const { locked } = actions;
  const editable = enabled && !locked;
  const ready = editable && isNewStylePayslip(details);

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
  const me = useSessionMember(enabled);

  const banks = useMemo(() => (enabled ? payFromOptions(chart) : []), [enabled, chart]);
  const ruleDetails = useMemo(() => (editable ? payslipRuleDetails(input.adminRecords) : {}), [editable, input.adminRecords]);

  // The account it is paid from and today's Payroll Defaults, on a payslip still being filled in.
  useEffect(() => {
    if (!editable) return;
    setDetails((d) => {
      // An older draft waits for the staff list, so its pay stays with the person it names.
      if (!isNewStylePayslip(d) && input.adminRecords.length === 0) return d;
      const base = isNewStylePayslip(d) ? d : upgradedDraft(d, input.date, employee);
      const next = withPayslipRules(base, ruleDetails);
      const bank = suggestPayFrom(input.paymentMethod, banks, d.payFromAccountCode);
      if (bank) next.payFromAccountCode = bank;
      return sameJson(next, d) ? d : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, banks, ruleDetails, input.paymentMethod, input.recordId]);

  // The picked person's pay loads, unless someone has typed on the payslip: then the page asks.
  // When the name no longer matches anyone, pay that was loaded for the last person goes.
  const lastEmployee = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const had = lastEmployee.current;
    lastEmployee.current = employee?.id ?? null;
    setDetails((d) => {
      if (!employee) return had && !hasTypedPay(d) ? { ...d, ...blankPay() } : d;
      if (d.payLoadedFor === payslipLoadKey(employee, d) || hasTypedPay(d)) return d;
      return { ...d, ...loadedPay(employee, d) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, employee?.id, details.payFrequency, details.payLoadedFor, input.recordId]);

  const gap = ready ? payeGap(details, employee) : null;
  useEffect(() => {
    if (!ready) return;
    setDetails((d) => {
      if (d.payeAuto !== "true") return d;
      const paye = payeGap(d, employee) ? "" : String(payslipPaye(d, employee));
      return d.payeTax === paye ? d : { ...d, payeTax: paye };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, employee, details]);

  const [pendingCycle, setPendingCycle] = useState<string | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  useEffect(() => {
    setPendingCycle(null);
    setCopyNote(null);
  }, [input.recordId, employee?.id]);

  const changeCycle = (cycle: string) => {
    setPendingCycle(null);
    setCopyNote(null);
    setDetails((d) => {
      const next = withPeriod(d, { payFrequency: cycle });
      return { ...next, ...(employee ? loadedPay(employee, next) : blankPay()) };
    });
  };

  const kind = payslipKind(details.payFrequency);
  const period = periodKey(details.payPeriod) ?? (locked ? input.date.slice(0, 7) : "");
  const slip = useMemo(() => computePayslip(details), [details]);
  const problem = slip.gross > 0 || slip.unpaidDays > 0 ? payslipProblem(details) : null;
  const noPay = employee !== null && employeePay(employee.details ?? {}).gross <= 0;
  const previous = useMemo(
    () =>
      ready && employee
        ? previousPayslip(records, { id: input.recordId, employeeId: employee.id, name: employee.name, payFrequency: details.payFrequency })
        : undefined,
    [ready, employee, records, input.recordId, details.payFrequency],
  );

  // An older payslip has no tax state or pension provider on it: the staff record's are shown.
  const due = useMemo(() => {
    if (!enabled || input.status === "Voided" || slip.gross <= 0 || problem) return [];
    return payslipDue(
      {
        ...details,
        taxState: details.taxState || (employee?.details?.lirsTaxState ?? ""),
        pfaName: details.pfaName || (employee?.details?.pfaName ?? ""),
      },
      input.date,
    );
  }, [enabled, input.status, input.date, details, employee, slip.gross, problem]);

  const panelProps: PayslipPanelProps = {
    locked,
    kind,
    cycle: payCycleLabel(details.payFrequency),
    onCycleChange: (cycle) => {
      if (cycle === payCycleLabel(details.payFrequency)) setPendingCycle(null);
      else if (hasTypedPay(details)) setPendingCycle(cycle);
      else changeCycle(cycle);
    },
    pendingCycle,
    onPendingCycle: (change) => (change && pendingCycle ? changeCycle(pendingCycle) : setPendingCycle(null)),
    period,
    periods: periodOptions(input.today, period),
    onPeriodChange: (payPeriod) => setDetails((d) => withPeriod(d, { payPeriod })),
    paymentMethod: input.paymentMethod,
    onPaymentMethodChange: input.setPaymentMethod,
    payFromCode: details.payFromAccountCode ?? "",
    banks,
    details,
    onPayTyped: (changes) => setDetails((d) => ({ ...d, ...changes, payTyped: "true" })),
    onDetail: (key, value) => setDetails((d) => ({ ...d, [key]: value })),
    slip,
    payeGap: gap,
    payeTyped: details.payeAuto !== "true",
    onPayeTyped: (value) => setDetails((d) => ({ ...d, payeTax: String(value), payeAuto: "false" })),
    onPayeAuto: () => setDetails((d) => ({ ...d, payeAuto: "true" })),
    problem,
    employee: employee ? { id: employee.id, name: employee.name } : null,
    noPayInAdmin: ready && noPay,
    askWhosePay: ready && employee !== null && details.payLoadedFor !== payslipLoadKey(employee, details) && hasTypedPay(details),
    onUseTheirPay: () => employee && setDetails((d) => ({ ...d, ...loadedPay(employee, d) })),
    onKeepTyped: () => employee && setDetails((d) => keepTypedPay(d, employee)),
    previousReference: previous?.reference ?? null,
    onCopyPrevious: () => {
      if (!previous || !employee) return;
      setDetails((d) => copiedPayslip(previous, employee, d));
      setCopyNote(
        kind === "bonus"
          ? `Copied the bonus from ${previous.reference}. Check the amount before you post it.`
          : `Copied ${previous.reference} at ${noPay ? "the pay on that payslip" : "today's pay"}. Loan repayments and other deductions carried on; bonuses, overtime and unpaid days did not.`,
      );
    },
    copyNote,
    due,
    memo: input.memo,
    onMemoChange: input.setMemo,
    approval: {
      awaiting: actions.awaitingApproval,
      submittedBy: details.submittedBy ?? "",
      submittedAt: details.submittedAt ?? "",
      approvedBy: details.approvedBy ?? "",
      approvedAt: details.approvedAt ?? "",
    },
  };

  return {
    actions,
    slip,
    panelProps,
    employeeEmail: employee?.details?.email?.trim() ?? "",
    previewNote: problem ?? (kind === "bonus" ? "Nothing to post yet: enter the bonus." : "Nothing to post yet: pick a staff member and enter their pay."),
    saveIssues: (status) =>
      // Payslips already posted are only ever voided.
      ready
        ? payslipSaveIssues({
            recordId: input.recordId,
            status,
            date: input.date,
            employeeName: input.employeeName,
            employeeId: employee?.id,
            employee,
            details,
            bankCodes: banks.map((b) => b.code),
            transactions: loadTransactions(),
          })
        : [],
    prepareSave: (record, action) => preparePayrollSave({ record, action, me, locked, noun: "payslip" }),
  };
}
