/**
 * Rules for an account register entry (blueprint flag `bankRegister`): money in, money out or a
 * transfer between the company's own accounts, the bank or cash account it is for, the accounts
 * a line may go to, the default line account for each direction, bank charges and the ₦50
 * transfer levy, the balance before and after, the cleared tick, and what has to be in place
 * before it posts. Pure functions only: state is in useBankRegisterEditor.ts, the screen in
 * BankRegisterPanel.tsx, the journal in posting-rules.ts ("account-register").
 */
import { parseAccountCode, registerDirection, roundNaira, type PostingChartAccount } from "@/lib/posting-rules";
import { depositAccountOptions, type DepositAccountOption } from "@/components/transactions/receipt-rules";
import type { TransactionLineItem } from "@/components/transactions/transactions-data";

export type RegisterDirection = "in" | "out" | "transfer";

/** The three ways an entry moves money, as saved in details.entryDirection. */
export const REGISTER_DIRECTIONS: readonly { readonly value: string; readonly label: string; readonly direction: RegisterDirection }[] = [
  { value: "Money in", label: "Money in", direction: "in" },
  { value: "Money out", label: "Money out", direction: "out" },
  { value: "Transfer", label: "Transfer between accounts", direction: "transfer" },
];

/** The direction of a saved value (older entries: "Deposit / Increase (+)", "Withdrawal / Decrease (-)"). */
export function directionOf(value: string | undefined): RegisterDirection {
  return registerDirection(value);
}

/** The value saved for a direction. */
export function directionValue(direction: RegisterDirection): string {
  return REGISTER_DIRECTIONS.find((d) => d.direction === direction)!.value;
}

// ---------------------------------------------------------------------------------------
// The accounts
// ---------------------------------------------------------------------------------------

/** The standard bank account, offered when the chart has no bank or cash account yet. */
const FALLBACK_REGISTER_ACCOUNT: DepositAccountOption = {
  code: "1110",
  name: "Operating Bank Accounts (NGN)",
  kind: "bank",
  label: "1110 Operating Bank Accounts (NGN) (added when first used)",
  virtual: true,
};

/**
 * The company's bank, cash and clearing accounts an entry can be for (Undeposited Funds is not a
 * register: money there is banked with a deposit). The standard bank when the chart has none.
 */
export function registerAccountOptions(chart: readonly PostingChartAccount[]): DepositAccountOption[] {
  const options = depositAccountOptions(chart).filter((o) => !/undeposited/i.test(o.name));
  return options.length > 0 ? options : [FALLBACK_REGISTER_ACCOUNT];
}

/** Receivables, payables, stock and tax accounts move only through their own documents. */
const CONTROL_NAME = /receivable|debtor|payable|creditor|inventor|stock|\bvat\b|wht|withholding|accumulated|cost of goods|cogs|undeposited/i;

/** Whether a line on this entry may post to the account (never a money or control account). */
export function isRegisterLineAccount(account: PostingChartAccount, moneyCodes: ReadonlySet<string>): boolean {
  if (account.controlOnly) return false;
  if (moneyCodes.has(account.code)) return false;
  return !CONTROL_NAME.test(account.name);
}

export interface LineAccountGroup {
  readonly label: string;
  /** "6130 Power, Diesel & Generator Maintenance" */
  readonly options: readonly string[];
}

const GROUP_LABEL: Readonly<Record<string, string>> = {
  REVENUE: "Income",
  EXPENSE: "Expenses",
  EQUITY: "Owner's money (equity)",
  LIABILITY: "Loans and other liabilities",
  ASSET: "Other assets",
};

/** Money in looks to income first; money out to expenses. */
const GROUP_ORDER: Readonly<Record<"in" | "out", readonly string[]>> = {
  in: ["REVENUE", "EQUITY", "LIABILITY", "ASSET", "EXPENSE"],
  out: ["EXPENSE", "EQUITY", "LIABILITY", "ASSET", "REVENUE"],
};

