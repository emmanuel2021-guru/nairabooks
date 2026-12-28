"use client";

/**
 * Everything the transaction editor needs to pay staff in a batch (blueprint flag
 * `payrollBatch`), kept out of the shared editor: the month, the bank, ticking staff, one-off
 * changes, copying the last batch, approval, the bank file and what is owed afterwards. Rules:
 * payroll-batch-rules.ts. Saved records and the signed-in member are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { payslipRuleDetails, withPayslipRules } from "@/components/admin/payroll-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { TRANSACTIONS_STORE_EVENT, loadTransactions } from "@/components/transactions/transactions-store";
import { payFromOptions, suggestPayFrom } from "@/components/transactions/supplier-payment-rules";
import {
  preparePayrollSave,
  useSessionMember,
  type PayrollSaveAction,
  type PreparedPayrollSave,
} from "@/components/transactions/payroll-approval";
import { downloadTextFile } from "@/components/transactions/payment-run-actions";
import {
  NO_CHANGES,
  batchName,
  changesOf,
  copiedLines,
  paidStaff,
  payRates,
  payTypeOf,
  payrollActions,
  payrollBankCsv,
  payrollSaveIssues,
  periodKey,
  periodOptions,
  previousBatch,
  refreshedLines,
  remittancesCsv,
  remittancesDue,
  staffChoices,
  staffLine,
  weekdaysInMonth,
  type PayChanges,
  type PayType,
  type PayrollActions,
  type RemittanceDue,
  type StaffChoice,
} from "@/components/transactions/payroll-batch-rules";
import { payrollTotals, staffPayLines, type PayrollTotals } from "@/lib/payroll-batch-posting";
import type { PostingChartAccount } from "@/lib/posting-rules";

export type { PayrollSaveAction, PreparedPayrollSave };

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly reference: string;
  readonly status: string;
  readonly date: string;
  readonly today: string;
  readonly name: string;
  readonly paymentMethod: string;
  readonly memo: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  readonly adminRecords: readonly AdminRecord[];
  /** Bumped after a save, so saved records are read again. */
  readonly refreshKey?: unknown;
  readonly setName: (name: string) => void;
  readonly setMemo: (memo: string) => void;
  readonly setPaymentMethod: (method: string) => void;
  readonly setDetails: (update: (details: Readonly<Record<string, string>>) => Readonly<Record<string, string>>) => void;
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => readonly TransactionLineItem[]) => void;
}

export interface PayrollBatchPanelProps {
  readonly locked: boolean;
  readonly status: string;
  readonly period: string;
  readonly periods: readonly string[];
  readonly onPeriodChange: (period: string) => void;
  readonly payType: PayType;
  readonly onPayTypeChange: (type: PayType) => void;
  readonly payFromCode: string;
  readonly banks: readonly { readonly code: string; readonly label: string }[];
  readonly onPayFromChange: (code: string) => void;
  readonly workingDays: string;
  readonly onWorkingDaysChange: (days: string) => void;
  readonly memo: string;
  readonly onMemoChange: (memo: string) => void;
  /** Saved records have been read (after mount). */
  readonly loaded: boolean;
  readonly choices: readonly StaffChoice[];
  readonly staff: readonly (TransactionLineItem & { readonly pay: NonNullable<TransactionLineItem["pay"]> })[];
  /** Lines of a batch saved before staff were picked from Admin. */
  readonly olderLines: readonly TransactionLineItem[];
  readonly onToggle: (employeeId: string, on: boolean) => void;
  readonly onToggleAll: (on: boolean) => void;
  readonly onChanges: (employeeId: string, changes: Partial<PayChanges>) => void;
  readonly previousReference: string | null;
  readonly onCopyPrevious: () => void;
  readonly copyNote: string | null;
  readonly remittances: readonly RemittanceDue[];
  readonly onDownloadRemittances: () => void;
  readonly posted: boolean;
  readonly missingBank: readonly string[];
  readonly onDownloadBankFile: () => void;
  readonly approval: {
    readonly awaiting: boolean;
    readonly submittedBy: string;
    readonly submittedAt: string;
    readonly approvedBy: string;
    readonly approvedAt: string;
  };
}

