/**
 * Cheques and direct payouts: the rules in check-rules.ts, and what a cheque posts
 * (posting-rules.ts): the bank picked, bank charges, VAT, WHT per line and doubled without a TIN.
 */
import { describe, expect, it } from "vitest";
import {
  balanceAfterPayment,
  checkMethodOf,
  checkMoney,
  checkSavedDetails,
  checkSaveIssue,
  duplicateChequeLeaf,
  leafFromMethod,
  nextChequeLeaf,
  openBillsNote,
  overdraws,
  type CheckSaveInput,
} from "@/components/transactions/check-rules";
import { buildPostingPlan, cashMovement, computeRecordTotals, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";
import { invoiceCopy } from "@/components/transactions/invoice-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const OPTIONS = [
  { code: "1110", name: "Zenith Bank", kind: "bank" as const, label: "1110 Zenith Bank" },
  { code: "1120", name: "GTBank", kind: "bank" as const, label: "1120 GTBank" },
];

const cheque = (id: string, leaf: string, bank?: string, status = "Posted") =>
  ({
    id,
    typeId: "write-checks",
    reference: `CHK-${id}`,
    status,
    paymentMethod: "Cheque",
    details: { chequeNumber: leaf, ...(bank ? { payFromAccountCode: bank } : {}) },
  }) as unknown as TransactionRecord;

describe("check-rules", () => {
  it("reads older payment methods and the leaf written in them", () => {
    expect(checkMethodOf("Zenith Cheque #004108")).toBe("Cheque");
    expect(checkMethodOf("Instant Direct Transfer")).toBe("Bank transfer (NIP)");
    expect(checkMethodOf("Cash")).toBe("Cash");
    expect(leafFromMethod("Zenith Cheque #004108")).toBe("004108");
    expect(leafFromMethod("Cheque")).toBe("");
  });

  it("works out what the payee receives and what leaves the bank, to the kobo", () => {
    const m = checkMoney({ grandTotal: 107_500.59, whtAmount: 10_000.06 }, 53.75);
    expect(m).toEqual({ grossNgn: 107_500.59, whtNgn: 10_000.06, toPayeeNgn: 97_500.53, bankChargesNgn: 53.75, fromBankNgn: 97_554.28 });
    expect(checkMoney({ grandTotal: 1_000, whtAmount: 0 }, -5).bankChargesNgn).toBe(0);
  });

  it("shows the balance after the payment and warns when it overdraws", () => {
    expect(balanceAfterPayment(50_000, 20_000)).toBe(30_000);
    expect(balanceAfterPayment(null, 20_000)).toBeNull();
    expect(overdraws(10_000, 20_000)).toBe(true);
    expect(overdraws(20_000, 20_000)).toBe(false);
    expect(overdraws(null, 20_000)).toBe(false);
  });

  it("suggests the next leaf per bank and refuses a leaf already used (voided ones too)", () => {
    const records = [cheque("a", "004108", "1110"), cheque("b", "004109", "1110", "Voided"), cheque("c", "120", "1120")];
    expect(nextChequeLeaf(records, "1110", "new")).toBe("004110");
    expect(nextChequeLeaf(records, "1120", "new")).toBe("121");
    expect(nextChequeLeaf([], "1110", "new")).toBeNull();
    expect(duplicateChequeLeaf(records, "1110", "4109", "new")).toMatchObject({ reference: "CHK-b" });
    expect(duplicateChequeLeaf(records, "1120", "004109", "new")).toBeNull();
    // The cheque being edited doesn't clash with itself.
    expect(duplicateChequeLeaf(records, "1110", "004108", "a")).toBeNull();
    // An older cheque saved without a bank counts on every bank.
    expect(duplicateChequeLeaf([cheque("old", "777")], "1120", "777", "new")).not.toBeNull();
  });

  const base: CheckSaveInput = {
    status: "Posted",
    method: "Cheque",
    payFromCode: "1110",
    payFromRequired: true,
    payFromOptions: OPTIONS,
    chequeNumber: "004110",
    duplicateLeaf: null,
    lines: [{ description: "Office rent", unitPriceNgn: 100_000, accountCode: "6120 Rent" }],
    purchaseAccountCodes: new Set(["6120", "1310"]),
  };

  it("lets a complete cheque post and says what is missing otherwise", () => {
    expect(checkSaveIssue(base)).toBeNull();
    expect(checkSaveIssue({ ...base, lines: [{ description: " ", unitPriceNgn: 5, accountCode: "" }] })).toMatch(/Line 1 needs a description/);
    expect(checkSaveIssue({ ...base, chequeNumber: "" })).toMatch(/cheque number/);
    expect(checkSaveIssue({ ...base, duplicateLeaf: { reference: "CHK-1" } })).toMatch(/already used on CHK-1/);
    expect(checkSaveIssue({ ...base, payFromCode: "" })).toMatch(/Pick the bank or cash account/);
    expect(checkSaveIssue({ ...base, payFromCode: "", payFromRequired: false })).toBeNull();
    expect(checkSaveIssue({ ...base, lines: [{ description: "x", unitPriceNgn: 1, accountCode: "1110 Zenith Bank" }] })).toMatch(
      /Line 1 is on 1110 Zenith Bank, which can't take a payment out/,
    );
    // A transfer needs no cheque number; a draft needs only described lines.
    expect(checkSaveIssue({ ...base, method: "Bank transfer (NIP)", chequeNumber: "" })).toBeNull();
    expect(checkSaveIssue({ ...base, status: "Draft", chequeNumber: "", payFromCode: "" })).toBeNull();
  });

  it("saves the bank's name beside its code and only the reference the method uses", () => {
    expect(checkSavedDetails({ payFromAccountCode: "1120", chequeNumber: "1", bankReference: "x", bankChargesNgn: "" }, "Cheque", OPTIONS)).toEqual({
      payFromAccountCode: "1120",
      payFromAccountLabel: "1120 GTBank",
      chequeNumber: "1",
    });
    expect(checkSavedDetails({ chequeNumber: "1", bankReference: "NIP-9" }, "Bank transfer (NIP)", OPTIONS)).toEqual({ bankReference: "NIP-9" });
  });

  it("points to the payee's unpaid bills", () => {
    expect(openBillsNote("Eko Diesel", [{ outstandingNgn: 1_000 }, { outstandingNgn: 2_500.5 }, { outstandingNgn: 0 }])).toEqual({
      count: 2,
      totalNgn: 3_500.5,
      href: "/transactions/payments/new?party=Eko%20Diesel",
    });
    expect(openBillsNote("Eko Diesel", [])).toBeNull();
    expect(openBillsNote(" ", [{ outstandingNgn: 1 }])).toBeNull();
  });

  it("doesn't copy the cheque leaf or bank reference to a repeated payment", () => {
    const copy = invoiceCopy(
      { id: "a", date: "2026-12-01", counterparty: "Landlord", vatAmountNgn: 0, whtRatePct: 10, memo: "", lineItems: [], details: { chequeNumber: "1", bankReference: "r", payFromAccountCode: "1110", repeatEvery: "Monthly" } },
      { repeat: true, today: "2026-12-22", newLineId: (i) => `l${i}` },
    );
    expect(copy.details).toEqual({ payFromAccountCode: "1110", repeatEvery: "Monthly", repeatedFromId: "a" });
    expect(copy.date).toBe("2027-01-01");
  });
});

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1120", name: "GTBank Operations", category: "ASSET" },
  { code: "2215", name: "Recoverable Input VAT", category: "ASSET" },
  { code: "2220", name: "Withholding Tax (WHT) Payable", category: "LIABILITY" },
  { code: "6120", name: "Occupancy & Rent Expense", category: "EXPENSE" },
  { code: "6150", name: "Bank Charges", category: "EXPENSE" },
];

