/**
 * Rules for voiding a cheque (Void Checks, blueprint flag `chequeVoid`). Pure functions only:
 * the state is in useChequeVoidEditor.ts and the screen in ChequeVoidPanel.tsx.
 *
 * A void is always of a cheque already in NairaBooks (a Write Checks cheque or a supplier payment
 * paid by cheque or bank draft). Posting the void takes the cheque's own entry back out of the
 * books on the void date (the server reverses the cheque's voucher), and the cheque is marked
 * Voided. The void record itself posts nothing, so the cheque can never be reversed twice.
 *
 * Void records saved before this (no `originalTxId`) keep posting as they always did:
 * the bank back up and Trade Payables reinstated (posting-rules.ts, "void-checks").
 */
import { cashMovement, isLinkedChequeVoid, roundNaira } from "@/lib/posting-rules";
import { chequeLeafOf, isChequeMethod } from "@/components/transactions/check-rules";
import { clearedOn } from "@/components/transactions/bank-register-rules";
import { advanceVoidBlocker } from "@/components/transactions/supplier-payment-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

/** Nigerian banks treat a cheque as stale once it is six months old: it can't be presented. */
export const STALE_CHEQUE_MONTHS = 6;

/** Record types a cheque can be written on. */
const CHEQUE_TYPES: ReadonlySet<string> = new Set(["write-checks", "payments"]);

/** The details a void record keeps about the cheque it voided (the cheque may change name later). */
export const VOID_DETAIL_KEYS = {
  originalTxId: "originalTxId",
  originalTypeId: "originalTypeId",
  originalRef: "originalRef",
  originalDate: "originalDate",
  originalChequeNumber: "originalChequeNumber",
  originalBank: "originalBank",
  originalVoucherNumber: "originalVoucherNumber",
  voidReason: "voidReason",
  /** The cheque's entry, reversed: JSON list of { account, memo, debit, credit } for the voucher. */
  reversalJournal: "reversalJournal",
  /** The voucher number the server gave the reversal. */
  reversalVoucherNumber: "reversalVoucherNumber",
} as const;

export interface VoidableCheque {
  readonly id: string;
  readonly typeId: string;
  readonly reference: string;
  readonly payee: string;
  readonly date: string;
  readonly chequeNumber: string;
  /** "1110 Zenith Bank Operating Account", or "" when the cheque didn't record its bank. */
  readonly bank: string;
  /** What left the bank: after WHT, with the bank's charges. */
  readonly amountNgn: number;
  readonly stale: boolean;
}

type Rec = Pick<
  TransactionRecord,
  | "id"
  | "typeId"
  | "reference"
  | "counterparty"
  | "counterpartyId"
  | "date"
  | "status"
  | "amountNgn"
  | "whtAmountNgn"
  | "paymentMethod"
  | "details"
  | "lineItems"
  | "voucherNumber"
>;

/** A record is a void of one cheque in NairaBooks (else an older, free-standing void). */
export function isLinkedVoid(t: Pick<TransactionRecord, "typeId" | "details">): boolean {
  return isLinkedChequeVoid(t);
}

/** Paid by cheque or bank draft (a transfer or cash can't be voided: the money has gone). */
export function isChequeRecord(t: Pick<TransactionRecord, "typeId" | "paymentMethod" | "details">): boolean {
  if (!CHEQUE_TYPES.has(t.typeId)) return false;
  return isChequeMethod(t.paymentMethod ?? "") || /draft/i.test(t.paymentMethod ?? "") || chequeLeafOf(t) !== "";
}

/** What the cheque took out of the bank. */
export function chequeAmount(t: Rec): number {
  return roundNaira(cashMovement({ ...t, status: "Posted" }).outNgn);
}

