/** The printed payment run: the payment list, then one remittance advice per supplier (B4). */
import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PrintDocument } from "@/components/transactions/print/documents";
import { isPrintableDocumentType } from "@/components/transactions/print/print-documents";
import type { CompanyProfile } from "@/lib/company-profile";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const company: CompanyProfile = {
  legalName: "Ngozi Foods Ltd",
  rcNumber: "RC 909090",
  tinNumber: "55667788-0001",
  address: "7 Broad Street, Lagos Island",
  senderName: "Ngozi Foods Ltd",
  replyToEmail: "accounts@ngozi.test",
  signatories: [],
  bank: { bankName: "Example Bank", accountName: "Ngozi Foods Ltd", accountNumber: "0123456789" },
};

const run: TransactionRecord = {
  id: "run-1",
  typeId: "select-for-payment",
  reference: "RUN-2026-004",
  counterparty: "Friday supplier payments",
  date: "2026-12-22",
  dueDate: "2026-12-22",
  status: "Posted",
  amountNgn: 117_500,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 5_000,
  paymentMethod: "Bank bulk upload",
  bankOrGlAccount: "",
  memo: "",
  lineItems: [
    { id: "a", description: "BIL-011 · Eko Diesel", accountCode: "", quantity: 1, unitPriceNgn: 107_500, vatApplicable: false, selected: true, linkedTxId: "b1", supplier: "Eko Diesel", whtBaseRatio: 100_000 / 107_500, whtRatePct: 5 },
    { id: "b", description: "BIL-012 · Surulere Print", accountCode: "", quantity: 1, unitPriceNgn: 10_000, vatApplicable: false, selected: true, linkedTxId: "b2", supplier: "Surulere Print" },
  ],
  details: { approvedBy: "Ada Obi" },
};

describe("printed payment run", () => {
  it("lists each supplier's transfer, then a remittance advice for each", () => {
    expect(isPrintableDocumentType("select-for-payment")).toBe(true);
    render(
      <PrintDocument
        tx={run}
        company={company}
        supplierBanks={{ "eko diesel": { bankName: "Zenith Bank PLC", accountNumber: "1018492011", accountName: "Eko Diesel" } }}
      />,
    );
    const list = screen.getByRole("article", { name: "Payment Run RUN-2026-004" });
    expect(within(list).getByText("Zenith Bank PLC · 1018492011")).toBeTruthy();
    expect(within(list).getByText("No bank details in Admin")).toBeTruthy();
    expect(within(list).getAllByText("₦112,500.00").length).toBeGreaterThan(0); // leaves the bank

    const eko = screen.getByRole("article", { name: "Remittance advice for Eko Diesel" });
    expect(within(eko).getByText("BIL-011")).toBeTruthy();
    expect(within(eko).getAllByText("₦5,000.00").length).toBeGreaterThan(0); // WHT held back
    expect(within(eko).getAllByText("₦102,500.00").length).toBeGreaterThan(0); // sent
    expect(within(eko).getByText(/WHT credit note follows/)).toBeTruthy();
    expect(screen.getByRole("article", { name: "Remittance advice for Surulere Print" })).toBeTruthy();
  });
});