/** The accounts a line may go to, grouped, the likeliest group first. */
export function registerLineAccountGroups(
  chart: readonly PostingChartAccount[],
  direction: RegisterDirection,
): LineAccountGroup[] {
  const money = new Set(depositAccountOptions(chart).map((o) => o.code));
  const allowed = chart.filter((a) => isRegisterLineAccount(a, money));
  const order = GROUP_ORDER[direction === "in" ? "in" : "out"];
  return order
    .map((category) => ({
      label: GROUP_LABEL[category]!,
      options: allowed
        .filter((a) => a.category === category)
        .sort((a, b) => a.code.localeCompare(b.code))
        .map((a) => `${a.code} ${a.name}`),
    }))
    .filter((g) => g.options.length > 0);
}

/**
 * The account a new line starts on: an "other income" account for money in, a general expenses
 * account for money out. Blank when the chart has neither, so the line is picked by hand rather
 * than landing on sales or a cost it isn't.
 */
export function defaultRegisterLineAccount(chart: readonly PostingChartAccount[], direction: RegisterDirection): string {
  if (direction === "transfer") return "";
  const money = new Set(depositAccountOptions(chart).map((o) => o.code));
  const pick = (category: string, re: RegExp) =>
    chart.find((a) => a.category === category && re.test(a.name) && isRegisterLineAccount(a, money));
  const hit =
    direction === "in"
      ? pick("REVENUE", /other income|sundry income|miscellaneous income/i)
      : pick("EXPENSE", /general|sundry|miscellaneous|other operating/i);
  return hit ? `${hit.code} ${hit.name}` : "";
}

/**
 * Lines still on the old direction's default (or on nothing) move to the new one; a line whose
 * account was picked by hand keeps it.
 */
export function retargetLineAccounts<L extends Pick<TransactionLineItem, "accountCode">>(
  lines: readonly L[],
  fromDefault: string,
  toDefault: string,
): L[] {
  return lines.map((l) => {
    const current = (l.accountCode ?? "").trim();
    const onOld = current === "" || (fromDefault !== "" && parseAccountCode(current) === parseAccountCode(fromDefault));
    return onOld && current !== toDefault ? { ...l, accountCode: toDefault } : l;
  });
}

// ---------------------------------------------------------------------------------------
// The money
// ---------------------------------------------------------------------------------------

/** The levy banks take on an electronic receipt of ₦10,000 or more (EMTL). */
export const TRANSFER_LEVY_NGN = 50;
export const TRANSFER_LEVY_THRESHOLD_NGN = 10_000;

/** True when the bank will take the ₦50 levy on this money in. */
export function transferLevyApplies(direction: RegisterDirection, totalNgn: number): boolean {
  return direction === "in" && roundNaira(totalNgn) >= TRANSFER_LEVY_THRESHOLD_NGN;
}

export interface RegisterMoney {
  /** The lines (or the amount moved). */
  readonly amountNgn: number;
  readonly chargesNgn: number;
  /** What the account itself goes up (+) or down (−) by. */
  readonly accountChangeNgn: number;
}

export function registerMoney(direction: RegisterDirection, amountNgn: number, chargesNgn: number): RegisterMoney {
  const amount = roundNaira(Math.max(0, amountNgn));
  const charges = Number.isFinite(chargesNgn) && chargesNgn > 0 ? roundNaira(chargesNgn) : 0;
  const change = direction === "in" ? amount - charges : -(amount + charges);
  return { amountNgn: amount, chargesNgn: charges, accountChangeNgn: roundNaira(change) };
}

/** The account's book balance after this entry, or null when there is no balance to show. */
export function registerBalanceAfter(balance: number | null, money: RegisterMoney): number | null {
  return balance === null ? null : roundNaira(balance + money.accountChangeNgn);
}

/** True when this entry takes the account below zero. */
export function registerOverdraws(balance: number | null, money: RegisterMoney): boolean {
  const after = registerBalanceAfter(balance, money);
  return after !== null && money.accountChangeNgn < 0 && after < -0.004;
}

// ---------------------------------------------------------------------------------------
// Cleared on the bank statement
// ---------------------------------------------------------------------------------------

