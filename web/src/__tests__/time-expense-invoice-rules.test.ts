import { describe, expect, it } from "vitest";
import {
  INVOICE_STATUS_OPTIONS,
  TRANSACTION_EDITOR_BLUEPRINTS,
} from "@/components/transactions/transaction-editor-schemas";

const te = TRANSACTION_EDITOR_BLUEPRINTS["invoice-time-expenses"];
const si = TRANSACTION_EDITOR_BLUEPRINTS["sales-invoicing"];

describe("Time & Expense invoice editor rules", () => {
  it("starts on a payment method the dropdown actually offers", () => {
    expect(te.paymentMethods).toContain(te.defaultPaymentMethod);
  });

  it("uses invoice statuses: paid comes from receipts, not a pick", () => {
    expect(te.statusOptions).toBe(INVOICE_STATUS_OPTIONS);
    expect(te.statusOptions?.map((o) => o.value)).not.toContain("Paid");
  });

  it("needs a registered customer and a priced line, like a sales invoice", () => {
    expect(te.requireCounterpartyAndLines).toBe(true);
    expect(te.requireRegisteredCounterparty).toBe(true);
  });

  it("shows payment terms so the due date has something visible to follow", () => {
    const terms = te.extraFields.find((f) => f.key === "paymentTerms");
    expect(terms?.includeInSimple).toBe(true);
    expect(terms?.options).toEqual(si.extraFields.find((f) => f.key === "paymentTerms")?.options);
  });

  it("offers income accounts only, with no duplicates or contra-revenue", () => {
    expect(new Set(te.defaultAccountOptions).size).toBe(te.defaultAccountOptions.length);
    expect(te.defaultAccountOptions.some((a) => /returns/i.test(a))).toBe(false);
  });
});