export interface PayrollBatchEditor {
  readonly actions: PayrollActions;
  readonly totals: PayrollTotals;
  /** Built from staff records (older batches list teams with a net amount). */
  readonly hasStaff: boolean;
  readonly panelProps: PayrollBatchPanelProps;
  readonly saveIssues: (status: string) => string[];
  readonly prepareSave: (record: TransactionRecord, action?: PayrollSaveAction) => Promise<PreparedPayrollSave>;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function usePayrollBatchEditor(input: Input): PayrollBatchEditor {
  const { enabled, mode, details, chart } = input;
  const actions = payrollActions(mode, { typeId: "select-for-payroll", status: input.status, details });
  const locked = actions.locked;
  const editable = enabled && !locked;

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

  const payType = payTypeOf(input.paymentMethod);
  const period = periodKey(details.payPeriod) ?? (locked ? input.date.slice(0, 7) : "");
  const banks = useMemo(() => (enabled ? payFromOptions(chart) : []), [enabled, chart]);

  // The month, its working days, the bank and today's Payroll Defaults, on a batch still being filled in.
  const ruleDetails = useMemo(() => (editable ? payslipRuleDetails(input.adminRecords) : {}), [editable, input.adminRecords]);
  useEffect(() => {
    if (!editable) return;
    input.setDetails((d) => {
      const next = withPayslipRules(d, ruleDetails);
      // An older draft may say "October 2026", or nothing: it is for the month it is dated.
      const key = periodKey(d.payPeriod) ?? (d.payPeriod === undefined ? (mode === "create" ? input.today : input.date).slice(0, 7) : "");
      next.payPeriod = key;
      if (d.workingDays === undefined) next.workingDays = String(weekdaysInMonth(key));
      const bank = suggestPayFrom("Bank transfer", banks, d.payFromAccountCode);
      if (bank) next.payFromAccountCode = bank;
      return sameJson(next, d) ? d : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, banks, ruleDetails, details.payPeriod, details.workingDays, input.recordId]);

  // A new batch starts with a name for its month, until someone types their own.
  useEffect(() => {
    if (enabled && mode === "create" && !input.name.trim()) input.setName(batchName(input.today.slice(0, 7), payType));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode]);
  const renameWith = (nextPeriod: string, nextType: PayType) => {
    if (input.name.trim() === batchName(period, payType)) input.setName(batchName(nextPeriod, nextType));
  };

  const settings = useMemo(
    () => ({ payType, rates: payRates(details), workingDays: Number(details.workingDays) || weekdaysInMonth(period) }),
    [payType, details, period],
  );
  const employees = useMemo(
    () => (enabled ? input.adminRecords.filter((r) => r.module === "employees") : []),
    [enabled, input.adminRecords],
  );
  const salaryAccount = useMemo(() => {
    const a = chart.find((x) => x.code === "6110") ?? chart.find((x) => x.category === "EXPENSE" && /salar|payroll|wage/i.test(x.name));
    return a ? `${a.code} ${a.name}` : "6110 Staff Salaries";
  }, [chart]);

  // Pay follows the staff records, the rates and the month until the batch is posted.
  useEffect(() => {
    if (!editable || employees.length === 0) return;
    input.setLines((lines) => {
      const next = refreshedLines(lines, employees, settings);
      return sameJson(next, lines) ? lines : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable, employees, settings, input.lineItems]);

  const paid = useMemo(() => paidStaff(records, input.recordId), [records, input.recordId]);
  const choices = useMemo(
    () => (editable && period ? staffChoices(employees, period, payType, paid) : []),
    [editable, employees, period, payType, paid],
  );
  const staff = staffPayLines(input.lineItems);
  const olderLines = input.lineItems.filter((l) => !l.pay && (l.description.trim() || l.unitPriceNgn > 0));
  const previous = useMemo(
    () => (editable && period ? previousBatch(records, period, payType, input.recordId) : undefined),
    [editable, records, period, payType, input.recordId],
  );
  const [copyNote, setCopyNote] = useState<string | null>(null);

  /** Picking staff replaces the lines of an older draft, which had no staff on them. */
  const setStaff = (update: (lines: readonly TransactionLineItem[]) => readonly TransactionLineItem[]) =>
    input.setLines((lines) => update(lines.filter((l) => l.pay)));
  const add = (lines: readonly TransactionLineItem[], ids: readonly string[]) => {
    const added = choices.filter(
      (c) => !c.blocked && ids.includes(c.employee.id) && !lines.some((l) => l.pay?.employeeId === c.employee.id),
    );
    return [...lines, ...added.map((c) => staffLine(c.employee, NO_CHANGES, settings, salaryAccount))];
  };

  const remittances = useMemo(() => remittancesDue(input.lineItems, input.date), [input.lineItems, input.date]);
  const bankFile = useMemo(
    () => payrollBankCsv({ reference: input.reference, date: input.date, counterparty: input.name, lineItems: input.lineItems }),
    [input.reference, input.date, input.name, input.lineItems],
  );
  const posted = mode === "edit" && input.status !== "Draft" && input.status !== "Voided" && !actions.awaitingApproval;

  const panelProps: PayrollBatchPanelProps = {
    locked,
    status: input.status,
    period,
    periods: periodOptions(input.today, period),
    onPeriodChange: (next) => {
      renameWith(next, payType);
      input.setDetails((d) => ({
        ...d,
        payPeriod: next,
        // Working days typed by hand stay; ones worked out follow the month.
        ...(d.workingDays === undefined || d.workingDays === String(weekdaysInMonth(period))
          ? { workingDays: String(weekdaysInMonth(next)) }
          : {}),
      }));
    },
    payType,
    onPayTypeChange: (type) => {
      renameWith(period, type);
      input.setPaymentMethod(type);
      setCopyNote(null);
      // A loan repayment belongs to the salary: it isn't taken from a bonus unless typed there.
      if (type === "Bonus") {
        setStaff((lines) =>
          lines.map((l) => {
            const employee = employees.find((e) => e.id === l.pay?.employeeId);
            return l.pay && employee
              ? { ...staffLine(employee, { ...changesOf(l.pay), loanRepayment: 0 }, { ...settings, payType: type }, l.accountCode), id: l.id }
              : l;
          }),
        );
      }
    },
    payFromCode: details.payFromAccountCode ?? "",
    banks,
    onPayFromChange: (code) => input.setDetails((d) => ({ ...d, payFromAccountCode: code })),
    workingDays: details.workingDays ?? "",
    onWorkingDaysChange: (days) => input.setDetails((d) => ({ ...d, workingDays: days.replace(/\D/g, "").slice(0, 2) })),
    memo: input.memo,
    onMemoChange: input.setMemo,
    loaded: mounted,
    choices,
    staff,
    olderLines,
    onToggle: (id, on) => setStaff((lines) => (on ? add(lines, [id]) : lines.filter((l) => l.pay?.employeeId !== id))),
    onToggleAll: (on) => setStaff((lines) => (on ? add(lines, choices.map((c) => c.employee.id)) : [])),
    onChanges: (id, changes) =>
      setStaff((lines) =>
        lines.map((l) => {
          const employee = employees.find((e) => e.id === id);
          return l.pay?.employeeId === id && employee
            ? { ...staffLine(employee, { ...changesOf(l.pay), ...changes }, settings, l.accountCode), id: l.id }
            : l;
        }),
      ),
    previousReference: previous?.reference ?? null,
    onCopyPrevious: () => {
      if (!previous) return;
      const copy = copiedLines(previous, choices, settings, salaryAccount);
      setStaff(() => copy.lines);
      setCopyNote(
        `Copied ${copy.lines.length} staff from ${previous.reference} at today's pay.` +
          (payType === "Salary" ? " Loan repayments carried on; bonuses, overtime and unpaid days did not." : "") +
          (copy.leftOut.length > 0 ? ` Left out: ${copy.leftOut.join(", ")}.` : ""),
      );
    },
    copyNote,
    remittances,
    onDownloadRemittances: () => downloadTextFile(`${input.reference}-remittances.csv`, remittancesCsv(remittances)),
    posted,
    missingBank: bankFile.missing,
    onDownloadBankFile: () => downloadTextFile(`${input.reference}-bank-file.csv`, bankFile.csv),
    approval: {
      awaiting: actions.awaitingApproval,
      submittedBy: details.submittedBy ?? "",
      submittedAt: details.submittedAt ?? "",
      approvedBy: details.approvedBy ?? "",
      approvedAt: details.approvedAt ?? "",
    },
  };

  const saveIssues = (status: string) =>
    payrollSaveIssues({
      id: input.recordId,
      status,
      name: input.name,
      details,
      payType,
      lineItems: input.lineItems,
      bankCodes: banks.map((b) => b.code),
      transactions: loadTransactions(),
    });

  const prepareSave = async (rec: TransactionRecord, action?: PayrollSaveAction): Promise<PreparedPayrollSave> => {
    // The batch's name is only a name, even when it matches a staff member's.
    const { counterpartyId: _c, ...base } = rec;
    return preparePayrollSave({ record: base, action, me, locked, noun: "batch" });
  };

  return { actions, totals: payrollTotals(input.lineItems), hasStaff: staff.length > 0, panelProps, saveIssues, prepareSave };
}
