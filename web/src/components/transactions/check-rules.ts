/**
 * Rules for a cheque or direct payout (Write Checks, blueprint flag `checkPayment`): how it was
 * paid, the bank it left from, the cheque leaf number on that bank, bank charges, what the payee
 * and the bank see, and what has to be in place before it posts. Pure functions only: the state
 * is in useCheckEditor.ts and the screen in CheckPaymentPanel.tsx.
 */
import { roundNaira } from "@/lib/posting-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import type { DepositAccountOption } from "@/components/transactions/receipt-rules";

/** How a cheque or payout is made. The first is the default for a new one. */
export const CHECK_METHODS = ["Cheque", "Bank transfer (NIP)", "Debit card / POS", "Cash"] as const;

export function isChequeMethod(method: string): boolean {
  return /cheque|check/i.test(method) && !/transfer/i.test(method);
}

export function isTransferMethod(method: string): boolean {
  return /transfer|nip/i.test(method);
}

/** The way it was paid, read from an older record ("Zenith Cheque #004108" is a cheque). */
export function checkMethodOf(saved: string): (typeof CHECK_METHODS)[number] {
  if (isChequeMethod(saved)) return "Cheque";
  if (isTransferMethod(saved)) return "Bank transfer (NIP)";
  if (/card|pos/i.test(saved)) return "Debit card / POS";
  if (/cash|petty|till/i.test(saved)) return "Cash";
  return "Cheque";
}

/** A cheque leaf number written on an older record's payment method ("Zenith Cheque #004108"). */
export function leafFromMethod(saved: string): string {
  return /#\s*(\d{3,})/.exec(saved)?.[1] ?? "";
}

// ---------------------------------------------------------------------------------------
// The money
// ---------------------------------------------------------------------------------------

export interface CheckMoney {
  /** Lines plus VAT. */
  readonly grossNgn: number;
  readonly whtNgn: number;
  /** What the payee receives: the gross less WHT held back for the tax office. */
  readonly toPayeeNgn: number;
  readonly bankChargesNgn: number;
  /** What leaves the bank: the payee's money plus the bank's own charges. */
  readonly fromBankNgn: number;
}

export function checkMoney(
  totals: { readonly grandTotal: number; readonly whtAmount: number },
  bankChargesNgn: number,
): CheckMoney {
  const grossNgn = roundNaira(totals.grandTotal);
  const whtNgn = roundNaira(totals.whtAmount);
  const toPayeeNgn = roundNaira(grossNgn - whtNgn);
  const charges = Number.isFinite(bankChargesNgn) && bankChargesNgn > 0 ? roundNaira(bankChargesNgn) : 0;
  return { grossNgn, whtNgn, toPayeeNgn, bankChargesNgn: charges, fromBankNgn: roundNaira(toPayeeNgn + charges) };
}

/** The bank's book balance after this payment, or null when there is no balance to show. */
export function balanceAfterPayment(bookBalance: number | null, fromBankNgn: number): number | null {
  return bookBalance === null ? null : roundNaira(bookBalance - fromBankNgn);
}

/** True when this payment takes the bank below zero. */
export function overdraws(bookBalance: number | null, fromBankNgn: number): boolean {
  const after = balanceAfterPayment(bookBalance, fromBankNgn);
  return after !== null && fromBankNgn > 0 && after < -0.004;
}

// ---------------------------------------------------------------------------------------
// Cheque leaves
// ---------------------------------------------------------------------------------------

type CheckRecord = Pick<TransactionRecord, "id" | "typeId" | "reference" | "status" | "details" | "paymentMethod">;

/** The cheque leaf on a saved record (its own box, or an older record's payment method). */
export function chequeLeafOf(t: Pick<TransactionRecord, "details" | "paymentMethod">): string {
  return (t.details?.chequeNumber ?? "").trim() || leafFromMethod(t.paymentMethod ?? "");
}

function sameLeaf(a: string, b: string): boolean {
  const na = a.replace(/^0+/, "");
  const nb = b.replace(/^0+/, "");
  return a.trim() !== "" && (na === nb || a.trim().toLowerCase() === b.trim().toLowerCase());
}

/**
 * Cheques written on this bank (any status: a voided cheque's leaf is spoiled, not free again).
 * Records saved before the bank was picked count on every bank, as nobody can tell which it was.
 */
function chequesOnBank(records: readonly CheckRecord[], bankCode: string, excludeId: string): CheckRecord[] {
  return records.filter(
    (t) =>
      t.typeId === "write-checks" &&
      t.id !== excludeId &&
      chequeLeafOf(t) !== "" &&
      (!t.details?.payFromAccountCode || t.details.payFromAccountCode === bankCode),
  );
}