const tx = (over: Partial<PostingTransactionInput> = {}): PostingTransactionInput => ({
  typeId: "write-checks",
  reference: "CHK-2026-001",
  counterparty: "Landlord",
  date: "2026-12-22",
  status: "Posted",
  vatEnabled: true,
  whtRatePct: 10,
  lineItems: [{ description: "Rent", accountCode: "6120", quantity: 1, unitPriceNgn: 100_000.55, vatApplicable: true }],
  ...over,
});
function net(t: PostingTransactionInput, code: string): number {
  const p = buildPostingPlan(t, { chart: CHART, history: [] });
  if (p.kind !== "post") throw new Error(JSON.stringify(p));
  expect(p.lines.reduce((s, l) => s + l.debitKobo - l.creditKobo, 0)).toBe(0);
  return p.lines.filter((l) => l.accountCode === code).reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) / 100;
}

describe("what a cheque posts", () => {
  it("credits the bank picked on the cheque, VAT on the amount, WHT before VAT, to the kobo", () => {
    const t = tx({ details: { payFromAccountCode: "1120" } });
    expect(net(t, "6120")).toBe(100_000.55);
    expect(net(t, "2215")).toBe(7_500.04);
    expect(net(t, "2220")).toBe(-10_000.06);
    expect(net(t, "1120")).toBe(-97_500.53);
    expect(net(t, "1110")).toBe(0);
  });

  it("uses the usual bank for older cheques and for a code that isn't a bank in the chart", () => {
    expect(net(tx(), "1110")).toBe(-97_500.53);
    expect(net(tx({ details: { payFromAccountCode: "6120" } }), "1110")).toBe(-97_500.53);
  });

  it("books bank charges as an expense taken from the same bank, and counts them as cash out", () => {
    const t = tx({ whtRatePct: 0, vatEnabled: false, details: { payFromAccountCode: "1120", bankChargesNgn: "53.75" } });
    expect(net(t, "1120")).toBe(-100_054.3);
    expect(net(t, "6150")).toBe(53.75);
    expect(cashMovement({ typeId: "write-checks", status: "Posted", amountNgn: 100_000.55, whtAmountNgn: 0, details: { bankChargesNgn: "53.75" } }).outNgn).toBe(100_054.3);
  });

  it("takes WHT at each line's own rate, and doubles it when the payee has no TIN", () => {
    const lines = [
      { description: "Rent", accountCode: "6120", quantity: 1, unitPriceNgn: 100_000, vatApplicable: false, whtRatePct: 10 as const },
      { description: "Repairs", accountCode: "6120", quantity: 1, unitPriceNgn: 40_000, vatApplicable: false, whtRatePct: 5 as const },
      { description: "Sundry", accountCode: "6120", quantity: 1, unitPriceNgn: 10_000, vatApplicable: false },
    ];
    expect(computeRecordTotals(tx({ whtRatePct: 2, lineItems: lines })).whtAmount).toBe(10_000 + 2_000 + 200);
    expect(computeRecordTotals(tx({ whtRatePct: 2, lineItems: lines, details: { whtDoubled: "true" } })).whtAmount).toBe(24_400);
  });

  it("a draft posts nothing and a void reverses", () => {
    expect(buildPostingPlan(tx({ status: "Draft" }), { chart: CHART, history: [] }).kind).not.toBe("post");
    expect(buildPostingPlan(tx({ status: "Voided" }), { chart: CHART, history: [] }).kind).not.toBe("post");
  });
});
