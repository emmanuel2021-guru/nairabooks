/**
 * Printed documents beyond invoices: receipts (A4 and POS), payment vouchers, purchase
 * orders, debit notes, goods received notes, payslips and journal vouchers.
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PrintDocument } from "@/components/transactions/print/documents";
import { PosReceipt } from "@/components/transactions/print/PosReceipt";
import { nairaInWords } from "@/components/transactions/print/parts";
import { isPrintableDocumentType, supportsPosReceipt } from "@/components/transactions/print/print-documents";
import type { CompanyProfile } from "@/lib/company-profile";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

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

const line = (extra: Partial<TransactionLineItem>): TransactionLineItem => ({
  id: Math.random().toString(36).slice(2),
  description: "",
  accountCode: "",
  quantity: 1,
  unitPriceNgn: 0,
  vatApplicable: false,
  ...extra,
});

const tx = (extra: Partial<TransactionRecord>): TransactionRecord => ({
  id: "tx-1",
  typeId: "sales-invoicing",
  reference: "REF-1",
  counterparty: "Chika Foods",
  date: "2026-11-02",
  status: "Posted",
  amountNgn: 0,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "Bank transfer",
  bankOrGlAccount: "",
  memo: "",
  lineItems: [],
  ...extra,
});

describe("which records print", () => {
  it("offers A4 printing for customer, supplier, payroll and journal documents, and POS for receipts and invoices", () => {
    for (const id of ["receive-money", "purchase-orders", "payments", "write-checks", "vendor-credit-memos", "purchases-receive-inventory", "payroll-entry", "general-journal"]) {
      expect(isPrintableDocumentType(id)).toBe(true);
    }
    expect(isPrintableDocumentType("bills")).toBe(false);
    expect(supportsPosReceipt("receive-money")).toBe(true);
    expect(supportsPosReceipt("sales-invoicing")).toBe(true);
    expect(supportsPosReceipt("payments")).toBe(false);
  });
});

describe("amount in words", () => {
  it("writes naira and kobo the way vouchers do", () => {
    expect(nairaInWords(64_500)).toBe("Sixty-four thousand, five hundred naira only");
    expect(nairaInWords(1_250_000.5)).toBe("One million, two hundred and fifty thousand naira, fifty kobo only");
    expect(nairaInWords(105)).toBe("One hundred and five naira only");
  });
});

describe("receipt", () => {
  const receipt = tx({
    typeId: "receive-money",
    reference: "RCT-001",
    details: { bankReference: "NIP-123" },
    lineItems: [
      line({ entryKind: "invoice-link", description: "INV-2026-001", unitPriceNgn: 30_000, linkedTxId: "inv-1", selected: true }),
      line({ entryKind: "invoice-link", description: "INV-2026-002", unitPriceNgn: 9_999, linkedTxId: "inv-2", selected: false }),
      line({ entryKind: "manual-item", description: "Bag of rice", quantity: 2, unitPriceNgn: 10_000 }),
    ],
  });

  it("lists what was paid, what is still owed on each invoice, and the amount in words", () => {
    render(<PrintDocument tx={receipt} company={company} remainingByDocument={{ "inv-1": 34_500 }} />);
    expect(screen.getByRole("heading", { name: "Receipt" })).toBeTruthy();
    expect(screen.getByText("Payment for invoice INV-2026-001")).toBeTruthy();
    expect(screen.queryByText(/INV-2026-002/)).toBeNull(); // not ticked on this receipt
    expect(screen.getByText("Bag of rice")).toBeTruthy();
    expect(screen.getByText("₦34,500.00")).toBeTruthy();
    const totals = screen.getByRole("region", { name: "Totals" });
    expect(within(totals).getByText("₦50,000.00")).toBeTruthy();
    expect(screen.getByText("Fifty thousand naira only")).toBeTruthy();
    expect(screen.getByText("NIP-123")).toBeTruthy();
  });

  it("fits on a POS slip with the amount paid and how", () => {
    render(<PosReceipt tx={receipt} company={company} paperWidth={58} />);
    const slip = screen.getByRole("article");
    expect(slip.style.width).toBe("48mm");
    expect(within(slip).getByText("RECEIPT")).toBeTruthy();
    expect(within(slip).getByText("Inv INV-2026-001")).toBeTruthy();
    expect(within(slip).getByText("2 x ₦10,000.00")).toBeTruthy();
    expect(within(slip).getByText("PAID")).toBeTruthy();
    expect(within(slip).getAllByText("₦50,000.00").length).toBeGreaterThan(0);
    expect(within(slip).getByText("Bank transfer")).toBeTruthy();
  });

  it("prints an invoice slip at 80 mm with the balance due and where to pay", () => {
    const invoice = tx({ reference: "INV-9", lineItems: [line({ description: "Catering", unitPriceNgn: 60_000, vatApplicable: true })], vatAmountNgn: 4_500 });
    render(<PosReceipt tx={invoice} company={company} paperWidth={80} balanceDueNgn={64_500} />);
    const slip = screen.getByRole("article");
    expect(slip.style.width).toBe("72mm");
    expect(within(slip).getByText("TAX INVOICE")).toBeTruthy();
    expect(within(slip).getByText("BALANCE DUE")).toBeTruthy();
    expect(within(slip).getByText("0123456789")).toBeTruthy();
  });
});

describe("supplier and internal documents", () => {
  it("prints a payment voucher with WHT deducted, net paid in words and four sign-offs", () => {
    render(
      <PrintDocument
        tx={tx({
          typeId: "write-checks",
          reference: "CHQ-004109",
          counterparty: "Signage Agency",
          whtRatePct: 5,
          details: { chequeNumber: "004109" },
          lineItems: [line({ description: "Billboard permit", unitPriceNgn: 100_000 })],
        })}
        company={company}
        party={{ name: "Signage Agency", details: { remitBank: "Example Bank 0011223344" } }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Payment Voucher" })).toBeTruthy();
    expect(screen.getByText("Bank: Example Bank 0011223344")).toBeTruthy();
    expect(screen.getByText("−₦5,000.00")).toBeTruthy();
    expect(screen.getByText("₦95,000.00")).toBeTruthy();
    expect(screen.getByText("Ninety-five thousand naira only")).toBeTruthy();
    const signatures = screen.getByRole("region", { name: "Signatures" });
    expect(within(signatures).getByText("Approved by")).toBeTruthy();
    expect(within(signatures).getByText("Received by (payee)")).toBeTruthy();
  });

  it("prints a purchase order to the supplier with the delivery address and no bank details", () => {
    render(
      <PrintDocument
        tx={tx({
          typeId: "purchase-orders",
          reference: "PO-12",
          counterparty: "Dangote Depot",
          dueDate: "2026-11-20",
          details: { shipToWarehouse: "Ikeja Warehouse" },
          lineItems: [line({ description: "Cement", quantity: 10, unitPriceNgn: 9_000 })],
        })}
        company={company}
      />,
    );
    expect(screen.getByRole("heading", { name: "Purchase Order" })).toBeTruthy();
    expect(screen.getByText("Supplier")).toBeTruthy();
    expect(screen.getByText("Ikeja Warehouse")).toBeTruthy();
    expect(screen.getByText("Expected by")).toBeTruthy();
    expect(screen.queryByText("How to pay")).toBeNull();
    expect(screen.getByText("Authorised by")).toBeTruthy();
  });

  it("titles a vendor credit memo as a debit note", () => {
    render(<PrintDocument tx={tx({ typeId: "vendor-credit-memos", reference: "VCM-1" })} company={company} />);
    expect(screen.getByRole("heading", { name: "Debit Note" })).toBeTruthy();
  });

  it("prints a goods received note with quantities and store sign-offs", () => {
    render(
      <PrintDocument
        tx={tx({ typeId: "purchases-receive-inventory", reference: "GRN-3", lineItems: [line({ description: "Rice 50kg", quantity: 20, unitPriceNgn: 40_000 })] })}
        company={company}
      />,
    );
    expect(screen.getByRole("heading", { name: "Goods Received Note" })).toBeTruthy();
    expect(screen.getByText("Qty received")).toBeTruthy();
    expect(screen.getByText("₦800,000.00", { selector: "dd" })).toBeTruthy();
    expect(screen.getByText("Storekeeper")).toBeTruthy();
  });

  it("prints a payslip with earnings, statutory deductions and net pay", () => {
    render(
      <PrintDocument
        tx={tx({
          typeId: "payroll-entry",
          reference: "PAY-11",
          counterparty: "Amina Mohammed — Senior Accountant",
          details: { basicSalary: "200000", housingAllowance: "100000", transportAllowance: "50000", payeTax: "30000" },
        })}
        company={company}
        party={{ name: "Amina Mohammed", details: { department: "Finance", rsaPin: "PEN100000000001" } }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Payslip" })).toBeTruthy();
    expect(screen.getByText("November 2026")).toBeTruthy();
    expect(screen.getByText("Senior Accountant")).toBeTruthy();
    expect(screen.getByText("₦350,000.00")).toBeTruthy(); // gross
    expect(screen.getByText("₦28,000.00")).toBeTruthy(); // 8% pension
    expect(screen.getByText("₦5,000.00")).toBeTruthy(); // NHF 2.5% of basic
    // Net = 350,000 - 28,000 - 5,000 - 30,000
    expect(screen.getByText("₦287,000.00")).toBeTruthy();
  });

  it("prints a journal voucher with balanced debits and credits", () => {
    render(
      <PrintDocument
        tx={tx({
          typeId: "general-journal",
          reference: "JV-7",
          counterparty: "Monthly depreciation",
          lineItems: [
            line({ accountCode: "6300", description: "Depreciation", debitNgn: 25_000 }),
            line({ accountCode: "1590", description: "Accumulated depreciation", creditNgn: 25_000 }),
          ],
        })}
        company={company}
      />,
    );
    expect(screen.getByRole("heading", { name: "Journal Voucher" })).toBeTruthy();
    expect(screen.getByText("Monthly depreciation")).toBeTruthy();
    expect(screen.getAllByText("₦25,000.00")).toHaveLength(4); // two lines + two totals
  });
});

describe("bank deposit slip", () => {
  it("prints the bank, the ticked items with where they came from, charges, the cash count and the net banked", () => {
    expect(isPrintableDocumentType("select-for-deposit")).toBe(true);
    expect(supportsPosReceipt("select-for-deposit")).toBe(false);
    render(
      <PrintDocument
        tx={tx({
          typeId: "select-for-deposit",
          reference: "DEP-2026-004",
          counterparty: "Zenith Bank Operating Account",
          paymentMethod: "Cash and cheques over the counter",
          details: { depositAccountCode: "1110", tellerNumber: "ZNB-88", bankChargesNgn: "250", cashCount: '{"1000":30}' },
          lineItems: [
            line({ description: "REC-2026-001 · Walk-in · Cash", accountCode: "1105 Cash in Hand", unitPriceNgn: 30_000, selected: true }),
            line({ description: "Left off the slip", accountCode: "1105 Cash in Hand", unitPriceNgn: 9_999, selected: false }),
          ],
        })}
        company={company}
      />,
    );
    expect(screen.getByRole("heading", { name: "Bank Deposit Slip" })).toBeTruthy();
    expect(screen.getByText("Zenith Bank Operating Account")).toBeTruthy();
    expect(screen.getByText("ZNB-88")).toBeTruthy();
    expect(screen.getByText("REC-2026-001 · Walk-in · Cash")).toBeTruthy();
    expect(screen.queryByText("Left off the slip")).toBeNull();
    expect(screen.getByText("−₦250.00")).toBeTruthy();
    expect(screen.getByText("₦29,750.00")).toBeTruthy(); // into the bank
    expect(screen.getByText("₦1,000")).toBeTruthy(); // cash count row
  });
});

describe("cheque void voucher", () => {
  it("prints the cheque voided, the reason and the cheque's entry turned round", () => {
    const reversal = [
      { account: "1110 Zenith Bank", memo: "Void: Cheque", debit: 102_550, credit: 0 },
      { account: "6120 Rent", memo: "Void: Rent", debit: 0, credit: 102_550 },
    ];
    expect(isPrintableDocumentType("void-checks")).toBe(true);
    render(
      <PrintDocument
        tx={tx({
          typeId: "void-checks",
          reference: "VOID-2026-001",
          counterparty: "Eko Diesel & Haulage Ltd",
          date: "2026-12-23",
          amountNgn: 102_550,
          lineItems: [line({ description: "Void of cheque 004101", unitPriceNgn: 102_550 })],
          details: {
            originalTxId: "chk-1",
            originalRef: "CHK-2026-001",
            originalDate: "2026-12-01",
            originalChequeNumber: "004101",
            originalBank: "1110 Zenith Bank",
            originalVoucherNumber: "JV-2026-0026",
            voidReason: "Wrong payee name",
            reversalVoucherNumber: "JV-2026-0099",
            reversalJournal: JSON.stringify(reversal),
          },
        })}
        company={company}
      />,
    );
    expect(screen.getAllByText("Cheque Void Voucher").length).toBeGreaterThan(0);
    expect(screen.getByText("JV-2026-0099")).toBeTruthy();
    expect(screen.getByText(/Cheque 004101 · CHK-2026-001/)).toBeTruthy();
    expect(screen.getByText(/entry JV-2026-0026/)).toBeTruthy();
    expect(screen.getByText("Wrong payee name")).toBeTruthy();
    expect(screen.getByText("Void: Cheque")).toBeTruthy();
    expect(screen.getAllByText("₦102,550.00").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("Back into the bank")).toBeTruthy();
  });
});
