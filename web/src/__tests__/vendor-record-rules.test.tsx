import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  isValidTin,
  isVendorExpenseAccount,
  joinRemitBank,
  paymentTermsDays,
  splitRemitBank,
  validatePartyForm,
  vendorBillDefaults,
  vendorWhtLabel,
  vendorWhtRatePct,
} from "@/components/admin/party-rules";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return {
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 CR",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}

const vendorForm = {
  module: "vendors" as const,
  id: "new-v",
  name: "Lekki Cement Supply",
  code: "VND-950",
  balanceInput: "₦0.00",
  supportsBalance: true,
  isProspect: false,
  details: { whtType: "2% Corporate Supply (NRS)", tinNumber: "12345678-0001" },
};

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe("vendor record rules", () => {
  it("reads the WHT rate and label from the WHT category", () => {
    expect(vendorWhtRatePct("2% Corporate Supply (NRS)")).toBe(2);
    expect(vendorWhtRatePct("5% General Supplies / Contracts")).toBe(5);
    expect(vendorWhtRatePct("10% Professional & Technical Services")).toBe(10);
    expect(vendorWhtRatePct("Exempt — Small Supplier Threshold")).toBe(0);
    expect(vendorWhtRatePct("")).toBeNull();
    expect(vendorWhtLabel("2% Corporate Supply (NRS)")).toBe("WHT 2% · Corporate Supply");
    expect(vendorWhtLabel("Exempt — Small Supplier Threshold")).toBe("WHT Exempt");
  });

  it("checks TIN format and requires a TIN unless WHT is exempt", () => {
    expect(isValidTin("00482910-0001")).toBe(true);
    expect(isValidTin("1234567890")).toBe(true);
    expect(isValidTin("ABC-123")).toBe(false);
    expect(validatePartyForm(vendorForm, [])).toEqual([]);
    const noTin = { ...vendorForm, details: { whtType: "2% Corporate Supply (NRS)" } };
    expect(validatePartyForm(noTin, []).join()).toMatch(/Enter the vendor's TIN/);
    const exempt = { ...vendorForm, details: { whtType: "Exempt — Small Supplier Threshold" } };
    expect(validatePartyForm(exempt, [])).toEqual([]);
    const badTin = { ...vendorForm, details: { ...vendorForm.details, tinNumber: "12-34" } };
    expect(validatePartyForm(badTin, []).join()).toMatch(/not a valid TIN/);
  });

  it("requires a 10-digit NUBAN and splits / joins the remit-to line", () => {
    const bad = { ...vendorForm, details: { ...vendorForm.details, remitAccountNumber: "12345" } };
    expect(validatePartyForm(bad, []).join()).toMatch(/exactly 10 digits/);
    expect(splitRemitBank("Zenith Bank PLC · 1018492011")).toEqual({ bank: "Zenith Bank PLC", account: "1018492011" });
    expect(splitRemitBank("Access Bank")).toEqual({ bank: "Access Bank", account: "" });
    expect(joinRemitBank("GTBank PLC", "0149 284 712")).toBe("GTBank PLC · 0149284712");
  });

  it("lists only expense, cost of sales, inventory and fixed-asset accounts for a vendor", () => {
    const acct = (code: string, name: string, el: string) =>
      rec({ id: code, module: "accounts", name, code, category: el, ifrsElement: el } as AdminRecord);
    expect(isVendorExpenseAccount(acct("6130", "Power & Diesel", "Expenses"))).toBe(true);
    expect(isVendorExpenseAccount(acct("1310", "Merchandise Inventory", "Assets — Current"))).toBe(true);
    expect(isVendorExpenseAccount(acct("1530", "Motor Vehicles", "Assets — Non-Current"))).toBe(true);
    expect(isVendorExpenseAccount(acct("1590", "Accumulated Depreciation — PPE", "Assets — Non-Current"))).toBe(false);
    expect(isVendorExpenseAccount(acct("1110", "Zenith Bank", "Assets — Current"))).toBe(false);
    expect(isVendorExpenseAccount(acct("2110", "Trade Payables", "Liabilities — Current"))).toBe(false);
    expect(isVendorExpenseAccount(acct("4010", "Sales", "Revenue"))).toBe(false);
  });

  it("turns purchase terms, WHT, expense account and TIN into bill defaults", () => {
    expect(paymentTermsDays("Cash on Delivery")).toBe(0);
    expect(paymentTermsDays("50% Deposit")).toBeNull();
    const vendor = rec({
      id: "v1",
      module: "vendors",
      name: "Eko Diesel",
      code: "VND-1",
      details: {
        paymentTerms: "Net 30 Days",
        whtType: "10% Professional & Technical Services",
        expenseAccount: "6130 Power, Diesel & Generator Maintenance",
        tinNumber: "00482910-0001",
      },
    });
    expect(vendorBillDefaults(vendor, "2026-12-01")).toEqual({
      dueDate: "2026-12-31",
      whtRatePct: 10,
      expenseAccount: "6130 Power, Diesel & Generator Maintenance",
      tin: "00482910-0001",
    });
  });
});

describe("New Vendor form", () => {
  it("starts with no expense account, follows the WHT choice, and saves a formatted vendor", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="vendors" />);
    // Nothing typed yet: defaults don't count as configured.
    expect(screen.getByText(/0 detail fields configured/)).toBeTruthy();
    expect(screen.getByLabelText(/^WHT Category$/).textContent).toBe("WHT 2% · Corporate Supply");

    fireEvent.change(screen.getByLabelText(/NRS Withholding Tax/), {
      target: { value: "Exempt — Small Supplier Threshold" },
    });
    expect(screen.getByLabelText(/^WHT Category$/).textContent).toBe("WHT Exempt");

    fireEvent.change(screen.getByLabelText(/Vendor Name/), { target: { value: "Lekki Cement Supply" } });
    fireEvent.change(screen.getByLabelText(/^Opening Balance/), { target: { value: "1250000" } });
    expect(screen.getByText("₦1,250,000.00 CR")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Remittance Bank$/), { target: { value: "Zenith Bank PLC" } });
    fireEvent.change(screen.getByLabelText(/NUBAN Account Number/), { target: { value: "1018492011" } });

    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /Purchase Info/ }));
    const expense = screen.getByLabelText(/Default GL Expense Account/) as HTMLSelectElement;
    expect(expense.value).toBe("");
    const options = Array.from(expense.options).map((o) => o.text);
    expect(options.some((o) => /Trade Accounts Payable|Output VAT|Retained Earnings|Zenith Bank/.test(o))).toBe(false);
    expect(options.some((o) => /6130/.test(o))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Create Vendor/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Lekki Cement Supply");
    expect(saved?.category).toBe("WHT Exempt");
    expect(saved?.primaryMetricValue).toBe("₦1,250,000.00 CR");
    expect(saved?.details?.expenseAccount ?? "").toBe("");
    expect(saved?.details?.remitBank).toBe("Zenith Bank PLC · 1018492011");
  });

  it("flags a saved expense account that isn't in the chart", () => {
    upsertAdminRecord(
      rec({
        id: "v-old",
        module: "vendors",
        name: "Old Sample Vendor",
        code: "VND-951",
        details: { whtType: "Exempt — Small Supplier Threshold", expenseAccount: "6110 — Diesel, Power & Utilities" },
      }),
    );
    render(<AdminRecordEditorWorkspace mode="edit" moduleId="vendors" recordId="v-old" />);
    fireEvent.click(screen.getByRole("tab", { name: /Purchase Info/ }));
    expect(screen.getByTestId("expenseAccount-not-in-chart").textContent).toMatch(/isn't an account in your chart/);
  });

  it("asks before removing, and offers Mark Inactive instead when the vendor has posted bills", () => {
    upsertAdminRecord(rec({ id: "v-free", module: "vendors", name: "Unused Vendor", code: "VND-952", details: { whtType: "Exempt — Small Supplier Threshold" } }));
    upsertAdminRecord(rec({ id: "v-busy", module: "vendors", name: "Busy Vendor", code: "VND-953", details: { whtType: "Exempt — Small Supplier Threshold" } }));
    upsertTransaction({
      id: "tx-busy",
      typeId: "bills",
      reference: "BILL-9",
      counterparty: "Busy Vendor",
      counterpartyId: "v-busy",
      date: "2026-12-01",
      status: "Posted",
      amountNgn: 50000,
      vatAmountNgn: 0,
      whtRatePct: 0,
      whtAmountNgn: 0,
      paymentMethod: "Bank Transfer",
      bankOrGlAccount: "2110 Trade Accounts Payable",
      memo: "",
      lineItems: [],
    });

    const { unmount } = render(<AdminRecordEditorWorkspace mode="edit" moduleId="vendors" recordId="v-busy" />);
    fireEvent.click(screen.getByRole("button", { name: /Remove Record/ }));
    const blocked = screen.getByRole("alertdialog");
    expect(blocked.textContent).toMatch(/1 posted transaction, so it can't be removed/);
    expect(within(blocked).queryByRole("button", { name: /Yes, remove/ })).toBeNull();
    fireEvent.click(within(blocked).getByRole("button", { name: /Mark Inactive/ }));
    const busy = loadAdminRecords().find((r) => r.id === "v-busy");
    expect(busy?.isActive).toBe(false);
    unmount();

    upsertAdminRecord(rec({ id: "v-open", module: "vendors", name: "Opening Vendor", code: "VND-954", primaryMetricValue: "₦75,000.00 CR", details: { whtType: "Exempt — Small Supplier Threshold" } }));
    const second = render(<AdminRecordEditorWorkspace mode="edit" moduleId="vendors" recordId="v-open" />);
    fireEvent.click(screen.getByRole("button", { name: /Remove Record/ }));
    expect(screen.getByRole("alertdialog").textContent).toMatch(/posted opening balance of ₦75,000.00/);
    expect(screen.queryByRole("button", { name: /Yes, remove/ })).toBeNull();
    second.unmount();

    render(<AdminRecordEditorWorkspace mode="edit" moduleId="vendors" recordId="v-free" />);
    fireEvent.click(screen.getByRole("button", { name: /Remove Record/ }));
    expect(loadAdminRecords().some((r) => r.id === "v-free")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Yes, remove/ }));
    expect(loadAdminRecords().some((r) => r.id === "v-free")).toBe(false);
  });
});

