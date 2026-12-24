/**
 * Voiding a cheque: the rules in cheque-void-rules.ts (which cheques can be voided, stale
 * cheques, the void date, what must be filled in, what is saved, void and reissue).
 */
import { describe, expect, it } from "vitest";
import {
  chequeBank,
  chequeVoidBlocker,
  chequeVoidDetails,
  chequeVoidLine,
  chequeVoidSaveIssue,
  existingVoidFor,
  inClosedPeriod,
  isChequeRecord,
  isLinkedVoid,
  isStale,
  parseJournal,
  reissueCopy,
  reissueHref,
  reverseJournal,
  searchCheques,
  staleCheques,
  staleFrom,
  voidableCheques,
  voidDateAdvice,
  voidedCheque,
  type ChequeVoidSaveInput,
} from "@/components/transactions/cheque-void-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const TODAY = "2026-12-23";

const line = (amount: number, extra: Partial<TransactionRecord["lineItems"][number]> = {}) => ({
  id: "l1",
  description: "Diesel",
  accountCode: "6100 Fuel",
  quantity: 1,
  unitPriceNgn: amount,
  vatApplicable: false,
  selected: true,
  ...extra,
});

function cheque(over: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "chk-1",
    typeId: "write-checks",
    reference: "CHK-2026-001",
    counterparty: "Eko Diesel & Haulage Ltd",
    date: "2026-12-01",
    status: "Posted",
    amountNgn: 107_500,
    vatAmountNgn: 7_500,
    whtRatePct: 5,
    whtAmountNgn: 5_000,
    paymentMethod: "Cheque",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [line(100_000)],
    details: { chequeNumber: "004101", payFromAccountCode: "1110", payFromAccountLabel: "1110 Zenith Bank", bankChargesNgn: "50" },
    voucherNumber: "JV-2026-0026",
    ...over,
  };
}

function voidRec(over: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    ...cheque(),
    id: "void-1",
    typeId: "void-checks",
    reference: "VOID-2026-001",
    status: "Posted",
    details: { originalTxId: "chk-1" },
    ...over,
  };
}

const PERIODS = [
  { startDate: "2025-01-01", endDate: "2025-12-31", status: "CLOSED" },
  { startDate: "2026-01-01", endDate: "2026-12-31", status: "OPEN" },
];

describe("which records are cheques", () => {
  it("takes cheques and bank drafts, not transfers or cash", () => {
    expect(isChequeRecord(cheque())).toBe(true);
    expect(isChequeRecord(cheque({ paymentMethod: "Stopped Bank Draft", details: {} }))).toBe(true);
    expect(isChequeRecord(cheque({ paymentMethod: "Bank transfer (NIP)", details: {} }))).toBe(false);
    expect(isChequeRecord(cheque({ paymentMethod: "Cash", details: {} }))).toBe(false);
    expect(isChequeRecord(cheque({ typeId: "payments" }))).toBe(true);
    expect(isChequeRecord(cheque({ typeId: "bills" }))).toBe(false);
    // An older cheque with the leaf written in its method.
    expect(isChequeRecord(cheque({ paymentMethod: "Zenith Cheque #004108", details: {} }))).toBe(true);
  });

  it("tells a linked void from an older free-standing one", () => {
    expect(isLinkedVoid(voidRec())).toBe(true);
    expect(isLinkedVoid(voidRec({ details: {} }))).toBe(false);
    expect(isLinkedVoid(cheque())).toBe(false);
  });
});

describe("stale cheques (six months)", () => {
  it("dates six calendar months on, rolling back past month end", () => {
    expect(staleFrom("2026-06-23")).toBe("2026-12-23");
    expect(staleFrom("2026-08-31")).toBe("2027-02-28");
    expect(staleFrom("2026-09-15")).toBe("2027-03-15");
    expect(staleFrom("bad")).toBe("");
  });

  it("is stale on the day it turns six months old, not before", () => {
    expect(isStale("2026-06-23", TODAY)).toBe(true);
    expect(isStale("2026-06-24", TODAY)).toBe(false);
  });
});

