import React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  canTransactWith,
  checkCustomerCredit,
  customerInvoiceDefaults,
  discountedPrice,
  parseStrictNaira,
  pricingDiscountPct,
  paymentTermsDays,
  validatePartyForm,
} from "@/components/admin/party-rules";
import { stockItemUnitPrice } from "@/lib/posting-rules";

function customer(details: Record<string, string>, extra: Partial<AdminRecord> = {}): AdminRecord {
  return {
    id: "c1",
    module: "customers",
    name: "Bisi Stores",
    code: "CUS-900",
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 DR",
    contactOrNote: "",
    isActive: true,
    details,
    ...extra,
  } as AdminRecord;
}

const baseForm = {
  module: "customers" as const,
  id: "new-1",
  name: "Ada Traders",
  code: "CUS-901",
  balanceInput: "₦0.00",
  supportsBalance: true,
  isProspect: false,
  details: {},
};

describe("customer record rules", () => {
  it("parses naira amounts strictly", () => {
    expect(parseStrictNaira("₦1,250,000.50")).toBe(1250000.5);
    expect(parseStrictNaira("")).toBe(0);
    expect(parseStrictNaira("abc")).toBeNull();
    expect(parseStrictNaira("-500")).toBe(-500);
  });

  it("blocks missing names, duplicates, bad balances, prospect balances and bad e-mails", () => {
    const others = [customer({})];
    expect(validatePartyForm(baseForm, others)).toEqual([]);
    expect(validatePartyForm({ ...baseForm, name: " " }, others)).toContain("Enter a name.");
    expect(validatePartyForm({ ...baseForm, name: "bisi stores" }, others).join()).toMatch(/already exists/);
    expect(validatePartyForm({ ...baseForm, code: "CUS-900" }, others).join()).toMatch(/already used/);
    expect(validatePartyForm({ ...baseForm, balanceInput: "lots" }, others).join()).toMatch(/must be a number/);
    expect(validatePartyForm({ ...baseForm, balanceInput: "-5000" }, others).join()).toMatch(/can't be negative/);
    expect(
      validatePartyForm({ ...baseForm, balanceInput: "₦5,000", isProspect: true }, others).join(),
    ).toMatch(/prospect can't have an opening balance/);
    expect(validatePartyForm({ ...baseForm, details: { email: "nope" } }, others).join()).toMatch(/valid e-mail/);
    expect(validatePartyForm({ ...baseForm, details: { creditLimit: "x" } }, others).join()).toMatch(/Credit limit/);
  });

  it("turns payment terms, VAT rule and income account into invoice defaults", () => {
    expect(paymentTermsDays("Net 14 Days")).toBe(14);
    expect(paymentTermsDays("Due on Receipt (COD)")).toBe(0);
    const d = customerInvoiceDefaults(
      customer({
        paymentTerms: "Net 7 Days",
        salesTaxRule: "VAT Exempt (Diplomatic / NGO)",
        salesGlAccount: "4020 Corporate Retainer & Supply Revenue",
      }),
      "2026-12-30",
    );
    expect(d).toEqual({
      dueDate: "2027-01-06",
      vatEnabled: false,
      incomeAccount: "4020 Corporate Retainer & Supply Revenue",
    });
    expect(customerInvoiceDefaults(customer({ salesTaxRule: "VAT 7.5% Standard" }), "2026-01-01").vatEnabled).toBe(true);
  });

  it("applies credit hold and credit limit", () => {
    expect(checkCustomerCredit(customer({ creditStatus: "Hold — Cash Only" }), 0, 10).kind).toBe("hold");
    const over = checkCustomerCredit(customer({ creditLimit: "₦100,000" }), 80000, 30000);
    expect(over.kind).toBe("over-limit");
    expect(checkCustomerCredit(customer({ creditLimit: "₦100,000" }), 50000, 30000).kind).toBe("ok");
    expect(checkCustomerCredit(customer({}), 9e9, 1).kind).toBe("ok");
  });

  it("reads the pricing level discount and nets it off the list price", () => {
    expect(pricingDiscountPct("Standard Retail Price")).toBe(0);
    expect(pricingDiscountPct("Corporate Tier A (-8%)")).toBe(8);
    expect(pricingDiscountPct("Wholesale Bulk Tier B (-15%)")).toBe(15);
    expect(pricingDiscountPct(undefined)).toBe(0);
    expect(discountedPrice(12500, 8)).toBe(11500);
    expect(discountedPrice(999.99, 15)).toBe(849.99);
    // A quantity on hand is never read as a price.
    expect(stockItemUnitPrice({ primaryMetricValue: "24 units", details: {} } as never)).toBe(0);
    expect(stockItemUnitPrice({ primaryMetricValue: "24 units", details: { priceLevel1: "₦12,500" } } as never)).toBe(12500);
  });

  it("keeps inactive customers off new transactions and prospects to quotes only", () => {
    expect(canTransactWith(customer({}), "sales-invoicing")).toBe(true);
    expect(canTransactWith(customer({}, { isActive: false }), "sales-invoicing")).toBe(false);
    const prospect = customer({ isProspect: "true" });
    expect(canTransactWith(prospect, "sales-invoicing")).toBe(false);
    expect(canTransactWith(prospect, "quotes-sales-orders")).toBe(true);
  });
});

describe("New Customer form", () => {
  it("refuses to save without a name and stores a clean opening balance", () => {
    resetAdminStore();
    render(<AdminRecordEditorWorkspace mode="create" moduleId="customers" />);
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    const before = loadAdminRecords().length;

    // "Create" is also stopped by the browser's required-field check; "Save & New" is not.
    fireEvent.click(screen.getByRole("button", { name: /Save & New/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/Enter a name/);
    expect(loadAdminRecords().length).toBe(before);

    fireEvent.change(screen.getByLabelText(/Customer Name/i), { target: { value: "Zainab Kitchens" } });
    fireEvent.change(screen.getByLabelText(/^Opening Balance/i), { target: { value: "125000" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Customer/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Zainab Kitchens");
    expect(saved?.primaryMetricValue).toBe("₦125,000.00 DR");
    // No made-up sample values are stored on a new customer.
    expect(saved?.details?.salesRep).toBe("");
    expect(saved?.details?.salesGlAccount).toBe("");
    expect(saved?.details?.creditLimit ?? "").toBe("");
  });

  it("shows Account Number as a text field, not a chart-of-accounts picker", () => {
    resetAdminStore();
    render(<AdminRecordEditorWorkspace mode="create" moduleId="customers" />);
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    expect(screen.getByLabelText(/^Account Number$/i).tagName).toBe("INPUT");
  });
});
