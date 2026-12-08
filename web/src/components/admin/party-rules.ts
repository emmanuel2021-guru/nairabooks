/**
 * Accounting rules for customer / vendor records and how a customer's settings apply to the
 * invoices raised for them (payment terms, VAT, income account, credit control).
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

/** Strict naira amount: "₦1,250,000.50", "1250000", "-500". Returns null when it isn't a number. */
export function parseStrictNaira(text: string): number | null {
  const cleaned = text.replace(/[₦,\s]/g, "").replace(/(DR|CR)$/i, "");
  if (cleaned === "") return 0;
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Number.parseFloat(cleaned);
}

export function formatNaira(amount: number): string {
  return `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface PartyFormCheck {
  readonly module: AdminRecord["module"];
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly balanceInput: string;
  readonly supportsBalance: boolean;
  readonly isProspect: boolean;
  readonly details: Readonly<Record<string, string>>;
}

/** Problems that stop the record being saved, in plain words. Empty when it can be saved. */
export function validatePartyForm(form: PartyFormCheck, others: readonly AdminRecord[]): string[] {
  const errors: string[] = [];
  const sameModule = others.filter((r) => r.module === form.module && r.id !== form.id);
  const name = form.name.trim();
  const code = form.code.trim();

  if (!name) errors.push("Enter a name.");
  if (!code) errors.push("Enter an ID.");
  if (code && sameModule.some((r) => r.code.trim().toLowerCase() === code.toLowerCase())) {
    errors.push(`ID ${code} is already used by another record.`);
  }
  const isParty = form.module === "customers" || form.module === "vendors";
  if (isParty && name && sameModule.some((r) => r.name.trim().toLowerCase() === name.toLowerCase())) {
    errors.push(`"${name}" already exists. Use a different name so transactions link to the right one.`);
  }

  if (form.supportsBalance) {
    const amount = parseStrictNaira(form.balanceInput);
    if (amount === null) {
      errors.push("Opening balance must be a number, e.g. ₦150,000.00.");
    } else if (amount < 0) {
      errors.push("Opening balance can't be negative: enter the amount and pick DR or CR.");
    } else if (amount > 0 && form.isProspect) {
      errors.push("A prospect can't have an opening balance. Turn off Prospect or set the balance to ₦0.00.");
    }
  }

  for (const key of ["email", "workEmail", "secondaryContactEmail"]) {
    const value = form.details[key]?.trim();
    if (value && !EMAIL.test(value)) errors.push(`"${value}" is not a valid e-mail address.`);
  }

  const limit = form.details.creditLimit?.trim();
  if (limit) {
    const n = parseStrictNaira(limit);
    if (n === null || n < 0) errors.push("Credit limit must be a positive amount, or blank for no limit.");
  }

  if (form.module === "memorized") {
    const dr = form.details.debitAccount?.trim() ?? "";
    const cr = form.details.creditAccount?.trim() ?? "";
    if (!dr || !cr) errors.push("Pick both a debit and a credit account.");
    else if (dr === cr) errors.push("Debit and credit must be different accounts.");
    const amount = parseStrictNaira(form.balanceInput || form.details.amountNgn || "");
    if (amount === null || amount <= 0) errors.push("Enter an amount per run above ₦0.");
  }

  if (form.module === "vendors") {
    const tin = form.details.tinNumber?.trim() ?? "";
    if (tin && !isValidTin(tin)) {
      errors.push(`"${tin}" is not a valid TIN. Use 12345678-0001 or a 10–13 digit Tax ID.`);
    } else if (!tin && vendorWhtRatePct(form.details.whtType) !== 0) {
      errors.push("Enter the vendor's TIN: it is needed on the WHT credit note. Or set WHT to Exempt.");
    }
    const nuban = form.details.remitAccountNumber?.replace(/\s/g, "") ?? "";
    if (nuban && !/^\d{10}$/.test(nuban)) {
      errors.push("NUBAN account number must be exactly 10 digits.");
    }
  }
  return errors;
}

/** Nigerian TIN: legacy FIRS format 12345678-0001, or a 10–13 digit Tax ID. */
export function isValidTin(tin: string): boolean {
  const t = tin.trim();
  return /^\d{8}-\d{4}$/.test(t) || /^\d{10,13}$/.test(t);
}

/** WHT % in a vendor's WHT category ("2% Corporate Supply (NRS)" → 2, "Exempt …" → 0). Null when not set. */
export function vendorWhtRatePct(category: string | undefined): 0 | 2 | 5 | 10 | null {
  if (!category?.trim()) return null;
  if (/exempt/i.test(category)) return 0;
  const pct = Number(category.match(/(\d+(?:\.\d+)?)\s*%/)?.[1]);
  return pct === 2 || pct === 5 || pct === 10 ? pct : null;
}

/** Short label for a vendor's WHT category, shown as the vendor's category in lists. */
export function vendorWhtLabel(category: string | undefined): string {
  const pct = vendorWhtRatePct(category);
  if (pct === null) return "WHT not set";
  if (pct === 0) return "WHT Exempt";
  const kind = category?.replace(/^\s*\d+(?:\.\d+)?\s*%\s*/, "").replace(/\s*\(.*\)\s*$/, "").trim();
  return kind ? `WHT ${pct}% · ${kind}` : `WHT ${pct}%`;
}

/** "Zenith Bank PLC · 1018492011" → bank and account number. */
export function splitRemitBank(value: string | undefined): { readonly bank: string; readonly account: string } {
  const text = value?.trim() ?? "";
  const match = text.match(/^(.*?)[\s·,|-]*(\d{10})\s*$/);
  return match ? { bank: (match[1] ?? "").trim(), account: match[2] ?? "" } : { bank: text, account: "" };
}

/** Bank and account number back into the single remit-to line used on payment documents. */
export function joinRemitBank(bank: string | undefined, account: string | undefined): string {
  return [bank?.trim(), account?.replace(/\s/g, "")].filter(Boolean).join(" · ");
}

/** Chart accounts a vendor's bills can default to: expenses, cost of sales, inventory and fixed assets. */
export function isVendorExpenseAccount(account: AdminRecord): boolean {
  if (account.module !== "accounts" || account.accountLevel === "GROUP") return false;
  const element = `${account.ifrsElement ?? ""} ${account.category}`;
  if (/expense/i.test(element)) return true;
  if (/non-current/i.test(element) && /assets/i.test(element)) return !/accumulated|depreciation|amorti/i.test(account.name);
  if (/assets/i.test(element)) return /inventor|stock|merchandise|goods/i.test(account.name);
  return false;
}

/** What a vendor's settings change on a new bill raised for them. */
export function vendorBillDefaults(
  vendor: AdminRecord,
  billDate: string,
): {
  readonly dueDate?: string;
  readonly whtRatePct?: 0 | 2 | 5 | 10;
  readonly expenseAccount?: string;
  readonly tin?: string;
} {
  const days = paymentTermsDays(vendor.details?.paymentTerms);
  const wht = vendorWhtRatePct(vendor.details?.whtType);
  const expense = vendor.details?.expenseAccount?.trim();
  const tin = vendor.details?.tinNumber?.trim();
  return {
    ...(days !== null && billDate ? { dueDate: addDays(billDate, days) } : {}),
    ...(wht !== null ? { whtRatePct: wht } : {}),
    ...(expense && /^\d{3,}/.test(expense) ? { expenseAccount: expense } : {}),
    ...(tin ? { tin } : {}),
  };
}

/** Days from the invoice date to the due date for a customer's payment terms. */
export function paymentTermsDays(terms: string | undefined): number | null {
  if (!terms) return null;
  if (/receipt|cod|advance|on delivery/i.test(terms)) return 0;
  const net = terms.match(/net\s*(\d+)/i);
  return net ? Number(net[1]) : null;
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whether 7.5% VAT is charged to a customer under their VAT rule (null = rule not set). */
export function vatAppliesTo(rule: string | undefined): boolean | null {
  if (!rule) return null;
  return /7\.5%/.test(rule);
}

/** What a customer's settings change on a new invoice raised for them. */
export function customerInvoiceDefaults(
  customer: AdminRecord,
  invoiceDate: string,
): { readonly dueDate?: string; readonly vatEnabled?: boolean; readonly incomeAccount?: string } {
  const days = paymentTermsDays(customer.details?.paymentTerms);
  const vat = vatAppliesTo(customer.details?.salesTaxRule);
  const income = customer.details?.salesGlAccount?.trim();
  return {
    ...(days !== null ? { dueDate: addDays(invoiceDate, days) } : {}),
    ...(vat !== null ? { vatEnabled: vat } : {}),
    ...(income && /^\d{3,}/.test(income) ? { incomeAccount: income } : {}),
  };
}

export type CreditCheck =
  | { readonly kind: "ok" }
  | { readonly kind: "hold"; readonly message: string }
  | { readonly kind: "over-limit"; readonly message: string };

/**
 * Credit control for a new credit invoice: blocked when the customer is on "Hold — Cash Only",
 * a warning when the invoice takes what they owe over their credit limit.
 */
export function checkCustomerCredit(
  customer: AdminRecord | undefined,
  balanceBefore: number,
  invoiceAmount: number,
): CreditCheck {
  if (!customer) return { kind: "ok" };
  if (/hold/i.test(customer.details?.creditStatus ?? "")) {
    return {
      kind: "hold",
      message: `${customer.name} is on credit hold (cash only). Take payment with Receive Money or a cash sale instead, or change their Credit Control Status.`,
    };
  }
  const limit = parseStrictNaira(customer.details?.creditLimit ?? "");
  if (limit && limit > 0 && balanceBefore + invoiceAmount > limit) {
    return {
      kind: "over-limit",
      message: `This invoice takes ${customer.name} to ${formatNaira(balanceBefore + invoiceAmount)}, over their credit limit of ${formatNaira(limit)}.`,
    };
  }
  return { kind: "ok" };
}

/** Customers / vendors that can be picked on a new transaction of this type. */
export function canTransactWith(record: AdminRecord, typeId: string): boolean {
  if (!record.isActive) return false;
  if (record.module === "customers" && record.details?.isProspect === "true") {
    return typeId === "quotes-sales-orders";
  }
  return true;
}

/** Discount % in a customer's pricing level, e.g. "Corporate Tier A (-8%)" → 8. 0 when none. */
export function pricingDiscountPct(level: string | undefined): number {
  const match = level?.match(/-\s*(\d+(?:\.\d+)?)\s*%/);
  const pct = match ? Number(match[1]) : 0;
  return pct > 0 && pct < 100 ? pct : 0;
}

/** List price less the customer's trade discount, to the kobo. Revenue is recorded at this net price (IFRS 15). */
export function discountedPrice(listPrice: number, pct: number): number {
  return Math.round(listPrice * (1 - pct / 100) * 100) / 100;
}