describe("a new bill takes the vendor's settings", () => {
  it("fills WHT rate, due date, TIN and expense account when the vendor is picked", async () => {
    upsertAdminRecord(
      rec({
        id: "v-pro",
        module: "vendors",
        name: "Ade Legal Partners",
        code: "VND-960",
        details: {
          paymentTerms: "Net 30 Days",
          whtType: "10% Professional & Technical Services",
          expenseAccount: "6130 Power, Diesel & Generator Maintenance",
          tinNumber: "00482910-0001",
        },
      }),
    );
    render(<TransactionRecordEditorWorkspace mode="create" typeId="bills" />);
    fireEvent.click(await screen.findByRole("button", { name: /^Full Creation$/i }));
    fireEvent.change(document.getElementById("tx-date")!, { target: { value: "2026-12-01" } });
    fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: "Ade Legal Partners" } });
    fireEvent.click(screen.getByRole("option", { name: /Ade Legal Partners/ }));

    const account = screen.getAllByLabelText(/Line 1 Account$/)[0] as HTMLSelectElement;
    expect(account.value).toBe("6130 Power, Diesel & Generator Maintenance");
    const tab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));
    const seen = { wht: false, due: false, tin: false };
    for (const name of [/Details & Lines/, /Tax & Accounting/, /Settlement & Notes/]) {
      tab(name);
      const wht = document.getElementById("tx-wht-rate") as HTMLSelectElement | null;
      const due = document.getElementById("tx-due-date") as HTMLInputElement | null;
      if (wht) (expect(wht.value).toBe("10"), (seen.wht = true));
      if (due) (expect(due.value).toBe("2026-12-31"), (seen.due = true));
      const tin = screen.queryByLabelText(/Supplier TIN/) as HTMLInputElement | null;
      if (tin) (expect(tin.value).toBe("00482910-0001"), (seen.tin = true));
    }
    expect(seen).toEqual({ wht: true, due: true, tin: true });
  });
});