describe("which cheques can be voided", () => {
  it("lists posted, uncleared cheques oldest first, with what left the bank", () => {
    const records = [
      cheque(),
      cheque({ id: "chk-0", reference: "CHK-2026-000", date: "2026-05-02" }),
      cheque({ id: "chk-draft", status: "Draft" }),
      cheque({ id: "chk-void", status: "Voided" }),
      cheque({ id: "chk-cleared", details: { chequeNumber: "004102", clearedOn: "2026-12-10" } }),
      cheque({ id: "chk-nip", paymentMethod: "Bank transfer (NIP)", details: {} }),
    ];
    const list = voidableCheques(records, TODAY, "");
    expect(list.map((c) => c.id)).toEqual(["chk-0", "chk-1"]);
    // 107,500 less 5,000 WHT plus ₦50 charges.
    expect(list[1]).toMatchObject({ amountNgn: 102_550, chequeNumber: "004101", bank: "1110 Zenith Bank", stale: false });
    expect(list[0]!.stale).toBe(true);
    expect(staleCheques(list).map((c) => c.id)).toEqual(["chk-0"]);
  });

  it("leaves out a cheque another void is already on, but not the void being edited", () => {
    const records = [cheque(), voidRec({ status: "Draft" })];
    expect(voidableCheques(records, TODAY, "")).toEqual([]);
    expect(voidableCheques(records, TODAY, "void-1").map((c) => c.id)).toEqual(["chk-1"]);
    expect(existingVoidFor("chk-1", records, "")).toEqual({ id: "void-1", reference: "VOID-2026-001", status: "Draft" });
  });

  it("explains why a cheque can't be voided", () => {
    expect(chequeVoidBlocker(cheque({ status: "Voided", details: { voidedByRef: "VOID-9" } }), [], "")).toBe(
      "CHK-2026-001 is already voided by VOID-9.",
    );
    // The same void being saved again (after a failed save) may go on.
    expect(chequeVoidBlocker(cheque({ status: "Voided", details: { voidedByTxId: "void-1" } }), [], "void-1")).toBeNull();
    expect(chequeVoidBlocker(cheque({ status: "Cleared" }), [], "")).toMatch(/cleared the bank/);
    expect(chequeVoidBlocker(cheque({ status: "Draft" }), [], "")).toMatch(/draft/);
  });

  it("finds a cheque by number without its leading zeros, payee, reference or amount", () => {
    const list = voidableCheques([cheque(), cheque({ id: "c2", reference: "CHK-2026-002", counterparty: "Ikeja Packaging Hub", details: { chequeNumber: "004200" } })], TODAY, "");
    expect(searchCheques(list, "4101").map((c) => c.id)).toEqual(["chk-1"]);
    expect(searchCheques(list, "ikeja").map((c) => c.id)).toEqual(["c2"]);
    expect(searchCheques(list, "chk-2026-002").map((c) => c.id)).toEqual(["c2"]);
    expect(searchCheques(list, "102,550").map((c) => c.id)).toEqual(["chk-1"]);
    expect(searchCheques(list, "  ")).toHaveLength(2);
  });
});

describe("the void date", () => {
  it("suggests today, and offers the cheque's date while its year is open", () => {
    expect(voidDateAdvice("2026-12-01", TODAY, PERIODS)).toEqual({ suggested: TODAY, chequeYearClosed: false, canUseChequeDate: true });
    expect(voidDateAdvice("2025-11-30", TODAY, PERIODS)).toEqual({ suggested: TODAY, chequeYearClosed: true, canUseChequeDate: false });
    expect(voidDateAdvice(TODAY, TODAY, PERIODS).canUseChequeDate).toBe(false);
  });

  it("knows a closed year", () => {
    expect(inClosedPeriod("2025-06-01", PERIODS)).toBe(true);
    expect(inClosedPeriod("2026-06-01", PERIODS)).toBe(false);
    expect(inClosedPeriod("2027-06-01", PERIODS)).toBe(false);
  });
});

