/**
 * Bank deposit rules (Transactions → Bank Deposits): which bank the money goes into, which
 * recorded receipts are still waiting to be banked, what the slip adds up to after bank or POS
 * charges, the cash count, and what stops a deposit being saved. Pure functions: the editor
 * shows them, the tests check them, and posting-rules.ts posts the same figures.
 *
 * A deposit's lines are the items being banked:
 * - a receipt picked from the waiting list (`linkedTxId` = the receipt's record id), whose
 *   amount and account are the receipt's own, so they can't be retyped;
 * - an item added by hand, with the account the money was waiting in (`accountCode`).
 */
import { formatNaira, type TransactionLineItem, type TransactionRecord } from "@/components/transactions/transactions-data";
import {
  depositAccountOptions,
  type DepositAccountOption,
} from "@/components/transactions/receipt-rules";
import {
  UNDEPOSITED_FUNDS_CODE,
  isPostingTransaction,
  parseAccountCode,
  roundNaira,
  toAmount,
  type PostingChartAccount,
} from "@/lib/posting-rules";

// ---------------------------------------------------------------------------------------
// Accounts: where the money goes, and where it was waiting
// ---------------------------------------------------------------------------------------

export const UNDEPOSITED_FUNDS_OPTION: DepositAccountOption = {
  code: UNDEPOSITED_FUNDS_CODE,
  name: "Undeposited Funds",
  kind: "clearing",
  label: `${UNDEPOSITED_FUNDS_CODE} Undeposited Funds (added when first used)`,
  virtual: true,
};

/** The standard bank account, offered when the chart has no bank account yet. */
const FALLBACK_BANK_OPTION: DepositAccountOption = {
  code: "1110",
  name: "Operating Bank Accounts (NGN)",
  kind: "bank",
  label: "1110 Operating Bank Accounts (NGN) (added when first used)",
  virtual: true,
};

/** The money accounts plus Undeposited Funds, when the chart doesn't have one yet. */
export function withUndepositedFunds(options: readonly DepositAccountOption[]): DepositAccountOption[] {
  return options.some((o) => /undeposited/i.test(o.name)) ? [...options] : [...options, UNDEPOSITED_FUNDS_OPTION];
}

/** The bank accounts a deposit can go into (the standard one when the chart has none). */
export function depositBankOptions(chart: readonly PostingChartAccount[]): DepositAccountOption[] {
  const banks = depositAccountOptions(chart).filter((o) => o.kind === "bank");
  return banks.length > 0 ? banks : [FALLBACK_BANK_OPTION];
}

/** Where money waits before it is banked: tills, POS / Paystack clearing and Undeposited Funds. */
export function depositSourceOptions(chart: readonly PostingChartAccount[]): DepositAccountOption[] {
  return withUndepositedFunds(depositAccountOptions(chart).filter((o) => o.kind !== "bank"));
}

/** The source option a line's account refers to (older lines named "1040 Undeposited Funds"). */
export function sourceOptionFor(
  accountCode: string,
  sources: readonly DepositAccountOption[],
): DepositAccountOption | undefined {
  const code = parseAccountCode(accountCode);
  const exact = code ? sources.find((o) => o.code === code) : undefined;
  if (exact) return exact;
  return /undeposited/i.test(accountCode) ? sources.find((o) => /undeposited/i.test(o.name)) : undefined;
}

// ---------------------------------------------------------------------------------------
// Receipts waiting to be banked
// ---------------------------------------------------------------------------------------

export interface AwaitingDepositItem {
  readonly txId: string;
  readonly reference: string;
  readonly date: string;
  readonly party: string;
  readonly method: string;
  /** "1105 Cash in Hand & Till Float": the account the receipt put the money in. */
  readonly accountLabel: string;
  /** What reached that account: the receipt less WHT kept and charges taken. */
  readonly amountNgn: number;
}

/** What a posted receipt put into its account (as posting-rules.ts posts it). */
export function receiptAmountIntoAccount(
  receipt: Pick<TransactionRecord, "amountNgn" | "whtAmountNgn" | "details">,
): number {
  const received = toAmount(receipt.amountNgn) - toAmount(receipt.whtAmountNgn ?? 0);
  const charges = Math.min(Math.max(0, toAmount(receipt.details?.bankChargesNgn ?? 0)), Math.max(0, received));
  return roundNaira(received - charges);
}

