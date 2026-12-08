/**
 * The printable invoice: the company's letterhead and bank details, the customer's
 * details, line totals with VAT and WHT, and the balance still due.
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { InvoiceDocument, isPrintableDocumentType } from "@/components/transactions/InvoiceDocument";
import type { CompanyProfile } from "@/lib/company-profile";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { writeRecordCollection } from "@/lib/records-bff";

const company: CompanyProfile = {
  legalName: "Ngozi Foods Ltd",
  rcNumber: "RC 909090",
  tinNumber: "55667788-0001",
  address: "7 Broad Street, Lagos Island, Lagos State, Nigeria",
  senderName: "Ngozi Foods Ltd",
  replyToEmail: "accounts@ngozi.test",
  signatories: [],
  bank: { bankName: "Example Bank", accountName: "Ngozi Foods Ltd", accountNumber: "0123456789" },
};

const invoice = (extra: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: "tx-1",
  typeId: "sales-invoicing",
  reference: "INV-2026-007",
  counterparty: "Chika Foods",
  counterpartyId: "cust-1",
  date: "2026-10-01",
  dueDate: "2026-10-31",
  status: "Posted",
  amountNgn: 107_500,
  vatAmountNgn: 7_500,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "Delivered to Ikeja warehouse",
  lineItems: [
    { id: "l1", description: "Rice (50kg bag)", accountCode: "4010", quantity: 2, unitPriceNgn: 40_000, vatApplicable: true },
    { id: "l2", description: "Delivery", accountCode: "4010", quantity: 1, unitPriceNgn: 20_000, vatApplicable: true },
  ],
  details: { paymentTerms: "Net 30 Days" },
  ...extra,
});

describe("printable invoice", () => {
  it("prints the company letterhead, the customer, the lines and the totals", () => {
    render(
      <InvoiceDocument
        tx={invoice()}
        company={company}
        party={{
          name: "Chika Foods",
          details: { billToContact: "Chika Obi", billingAddress1: "12 Allen Avenue", cityStateZip: "Ikeja, Lagos", email: "billing@chika.test" },
        }}
        balanceDueNgn={57_500}
      />,
    );
    expect(screen.getByRole("heading", { name: "Tax Invoice" })).toBeTruthy();
    expect(screen.getByText("Ngozi Foods Ltd", { selector: "p" })).toBeTruthy();
    expect(screen.getByText(/RC 909090 · TIN 55667788-0001/)).toBeTruthy();
    expect(screen.getAllByText("INV-2026-007")).toHaveLength(2); // number and payment reference
    expect(screen.getByText("31 October 2026")).toBeTruthy();

    const billTo = screen.getByRole("region", { name: "Bill to" });
    expect(within(billTo).getByText("Chika Foods")).toBeTruthy();
    expect(within(billTo).getByText("Attn: Chika Obi")).toBeTruthy();
    expect(within(billTo).getByText("12 Allen Avenue")).toBeTruthy();

    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3); // header + 2 lines
    expect(within(rows[1]!).getByText("₦80,000.00")).toBeTruthy();

    const totals = screen.getByRole("region", { name: "Totals" });
    expect(within(totals).getByText("₦100,000.00")).toBeTruthy(); // subtotal
    expect(within(totals).getByText("₦7,500.00")).toBeTruthy(); // VAT
    expect(within(totals).getByText("₦107,500.00")).toBeTruthy(); // total
    expect(within(totals).getByText("₦57,500.00")).toBeTruthy(); // still due

    expect(screen.getByText("0123456789")).toBeTruthy();
    expect(screen.getByText("Example Bank")).toBeTruthy();
    expect(screen.getByText("Delivered to Ikeja warehouse")).toBeTruthy();
  });

  it("shows WHT withheld by the customer and the amount payable", () => {
    render(
      <InvoiceDocument
        tx={invoice({ vatAmountNgn: 0, whtRatePct: 5, whtAmountNgn: 5_000, amountNgn: 100_000, memo: "Sales Invoice recorded in NairaBooks" })}
        company={company}
      />,
    );
    expect(screen.getByRole("heading", { name: "Invoice" })).toBeTruthy();
    expect(screen.queryByText(/recorded in NairaBooks/)).toBeNull(); // the app's automatic memo is not a customer note
    const totals = screen.getByRole("region", { name: "Totals" });
    expect(within(totals).getByText(/Less WHT \(5%\)/)).toBeTruthy();
    expect(within(totals).getByText("−₦5,000.00")).toBeTruthy();
    expect(within(totals).getByText("₦95,000.00")).toBeTruthy();
  });

  it("marks drafts, titles quotations, and asks for the reference when no bank is set", () => {
    const noBank = { ...company, bank: { bankName: "", accountName: "", accountNumber: "" } };
    const { unmount } = render(<InvoiceDocument tx={invoice({ status: "Draft" })} company={noBank} />);
    expect(screen.getByText("Draft — not yet issued")).toBeTruthy();
    expect(screen.getByText("Please quote INV-2026-007 with your payment.")).toBeTruthy();
    unmount();
    render(<InvoiceDocument tx={invoice({ typeId: "quotes-sales-orders", reference: "QT-1" })} company={noBank} />);
    expect(screen.getByRole("heading", { name: "Quotation" })).toBeTruthy();
    expect(screen.getByText("Prepared for")).toBeTruthy();
    expect(screen.queryByText(/How to pay/)).toBeNull();
  });

  it("only offers printing for customer documents", () => {
    expect(isPrintableDocumentType("sales-invoicing")).toBe(true);
    expect(isPrintableDocumentType("credit-memos")).toBe(true);
    expect(isPrintableDocumentType("bills")).toBe(false);
  });

  it("reads bank details saved in Company Information", async () => {
    const res = registerWorkspaceAccountViaBff(
      JSON.stringify({ fullName: "Bank Owner", email: `bank-${Date.now()}@co.ng`, password: "Bank#2026pass", workspaceName: "Bank Ltd" }),
    );
    const ws = (res.body as { workspace: { id: string } }).workspace.id;
    expect(getCompanyProfile(ws).bank).toEqual({ bankName: "", accountName: "", accountNumber: "" });
    await writeRecordCollection(
      "company-settings",
      ws,
      JSON.stringify({ legalName: "Bank Ltd", bankName: "Example Bank", bankAccountName: "Bank Ltd", bankAccountNumber: "0123456789" }),
    );
    expect(getCompanyProfile(ws).bank).toEqual({ bankName: "Example Bank", accountName: "Bank Ltd", accountNumber: "0123456789" });
  });
});