/** "2026-06-23" is stale on or after "2026-12-23". Days past month end roll back (31 Aug → 28 Feb). */
export function staleFrom(chequeDate: string): string {
  const [y, m, d] = chequeDate.split("-").map(Number);
  if (!y || !m || !d) return "";
  const monthIndex = m - 1 + STALE_CHEQUE_MONTHS;
  const year = y + Math.floor(monthIndex / 12);
  const month = monthIndex % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isStale(chequeDate: string, today: string): boolean {
  const from = staleFrom(chequeDate);
  return from !== "" && today >= from;
}

/** Another void (draft or posted) already on this cheque, leaving out the one being edited. */
export function existingVoidFor(
  chequeId: string,
  records: readonly Pick<TransactionRecord, "id" | "typeId" | "status" | "reference" | "details">[],
  excludeId: string,
): { readonly id: string; readonly reference: string; readonly status: string } | null {
  const hit = records.find(
    (t) => t.id !== excludeId && isLinkedVoid(t) && t.details?.originalTxId === chequeId && t.status !== "Voided",
  );
  return hit ? { id: hit.id, reference: hit.reference, status: hit.status } : null;
}

/** Why this cheque can't be voided now, or null. */
export function chequeVoidBlocker(cheque: Rec, records: readonly Rec[], excludeVoidId: string): string | null {
  if (!isChequeRecord(cheque)) return `${cheque.reference} wasn't paid by cheque or bank draft, so there is nothing to void.`;
  if (cheque.status === "Voided") {
    return cheque.details?.voidedByTxId === excludeVoidId
      ? null // this void already took it out (a save being retried)
      : `${cheque.reference} is already voided${cheque.details?.voidedByRef ? ` by ${cheque.details.voidedByRef}` : ""}.`;
  }
  if (cheque.status === "Draft") return `${cheque.reference} is a draft: it never left the bank. Remove the draft instead.`;
  if (clearedOn(cheque.details, cheque.status)) {
    return `${cheque.reference} has cleared the bank, so the money has gone. Ask the payee to refund it instead (Record a payment received).`;
  }
  const other = existingVoidFor(cheque.id, records, excludeVoidId);
  if (other) return `${other.reference} already voids ${cheque.reference}${other.status === "Draft" ? " (a draft: open it to finish it)" : ""}.`;
  if (cheque.typeId === "payments") return advanceVoidBlocker(cheque as TransactionRecord, records as readonly TransactionRecord[]);
  return null;
}

/** Cheques that can be voided: posted, uncleared and not voided yet. Oldest first. */
export function voidableCheques(records: readonly Rec[], today: string, excludeVoidId: string): VoidableCheque[] {
  return records
    .filter((t) => isChequeRecord(t) && t.status !== "Draft" && t.status !== "Voided")
    .filter((t) => chequeVoidBlocker(t, records, excludeVoidId) === null)
    .map((t) => toVoidable(t, today))
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

export function toVoidable(t: Rec, today: string, journal: readonly JournalLine[] = []): VoidableCheque {
  return {
    id: t.id,
    typeId: t.typeId,
    reference: t.reference,
    payee: t.counterparty,
    date: t.date,
    chequeNumber: chequeLeafOf(t),
    bank: chequeBank(t, journal),
    amountNgn: chequeAmount(t),
    stale: isStale(t.date, today),
  };
}

/** The bank the cheque was drawn on, as saved ("1110 Zenith Bank…"), else "". */
/**
 * The bank account the cheque's entry was paid from: the account picked on the cheque, else (an
 * older cheque saved without one) the account its entry actually credited with the money that left,
 * found in the entry itself. An older cheque's free-text bank name is not used: the posting never
 * read it, so it can name a different bank from the one the books show.
 */
export function chequeBank(t: Rec, journal: readonly JournalLine[] = []): string {
  const code = t.details?.payFromAccountCode?.trim() ?? "";
  const label = t.details?.payFromAccountLabel?.trim() ?? "";
  if (label) return label.startsWith(code) ? label : `${code} ${label}`.trim();
  if (code) return code;
  const out = chequeAmount(t);
  return journal.find((l) => l.credit > 0 && Math.abs(l.credit - out) < 0.005)?.account ?? "";
}

/** Uncleared cheques six months old or more: they can't be cashed and should be voided. */
export function staleCheques(list: readonly VoidableCheque[]): VoidableCheque[] {
  return list.filter((c) => c.stale);
}

/** Search the cheques by number, payee, reference or amount. */
export function searchCheques(list: readonly VoidableCheque[], query: string): VoidableCheque[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...list];
  const digits = q.replace(/[₦,\s]/g, "");
  return list.filter(
    (c) =>
      c.reference.toLowerCase().includes(q) ||
      c.payee.toLowerCase().includes(q) ||
      (c.chequeNumber !== "" && c.chequeNumber.replace(/^0+/, "").includes(q.replace(/^0+/, ""))) ||
      (/^\d+(\.\d+)?$/.test(digits) && String(c.amountNgn).includes(digits)),
  );
}

// ---------------------------------------------------------------------------------------
// The void date
// ---------------------------------------------------------------------------------------

export interface PeriodLike {
  readonly startDate: string;
  readonly endDate: string;
  readonly status: string;
}

/** True when the date falls in a financial year that has been closed. */
export function inClosedPeriod(date: string, periods: readonly PeriodLike[]): boolean {
  const p = periods.find((x) => date >= x.startDate && date <= x.endDate);
  return Boolean(p && p.status !== "OPEN");
}

export interface VoidDateAdvice {
  /** The date to suggest for a new void. */
  readonly suggested: string;
  /** The cheque's own financial year is closed: the reversal has to go in an open one. */
  readonly chequeYearClosed: boolean;
  /** The cheque's own date can be used (its year is open and it isn't today already). */
  readonly canUseChequeDate: boolean;
}

/**
 * A void is dated the day it is voided. Where the cheque's year is still open, the cheque's own
 * date can be used instead (a leaf spoiled on the day); where it is closed, it must be today.
 */
export function voidDateAdvice(chequeDate: string, today: string, periods: readonly PeriodLike[]): VoidDateAdvice {
  const chequeYearClosed = inClosedPeriod(chequeDate, periods);
  return { suggested: today, chequeYearClosed, canUseChequeDate: !chequeYearClosed && chequeDate !== today };
}

// ---------------------------------------------------------------------------------------
// Before it is saved
// ---------------------------------------------------------------------------------------

export interface ChequeVoidSaveInput {
  readonly status: string;
  /** The cheque picked, or null. */
  readonly cheque: Rec | null;
  /** True when a cheque id is saved but the cheque isn't in NairaBooks any more. */
  readonly chequeMissing: boolean;
  readonly blocker: string | null;
  readonly reason: string;
  readonly voidDate: string;
  readonly periods: readonly PeriodLike[];
}

/** Why the void can't be saved this way, or null. A draft only needs the cheque. */
export function chequeVoidSaveIssue(input: ChequeVoidSaveInput): string | null {
  if (input.chequeMissing) return "The cheque this void was for isn't in NairaBooks any more. Remove this draft.";
  if (!input.cheque) return "Pick the cheque to void.";
  if (input.blocker) return input.blocker;
  if (input.status === "Draft") return null;
  if (input.reason.trim().length < 3) return "Say why the cheque is being voided (for example: spoiled leaf, wrong payee name).";
  if (!input.voidDate) return "Enter the void date.";
  if (input.voidDate < input.cheque.date) {
    return `The void date can't be before the cheque's date (${input.cheque.date}).`;
  }
  if (inClosedPeriod(input.voidDate, input.periods)) {
    return `${input.voidDate} is in a closed financial year. Date the void in an open year (today, for example).`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// What is saved
// ---------------------------------------------------------------------------------------

export interface JournalLine {
  readonly account: string;
  readonly memo: string;
  readonly debit: number;
  readonly credit: number;
}

/** The cheque's entry turned round: every debit becomes a credit and the other way about. */
export function reverseJournal(lines: readonly JournalLine[]): JournalLine[] {
  return lines.map((l) => ({ account: l.account, memo: `Void: ${l.memo}`, debit: l.credit, credit: l.debit }));
}

export function parseJournal(json: string | undefined): JournalLine[] {
  if (!json) return [];
  try {
    const raw: unknown = JSON.parse(json);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null)
      .map((l) => ({
        account: String(l.account ?? ""),
        memo: String(l.memo ?? ""),
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
      }));
  } catch {
    return [];
  }
}

/** The details a void keeps: the cheque it voids, why, and the entry that takes it out. */
export function chequeVoidDetails(
  cheque: Rec,
  input: { readonly reason: string; readonly chequeJournal: readonly JournalLine[]; readonly reversalVoucherNumber?: string },
): Record<string, string> {
  const k = VOID_DETAIL_KEYS;
  const out: Record<string, string> = {
    [k.originalTxId]: cheque.id,
    [k.originalTypeId]: cheque.typeId,
    [k.originalRef]: cheque.reference,
    [k.originalDate]: cheque.date,
    [k.voidReason]: input.reason.trim(),
  };
  const leaf = chequeLeafOf(cheque);
  if (leaf) out[k.originalChequeNumber] = leaf;
  const bank = chequeBank(cheque, input.chequeJournal);
  if (bank) out[k.originalBank] = bank;
  if (cheque.voucherNumber) out[k.originalVoucherNumber] = cheque.voucherNumber;
  if (input.chequeJournal.length > 0) out[k.reversalJournal] = JSON.stringify(reverseJournal(input.chequeJournal));
  if (input.reversalVoucherNumber) out[k.reversalVoucherNumber] = input.reversalVoucherNumber;
  return out;
}

/** The single line a void shows: what was voided and what came back into the bank. */
export function chequeVoidLine(cheque: Rec, lineId: string, journal: readonly JournalLine[] = []): TransactionLineItem {
  const leaf = chequeLeafOf(cheque);
  return {
    id: lineId,
    description: `Void of ${leaf ? `cheque ${leaf} ` : ""}(${cheque.reference}) to ${cheque.counterparty}`,
    accountCode: chequeBank(cheque, journal),
    quantity: 1,
    unitPriceNgn: chequeAmount(cheque),
    vatApplicable: false,
    selected: true,
  };
}

/** The cheque as saved once the void has posted: Voided, with a link back to the void. */
export function voidedCheque<T extends Rec>(
  cheque: T,
  voidRecord: { readonly id: string; readonly reference: string; readonly date: string },
  reason: string,
): T {
  return {
    ...cheque,
    status: "Voided",
    details: {
      ...cheque.details,
      voidedOn: voidRecord.date,
      voidReason: reason.trim(),
      voidedByTxId: voidRecord.id,
      voidedByRef: voidRecord.reference,
    },
  };
}

// ---------------------------------------------------------------------------------------
// Void and reissue
// ---------------------------------------------------------------------------------------

/** Where "Write a replacement" goes: a new cheque copied from it, or a new payment to the supplier. */
export function reissueHref(cheque: Pick<TransactionRecord, "id" | "typeId" | "counterparty" | "lineItems">): string {
  if (cheque.typeId === "write-checks") return `/transactions/write-checks/new?reissueOf=${encodeURIComponent(cheque.id)}`;
  const params = new URLSearchParams({ party: cheque.counterparty });
  const bills = cheque.lineItems.filter((l) => l.selected !== false && l.linkedTxId).map((l) => l.linkedTxId!);
  if (bills.length === 1) params.set("link", bills[0]!);
  return `/transactions/payments/new?${params.toString()}`;
}

/** Keys of a cheque's details a replacement keeps (not its number, clearing or void marks). */
const REISSUE_DETAIL_KEYS = ["payFromAccountCode", "payFromAccountLabel", "supplierTin", "whtDoubled", "jobId", "jobPhaseId"];

/** A new cheque filled in from a voided one: same payee, lines, tax and bank; dated today, no leaf yet. */
export function reissueCopy(
  cheque: Pick<
    TransactionRecord,
    "reference" | "counterparty" | "lineItems" | "whtRatePct" | "vatAmountNgn" | "paymentMethod" | "details" | "memo"
  >,
  today: string,
  newLineId: (index: number) => string,
): {
  readonly counterparty: string;
  readonly date: string;
  readonly lineItems: TransactionLineItem[];
  readonly whtRatePct: number;
  readonly vatEnabled: boolean;
  readonly paymentMethod: string;
  readonly memo: string;
  readonly details: Record<string, string>;
} {
  const details: Record<string, string> = { reissueOfRef: cheque.reference };
  for (const key of REISSUE_DETAIL_KEYS) {
    const v = cheque.details?.[key];
    if (v) details[key] = v;
  }
  const replaced = `Replaces cheque ${chequeLeafOf(cheque) || cheque.reference}${cheque.details?.voidedByRef ? ` (voided by ${cheque.details.voidedByRef})` : ""}.`;
  return {
    counterparty: cheque.counterparty,
    date: today,
    lineItems: cheque.lineItems.map((l, i) => ({ ...l, id: newLineId(i) })),
    whtRatePct: cheque.whtRatePct,
    vatEnabled: cheque.vatAmountNgn > 0,
    paymentMethod: "Cheque",
    memo: cheque.memo?.trim() ? `${replaced} ${cheque.memo.trim()}` : replaced,
    details,
  };
}