/** Receipts already on a deposit (drafts too, so one isn't put on two slips), by record id. */
export function receiptsOnDeposits(
  transactions: readonly Pick<TransactionRecord, "id" | "typeId" | "status" | "lineItems">[],
  exceptDepositId?: string,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of transactions) {
    if (t.typeId !== "select-for-deposit" || t.id === exceptDepositId || t.status === "Voided") continue;
    for (const l of t.lineItems) {
      if (l.linkedTxId && l.selected !== false) out.set(l.linkedTxId, t.id);
    }
  }
  return out;
}

/**
 * Posted receipts whose money went into a till, a POS / Paystack clearing account or
 * Undeposited Funds, dated on or before the deposit, and not on another deposit yet.
 * Oldest first.
 */
export function moneyAwaitingDeposit(
  transactions: readonly TransactionRecord[],
  sources: readonly DepositAccountOption[],
  options: { readonly depositId?: string; readonly asOf?: string } = {},
): AwaitingDepositItem[] {
  const banked = receiptsOnDeposits(transactions, options.depositId);
  const out: AwaitingDepositItem[] = [];
  for (const t of transactions) {
    if (t.typeId !== "receive-money" || !isPostingTransaction(t) || banked.has(t.id)) continue;
    if (options.asOf && t.date > options.asOf) continue;
    const code = parseAccountCode(t.details?.depositAccountCode);
    const source = code ? sources.find((o) => o.code === code) : undefined;
    if (!source) continue;
    const amountNgn = receiptAmountIntoAccount(t);
    if (amountNgn <= 0) continue;
    out.push({
      txId: t.id,
      reference: t.reference,
      date: t.date,
      party: t.counterparty,
      method: t.paymentMethod,
      accountLabel: source.virtual ? `${source.code} ${source.name}` : source.label,
      amountNgn,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

/** A deposit line for a waiting receipt: its amount and account come from the receipt. */
export function depositLineFromReceipt(item: AwaitingDepositItem, id: string): TransactionLineItem {
  return {
    id,
    description: [item.reference, item.party, item.method].filter((s) => s && s.trim()).join(" · "),
    accountCode: item.accountLabel,
    quantity: 1,
    unitPriceNgn: item.amountNgn,
    vatApplicable: false,
    selected: true,
    linkedTxId: item.txId,
  };
}

/** A blank item added by hand, waiting in the given account (Undeposited Funds by default). */
export function manualDepositLine(id: string, source: DepositAccountOption = UNDEPOSITED_FUNDS_OPTION): TransactionLineItem {
  return {
    id,
    description: "",
    accountCode: source.virtual ? `${source.code} ${source.name}` : source.label,
    quantity: 1,
    unitPriceNgn: 0,
    vatApplicable: false,
    selected: true,
  };
}

/** Lines worth saving: blank rows added by hand and never filled in are dropped. */
export function withoutBlankDepositLines(lines: readonly TransactionLineItem[]): TransactionLineItem[] {
  return lines.filter((l) => l.linkedTxId || l.description.trim() !== "" || l.unitPriceNgn !== 0);
}

// ---------------------------------------------------------------------------------------
// The money on a deposit
// ---------------------------------------------------------------------------------------

const lineAmount = (l: Pick<TransactionLineItem, "quantity" | "unitPriceNgn">) =>
  roundNaira((l.quantity || 0) * (l.unitPriceNgn || 0));

const isIncluded = (l: Pick<TransactionLineItem, "selected">) => l.selected !== false;

export interface DepositMoney {
  /** The ticked items being banked. */
  readonly itemsNgn: number;
  /** Charges the bank or POS provider took out (never more than the items). */
  readonly chargesNgn: number;
  /** What reaches the bank account. */
  readonly intoBankNgn: number;
}

export function depositMoney(lines: readonly TransactionLineItem[], chargesNgn: number): DepositMoney {
  const itemsNgn = roundNaira(lines.filter(isIncluded).reduce((s, l) => s + lineAmount(l), 0));
  const charges = roundNaira(Math.min(Math.max(0, chargesNgn || 0), itemsNgn));
  return { itemsNgn, chargesNgn: charges, intoBankNgn: roundNaira(itemsNgn - charges) };
}

// ---------------------------------------------------------------------------------------
// What stops a deposit being saved
// ---------------------------------------------------------------------------------------

export interface DepositSaveInput {
  readonly status: string;
  /** The bank account's code ("" when none picked). */
  readonly bankCode: string;
  readonly lines: readonly TransactionLineItem[];
  readonly chargesNgn: number;
}

/** Why the deposit can't be saved with this status, or null when it can. */
export function depositSaveIssue(input: DepositSaveInput): string | null {
  if (input.status === "Voided") return null;
  if (!parseAccountCode(input.bankCode)) return "Pick the bank account the money went into.";
  const isDraft = input.status === "Draft";
  const included = input.lines.map((l, i) => ({ l, row: i + 1 })).filter(({ l }) => isIncluded(l));
  if (!isDraft && !included.some(({ l }) => lineAmount(l) > 0)) {
    return "Nothing is being banked yet. Add a receipt from the waiting list, or add an item by hand with an amount above ₦0.";
  }
  for (const { l, row } of included) {
    if (lineAmount(l) > 0 && !l.description.trim()) {
      return `Line ${row} needs a description of what is being banked (e.g. "Cash drawer, 22 Dec").`;
    }
    if (lineAmount(l) > 0 && !l.linkedTxId && !parseAccountCode(l.accountCode) && !/undeposited/i.test(l.accountCode)) {
      return `Line ${row} needs the account the money was waiting in.`;
    }
    if (parseAccountCode(l.accountCode) === parseAccountCode(input.bankCode)) {
      return `Line ${row} is already in the bank account this deposit goes into. Pick where the money was waiting.`;
    }
  }
  const seen = new Set<string>();
  for (const { l } of included) {
    if (!l.linkedTxId) continue;
    if (seen.has(l.linkedTxId)) return `${l.description.split(" · ")[0] || "A receipt"} is on this deposit twice. Remove one of them.`;
    seen.add(l.linkedTxId);
  }
  const money = depositMoney(input.lines, 0);
  if (input.chargesNgn > money.itemsNgn) {
    return `The charges (${formatNaira(input.chargesNgn)}) are more than the deposit (${formatNaira(money.itemsNgn)}).`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// Cash count (naira notes and coins counted before the cash goes to the bank)
// ---------------------------------------------------------------------------------------

/** Naira notes and coins in circulation, largest first. */
export const NAIRA_DENOMINATIONS = [1000, 500, 200, 100, 50, 20, 10, 5] as const;
export type NairaDenomination = (typeof NAIRA_DENOMINATIONS)[number];
export type CashCount = Readonly<Partial<Record<NairaDenomination, number>>>;

/** Read a saved count ("{"1000":12,"500":4}"); anything unreadable counts as nothing. */
export function parseCashCount(text: string | undefined): CashCount {
  if (!text) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object") return {};
  const out: Partial<Record<NairaDenomination, number>> = {};
  for (const d of NAIRA_DENOMINATIONS) {
    const n = Number((raw as Record<string, unknown>)[String(d)]);
    if (Number.isInteger(n) && n > 0) out[d] = n;
  }
  return out;
}

/** The count as saved on the deposit ("" when nothing was counted). */
export function serializeCashCount(count: CashCount): string {
  const kept = NAIRA_DENOMINATIONS.filter((d) => (count[d] ?? 0) > 0).map((d) => [String(d), count[d]!] as const);
  return kept.length > 0 ? JSON.stringify(Object.fromEntries(kept)) : "";
}

export function cashCountTotal(count: CashCount): number {
  return NAIRA_DENOMINATIONS.reduce((s, d) => s + d * (count[d] ?? 0), 0);
}

/**
 * The cash a count should come to: the ticked items waiting in a cash or till account, or the
 * whole deposit when none of them is (a slip of cash takings kept in Undeposited Funds).
 */
export function cashExpected(lines: readonly TransactionLineItem[], sources: readonly DepositAccountOption[]): number {
  const included = lines.filter(isIncluded);
  const cash = included.filter((l) => sourceOptionFor(l.accountCode, sources)?.kind === "cash");
  return roundNaira((cash.length > 0 ? cash : included).reduce((s, l) => s + lineAmount(l), 0));
}