describe("before a void is saved", () => {
  const base: ChequeVoidSaveInput = {
    status: "Posted",
    cheque: cheque(),
    chequeMissing: false,
    blocker: null,
    reason: "Spoiled leaf",
    voidDate: TODAY,
    periods: PERIODS,
  };

  it("needs the cheque, a reason and a date in an open year on or after the cheque", () => {
    expect(chequeVoidSaveIssue(base)).toBeNull();
    expect(chequeVoidSaveIssue({ ...base, cheque: null })).toBe("Pick the cheque to void.");
    expect(chequeVoidSaveIssue({ ...base, reason: " " })).toMatch(/Say why/);
    expect(chequeVoidSaveIssue({ ...base, voidDate: "" })).toBe("Enter the void date.");
    expect(chequeVoidSaveIssue({ ...base, voidDate: "2026-11-30" })).toMatch(/can't be before the cheque's date/);
    expect(chequeVoidSaveIssue({ ...base, cheque: cheque({ date: "2025-11-01" }), voidDate: "2025-12-01" })).toMatch(/closed financial year/);
    expect(chequeVoidSaveIssue({ ...base, blocker: "Already voided." })).toBe("Already voided.");
    expect(chequeVoidSaveIssue({ ...base, chequeMissing: true })).toMatch(/isn't in NairaBooks/);
  });

  it("lets a draft be saved with only the cheque picked", () => {
    expect(chequeVoidSaveIssue({ ...base, status: "Draft", reason: "", voidDate: "" })).toBeNull();
    expect(chequeVoidSaveIssue({ ...base, status: "Draft", cheque: null })).toBe("Pick the cheque to void.");
  });
});

describe("what a void saves", () => {
  const journal = [
    { account: "6100 Fuel", memo: "Purchase", debit: 100_000, credit: 0 },
    { account: "1110 Zenith Bank", memo: "Cheque", debit: 0, credit: 102_550 },
  ];

  it("turns the cheque's entry round", () => {
    expect(reverseJournal(journal)).toEqual([
      { account: "6100 Fuel", memo: "Void: Purchase", debit: 0, credit: 100_000 },
      { account: "1110 Zenith Bank", memo: "Void: Cheque", debit: 102_550, credit: 0 },
    ]);
    expect(parseJournal(JSON.stringify(reverseJournal(journal)))).toEqual(reverseJournal(journal));
    expect(parseJournal("not json")).toEqual([]);
    expect(parseJournal(undefined)).toEqual([]);
  });

  it("keeps the cheque, the reason and the reversed entry", () => {
    const d = chequeVoidDetails(cheque(), { reason: " Wrong payee ", chequeJournal: journal, reversalVoucherNumber: "JV-9" });
    expect(d).toMatchObject({
      originalTxId: "chk-1",
      originalTypeId: "write-checks",
      originalRef: "CHK-2026-001",
      originalDate: "2026-12-01",
      originalChequeNumber: "004101",
      originalBank: "1110 Zenith Bank",
      originalVoucherNumber: "JV-2026-0026",
      voidReason: "Wrong payee",
      reversalVoucherNumber: "JV-9",
    });
    expect(parseJournal(d.reversalJournal)[1]).toMatchObject({ debit: 102_550, credit: 0 });
  });

  it("shows one line for what came back into the bank, to the kobo", () => {
    const l = chequeVoidLine(cheque({ amountNgn: 1000.555, whtAmountNgn: 0, details: { chequeNumber: "7" } }), "line-1");
    expect(l).toMatchObject({ description: "Void of cheque 7 (CHK-2026-001) to Eko Diesel & Haulage Ltd", unitPriceNgn: 1000.56, quantity: 1 });
  });

  it("marks the cheque Voided with a link back to the void", () => {
    const v = voidedCheque(cheque(), { id: "void-1", reference: "VOID-2026-001", date: TODAY }, " Spoiled ");
    expect(v.status).toBe("Voided");
    expect(v.details).toMatchObject({ voidedOn: TODAY, voidReason: "Spoiled", voidedByTxId: "void-1", voidedByRef: "VOID-2026-001", chequeNumber: "004101" });
  });
});

describe("void and reissue", () => {
  it("opens a new cheque copied from a cheque, or a payment to the supplier for a supplier payment", () => {
    expect(reissueHref(cheque())).toBe("/transactions/write-checks/new?reissueOf=chk-1");
    expect(reissueHref(cheque({ typeId: "payments", lineItems: [line(10, { linkedTxId: "bill-7" })] }))).toBe(
      "/transactions/payments/new?party=Eko+Diesel+%26+Haulage+Ltd&link=bill-7",
    );
    expect(reissueHref(cheque({ typeId: "payments", lineItems: [line(10, { linkedTxId: "a" }), line(5, { linkedTxId: "b" })] }))).toBe(
      "/transactions/payments/new?party=Eko+Diesel+%26+Haulage+Ltd",
    );
  });

  it("copies payee, lines, tax and bank, dated today with no leaf number", () => {
    const copy = reissueCopy(
      cheque({ details: { ...cheque().details, voidedByRef: "VOID-2026-001", clearedOn: "x" }, memo: "December diesel" }),
      TODAY,
      (i) => `new-${i}`,
    );
    expect(copy).toMatchObject({
      counterparty: "Eko Diesel & Haulage Ltd",
      date: TODAY,
      whtRatePct: 5,
      vatEnabled: true,
      paymentMethod: "Cheque",
      memo: "Replaces cheque 004101 (voided by VOID-2026-001). December diesel",
      details: { reissueOfRef: "CHK-2026-001", payFromAccountCode: "1110", payFromAccountLabel: "1110 Zenith Bank" },
    });
    expect(copy.details.chequeNumber).toBeUndefined();
    expect(copy.details.clearedOn).toBeUndefined();
    expect(copy.lineItems[0]!.id).toBe("new-0");
  });
});

describe("chequeBank", () => {
  it("names the bank picked on the cheque, else the bank its entry credited, never an older free-text name", () => {
    expect(chequeBank(cheque())).toBe("1110 Zenith Bank");
    const older = cheque({ details: { chequeNumber: "004108", bankAccount: "GTBank Operations (•••• 9012)" } });
    const entry = [
      { account: "6100 Fuel", memo: "", debit: 100_000, credit: 0 },
      { account: "2215 Input VAT", memo: "", debit: 7_500, credit: 0 },
      { account: "1110 Zenith Bank Operating Account", memo: "", debit: 0, credit: 102_500 },
      { account: "2220 WHT Payable", memo: "", debit: 0, credit: 5_000 },
    ];
    expect(chequeBank(older, entry)).toBe("1110 Zenith Bank Operating Account");
    expect(chequeBank(older)).toBe("");
  });
});