/** The date the entry cleared the bank, "" when it hasn't (an older entry saved as "Cleared" has). */
export function clearedOn(details: Readonly<Record<string, string>> | undefined, status: string): string {
  const on = (details?.clearedOn ?? "").trim();
  if (on) return on;
  return status === "Cleared" ? "yes" : "";
}

/** Details with the cleared date set (or taken off with null). */
export function withClearedOn(details: Readonly<Record<string, string>>, date: string | null): Record<string, string> {
  const out = { ...details };
  if (date) out.clearedOn = date;
  else delete out.clearedOn;
  return out;
}

// ---------------------------------------------------------------------------------------
// Before it posts
// ---------------------------------------------------------------------------------------

export interface RegisterSaveInput {
  readonly status: string;
  readonly direction: RegisterDirection;
  readonly accountCode: string;
  readonly accountOptions: readonly DepositAccountOption[];
  readonly transferToCode: string;
  readonly lines: readonly Pick<TransactionLineItem, "description" | "quantity" | "unitPriceNgn" | "accountCode">[];
  /** The chart, to check line accounts (empty: not checked). */
  readonly chart: readonly PostingChartAccount[];
  readonly chargesNgn: number;
}

/** Why the entry can't be saved this way, or null. A draft needs descriptions only. */
export function registerSaveIssue(input: RegisterSaveInput): string | null {
  const priced = input.lines
    .map((l, i) => ({ l, n: i + 1, amount: roundNaira((l.quantity ?? 1) * l.unitPriceNgn) }))
    .filter(({ amount }) => amount > 0);
  const isTransfer = input.direction === "transfer";
  if (!isTransfer) {
    const noDescription = priced.find(({ l }) => !l.description.trim());
    if (noDescription) return `Line ${noDescription.n} needs a description of what the money was for.`;
  }
  if (input.status === "Draft" || input.status === "Voided") return null;
  if (priced.length === 0) return isTransfer ? "Enter the amount to move." : "Enter the amount of at least one line.";
  if (!input.accountOptions.some((o) => o.code === input.accountCode)) {
    return "Pick the bank or cash account this entry is for.";
  }
  const total = roundNaira(priced.reduce((s, p) => s + p.amount, 0));
  if (input.chargesNgn < 0) return "Bank charges can't be below ₦0.";
  if (isTransfer) {
    if (!input.transferToCode) return "Pick the account the money was moved to.";
    if (input.transferToCode === input.accountCode) return "A transfer has to go to a different account from the one it leaves.";
    return null;
  }
  if (input.direction === "in" && roundNaira(input.chargesNgn) > total) {
    return "Bank charges can't be more than the money received.";
  }
  const money = new Set(depositAccountOptions(input.chart).map((o) => o.code));
  for (const { l, n } of priced) {
    const code = parseAccountCode(l.accountCode);
    if (!code) return `Line ${n}: pick what the money was for.`;
    if (code === input.accountCode) {
      return `Line ${n} is on the account this entry is for. Pick what the money was for, or use Transfer to move money between your accounts.`;
    }
    const account = input.chart.find((a) => a.code === code);
    if (account && !isRegisterLineAccount(account, money)) {
      return money.has(code)
        ? `Line ${n} is on ${l.accountCode}, one of your bank or cash accounts. Use Transfer to move money between your accounts.`
        : `Line ${n} is on ${l.accountCode}, which moves only through its own documents (invoices, bills, stock or tax). Pick another account.`;
    }
  }
  return null;
}

/** Details as saved: empty boxes out, the account names kept beside their codes, no transfer leftovers. */
export function registerSavedDetails(
  details: Readonly<Record<string, string>>,
  accountOptions: readonly DepositAccountOption[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(details)) if (v !== "" && v !== "0") out[k] = v;
  const account = accountOptions.find((o) => o.code === out.registerAccountCode);
  if (account) out.registerAccountLabel = account.label.replace(/ \(added when first used\)$/, "");
  if (directionOf(out.entryDirection) === "transfer") {
    const to = accountOptions.find((o) => o.code === out.transferToAccountCode);
    if (to) out.transferToAccountLabel = to.label.replace(/ \(added when first used\)$/, "");
  } else {
    delete out.transferToAccountCode;
    delete out.transferToAccountLabel;
  }
  return out;
}