/** Another cheque already written on this leaf of this bank, or null. */
export function duplicateChequeLeaf(
  records: readonly CheckRecord[],
  bankCode: string,
  leaf: string,
  excludeId: string,
): { readonly id: string; readonly reference: string; readonly status: string } | null {
  if (!leaf.trim()) return null;
  const hit = chequesOnBank(records, bankCode, excludeId).find((t) => sameLeaf(chequeLeafOf(t), leaf));
  return hit ? { id: hit.id, reference: hit.reference, status: hit.status } : null;
}

/** The leaf after the highest one used on this bank ("004109" after "004108"), or null. */
export function nextChequeLeaf(records: readonly CheckRecord[], bankCode: string, excludeId: string): string | null {
  let best: { n: number; width: number } | null = null;
  for (const t of chequesOnBank(records, bankCode, excludeId)) {
    const leaf = chequeLeafOf(t);
    if (!/^\d+$/.test(leaf)) continue;
    const n = Number(leaf);
    if (!best || n > best.n) best = { n, width: leaf.length };
  }
  return best ? String(best.n + 1).padStart(best.width, "0") : null;
}

// ---------------------------------------------------------------------------------------
// Before it posts
// ---------------------------------------------------------------------------------------

export interface CheckSaveInput {
  readonly status: string;
  readonly method: string;
  readonly payFromCode: string;
  /** False when the chart has no bank or cash account yet (the ledger then uses its usual bank). */
  readonly payFromRequired: boolean;
  readonly payFromOptions: readonly DepositAccountOption[];
  readonly chequeNumber: string;
  readonly duplicateLeaf: { readonly reference: string } | null;
  readonly lines: readonly Pick<TransactionLineItem, "description" | "unitPriceNgn" | "accountCode" | "itemId" | "selected">[];
  /** Codes a cheque line may post to (stock, equipment and expenses), or null to skip the check. */
  readonly purchaseAccountCodes: ReadonlySet<string> | null;
}

/** Why the cheque can't be saved this way, or null. A draft only needs what it already has. */
export function checkSaveIssue(input: CheckSaveInput): string | null {
  const priced = input.lines
    .map((l, i) => ({ l, n: i + 1 }))
    .filter(({ l }) => l.selected !== false && l.unitPriceNgn > 0);
  const noDescription = priced.find(({ l }) => !l.description.trim());
  if (noDescription) return `Line ${noDescription.n} needs a description of what was paid for.`;
  if (input.status === "Draft" || input.status === "Voided") return null;
  if (input.purchaseAccountCodes) {
    for (const { l, n } of priced) {
      if (l.itemId) continue;
      const code = /^\s*(\d{3,})/.exec(l.accountCode ?? "")?.[1];
      if (code && !input.purchaseAccountCodes.has(code)) {
        return `Line ${n} is on ${l.accountCode}, which can't take a payment out. Pick an expense, stock or equipment account.`;
      }
    }
  }
  if (input.payFromRequired && !input.payFromOptions.some((o) => o.code === input.payFromCode)) {
    return "Pick the bank or cash account the money was paid from.";
  }
  if (isChequeMethod(input.method)) {
    if (!input.chequeNumber.trim()) return "Enter the cheque number printed on the leaf.";
    if (input.duplicateLeaf) {
      return `Cheque ${input.chequeNumber.trim()} on this account is already used on ${input.duplicateLeaf.reference}. Check the leaf number.`;
    }
  }
  return null;
}

/** Details as saved: the bank's name kept beside its code (the voucher prints it), empty boxes out. */
export function checkSavedDetails(
  details: Readonly<Record<string, string>>,
  method: string,
  options: readonly DepositAccountOption[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(details)) if (v !== "" && v !== "0") out[k] = v;
  const picked = options.find((o) => o.code === out.payFromAccountCode);
  if (picked) out.payFromAccountLabel = picked.label;
  // Paid on the day: a supplier's payment terms (filled in with their TIN) don't apply.
  delete out.paymentTerms;
  // A cheque number only belongs on a cheque; a transfer reference only on a transfer.
  if (!isChequeMethod(method)) delete out.chequeNumber;
  if (isChequeMethod(method) || /cash/i.test(method)) delete out.bankReference;
  return out;
}

// ---------------------------------------------------------------------------------------
// Unpaid bills from the same supplier
// ---------------------------------------------------------------------------------------

export interface OpenBillsNote {
  readonly count: number;
  readonly totalNgn: number;
  readonly href: string;
}

/**
 * The payee's unpaid bills, so a cheque for one of them is recorded as a supplier payment
 * (which clears the bill) instead of booking the cost a second time.
 */
export function openBillsNote(
  payee: string,
  openBills: readonly { readonly outstandingNgn: number }[],
): OpenBillsNote | null {
  const owed = openBills.filter((b) => b.outstandingNgn > 0.004);
  if (!payee.trim() || owed.length === 0) return null;
  return {
    count: owed.length,
    totalNgn: roundNaira(owed.reduce((s, b) => s + b.outstandingNgn, 0)),
    href: `/transactions/payments/new?party=${encodeURIComponent(payee.trim())}`,
  };
}
