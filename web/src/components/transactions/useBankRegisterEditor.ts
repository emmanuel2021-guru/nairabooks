"use client";

/**
 * Everything the transaction editor needs for an account register entry (blueprint flag
 * `bankRegister`), kept out of the shared editor: the bank or cash account it is for, money in,
 * money out or a transfer, lines with one amount each on accounts that suit the direction, bank
 * charges and the transfer levy, the book balance before and after, and the cleared tick. Rules:
 * bank-register-rules.ts. Balances come from browser storage, so they are read after mount only.
 */
import { useEffect, useMemo, useState } from "react";
import { postedLedgerMovements } from "@/components/reports/ledger-report-rows";
import { bookBalance } from "@/components/transactions/payment-run-rules";
import { TRANSACTIONS_STORE_EVENT } from "@/components/transactions/transactions-store";
import {
  REGISTER_DIRECTIONS,
  clearedOn,
  defaultRegisterLineAccount,
  directionOf,
  directionValue,
  registerAccountOptions,
  registerBalanceAfter,
  registerLineAccountGroups,
  registerMoney,
  registerOverdraws,
  registerSaveIssue,
  registerSavedDetails,
  retargetLineAccounts,
  transferLevyApplies,
  TRANSFER_LEVY_NGN,
  type LineAccountGroup,
  type RegisterDirection,
  type RegisterMoney,
} from "@/components/transactions/bank-register-rules";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";
import type { PostingChartAccount } from "@/lib/posting-rules";

interface Input {
  readonly enabled: boolean;
  readonly mode: "create" | "edit";
  readonly recordId: string;
  readonly locked: boolean;
  readonly status: string;
  readonly date: string;
  readonly counterparty: string;
  readonly details: Readonly<Record<string, string>>;
  readonly lineItems: readonly TransactionLineItem[];
  readonly chart: readonly PostingChartAccount[];
  /** Bumped after a save, so the balance is read again. */
  readonly refreshKey?: unknown;
  readonly setDetails: (update: (details: Readonly<Record<string, string>>) => Record<string, string>) => void;
  readonly setCounterparty: (name: string) => void;
  /** Returning the same array leaves the form as it is. */
  readonly setLines: (update: (lines: readonly TransactionLineItem[]) => TransactionLineItem[]) => void;
  /** Save a posted entry's cleared date (its journal is unchanged). */
  readonly saveCleared: (date: string | null) => void;
}

export interface BankRegisterPanelProps {
  readonly locked: boolean;
  readonly direction: RegisterDirection;
  readonly directions: typeof REGISTER_DIRECTIONS;
  readonly onDirectionChange: (direction: RegisterDirection) => void;
  readonly accountName: string;
  readonly transferToCode: string;
  readonly transferOptions: readonly DepositAccountOption[];
  readonly onTransferToChange: (code: string) => void;
  readonly lines: readonly TransactionLineItem[];
  readonly lineGroups: readonly LineAccountGroup[];
  readonly onLineChange: (index: number, patch: Partial<TransactionLineItem>) => void;
  readonly onAddLine: () => void;
  readonly onRemoveLine: (index: number) => void;
  readonly chargesNgn: number;
  readonly onChargesChange: (value: number) => void;
  readonly levyApplies: boolean;
  readonly levyNgn: number;
  readonly onAddLevy: () => void;
  readonly money: RegisterMoney;
  readonly balance: number | null;
  readonly balanceAfter: number | null;
  readonly overdrawn: boolean;
  /** "" when not cleared; a date (or "yes" for an older entry) when it is. */
  readonly clearedOn: string;
  /** The cleared tick can be changed (a posted entry, not voided). */
  readonly canMarkCleared: boolean;
  readonly onMarkCleared: (date: string | null) => void;
  readonly today: string;
}

export interface BankRegisterAccountProps {
  readonly locked: boolean;
  readonly accountCode: string;
  readonly options: readonly DepositAccountOption[];
  /** An older entry's account, saved as a name only. */
  readonly legacyName?: string;
  readonly onChange: (option: DepositAccountOption) => void;
}

export interface BankRegisterEditor {
  readonly money: RegisterMoney;
  readonly direction: RegisterDirection;
  readonly panelProps: BankRegisterPanelProps;
  readonly accountProps: BankRegisterAccountProps;
  readonly saveIssue: (status: string) => string | null;
  readonly savedDetails: (details: Readonly<Record<string, string>>) => Record<string, string>;
}

const num = (v: string | undefined) => {
  const n = Number(v ?? "");
  return Number.isFinite(n) ? n : 0;
};

const lineAmount = (l: TransactionLineItem) => (l.quantity ?? 1) * l.unitPriceNgn;

function isoToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function useBankRegisterEditor(input: Input): BankRegisterEditor {
  const { enabled, mode, details, chart } = input;

  const [mounted, setMounted] = useState(false);
  const [storeTick, setStoreTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    setMounted(true);
    const bump = () => setStoreTick((n) => n + 1);
    window.addEventListener(TRANSACTIONS_STORE_EVENT, bump);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, bump);
  }, [enabled]);

  const direction = directionOf(details.entryDirection);
  const options = useMemo(() => (enabled ? registerAccountOptions(chart) : []), [enabled, chart]);
  const accountCode = details.registerAccountCode ?? "";
  const picked = options.find((o) => o.code === accountCode);
  const transferOptions = useMemo(
    () => options.filter((o) => !o.virtual && o.code !== accountCode),
    [options, accountCode],
  );
  const lineGroups = useMemo(() => (enabled ? registerLineAccountGroups(chart, direction) : []), [enabled, chart, direction]);
  const lineDefault = useMemo(() => (enabled ? defaultRegisterLineAccount(chart, direction) : ""), [enabled, chart, direction]);

  // A new entry starts on the company's first bank account (a bank before cash or clearing).
  useEffect(() => {
    if (!enabled || mode !== "create" || options.length === 0) return;
    if (accountCode && options.some((o) => o.code === accountCode)) return;
    const first = options.find((o) => o.kind === "bank") ?? options[0]!;
    input.setDetails((d) => ({ ...d, registerAccountCode: first.code }));
    input.setCounterparty(first.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, options, accountCode]);

  // A new entry is saved as "Money in" / "Money out" / "Transfer" (not the older wording).
  useEffect(() => {
    if (!enabled || mode !== "create") return;
    const value = directionValue(direction);
    if (details.entryDirection !== value) input.setDetails((d) => ({ ...d, entryDirection: value }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, details.entryDirection]);

  // Untouched lines of a new entry start on the direction's account (never sales by default).
  useEffect(() => {
    if (!enabled || mode !== "create") return;
    input.setLines((lines) => {
      const untouched = lines.every((l) => !l.description.trim() && !(l.unitPriceNgn > 0));
      if (!untouched || lines.every((l) => l.accountCode === lineDefault)) return lines as TransactionLineItem[];
      return lines.map((l) => ({ ...l, accountCode: lineDefault }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mode, lineDefault]);

  const onDirectionChange = (next: RegisterDirection) => {
    if (next === direction) return;
    input.setDetails((d) => ({ ...d, entryDirection: directionValue(next) }));
    const nextDefault = defaultRegisterLineAccount(chart, next);
    input.setLines((lines) => {
      if (next === "transfer") {
        // One amount is moved: the lines become one line of their total.
        const total = lines.reduce((s, l) => s + lineAmount(l), 0);
        const first = lines[0];
        return [
          {
            ...(first ?? { id: "line-1", description: "", vatApplicable: false, selected: true }),
            accountCode: "",
            quantity: 1,
            unitPriceNgn: Math.round(total * 100) / 100,
          } as TransactionLineItem,
        ];
      }
      return retargetLineAccounts(lines, direction === "transfer" ? "" : lineDefault, nextDefault);
    });
  };

  const chargesNgn = num(details.bankChargesNgn);
  const amountNgn = input.lineItems.reduce((s, l) => s + lineAmount(l), 0);
  const money = useMemo(() => registerMoney(direction, amountNgn, chargesNgn), [direction, amountNgn, chargesNgn]);

  const balance = useMemo(() => {
    if (!enabled || !mounted || !accountCode) return null;
    return bookBalance(postedLedgerMovements(input.recordId), accountCode, input.date || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mounted, accountCode, input.recordId, input.date, storeTick, input.refreshKey]);

  const cleared = clearedOn(details, input.status);
  const isPosted = mode === "edit" && input.status !== "Draft" && input.status !== "Voided";

  const setLines = input.setLines;
  return {
    money,
    direction,
    accountProps: {
      locked: input.locked,
      accountCode: picked ? picked.code : "",
      options,
      legacyName: picked ? undefined : input.counterparty || details.registerAccountLabel,
      onChange: (o) => {
        input.setDetails((d) => ({
          ...d,
          registerAccountCode: o.code,
          ...(d.transferToAccountCode === o.code ? { transferToAccountCode: "" } : {}),
        }));
        input.setCounterparty(o.name);
      },
    },
    panelProps: {
      locked: input.locked,
      direction,
      directions: REGISTER_DIRECTIONS,
      onDirectionChange,
      accountName: picked?.name ?? input.counterparty,
      transferToCode: details.transferToAccountCode ?? "",
      transferOptions,
      onTransferToChange: (code) => input.setDetails((d) => ({ ...d, transferToAccountCode: code })),
      lines: input.lineItems,
      lineGroups,
      onLineChange: (index, patch) =>
        setLines((lines) => lines.map((l, i) => (i === index ? { ...l, ...patch } : l))),
      onAddLine: () =>
        setLines((lines) => [
          ...lines,
          {
            id: `line-${lines.length + 1}-${Date.now().toString(36)}`,
            description: "",
            accountCode: lineDefault,
            quantity: 1,
            unitPriceNgn: 0,
            vatApplicable: false,
            selected: true,
          },
        ]),
      onRemoveLine: (index) => setLines((lines) => (lines.length > 1 ? lines.filter((_, i) => i !== index) : (lines as TransactionLineItem[]))),
      chargesNgn,
      onChargesChange: (v) => input.setDetails((d) => ({ ...d, bankChargesNgn: v > 0 ? String(v) : "" })),
      levyApplies: transferLevyApplies(direction, amountNgn),
      levyNgn: TRANSFER_LEVY_NGN,
      onAddLevy: () =>
        input.setDetails((d) => ({ ...d, bankChargesNgn: String(Math.round((num(d.bankChargesNgn) + TRANSFER_LEVY_NGN) * 100) / 100) })),
      money,
      balance,
      balanceAfter: registerBalanceAfter(balance, money),
      overdrawn: registerOverdraws(balance, money),
      clearedOn: cleared,
      canMarkCleared: isPosted,
      onMarkCleared: input.saveCleared,
      today: isoToday(),
    },
    saveIssue: (status) =>
      registerSaveIssue({
        status,
        direction,
        accountCode,
        accountOptions: options,
        transferToCode: details.transferToAccountCode ?? "",
        lines: input.lineItems,
        chart,
        chargesNgn,
      }),
    savedDetails: (d) => registerSavedDetails(d, options),
  };
}
