import { describe, expect, it } from "vitest";
import {
  canCancelOrder,
  canCloseOrder,
  canReceiveAgainst,
  canRemoveOrder,
  isOrderLocked,
  isPurchaseLineAccount,
  issueStatus,
  lineProgress,
  linesFromOrder,
  movedExpectedDelivery,
  needsApproval,
  openOrders,
  parseApprovalLimit,
  purchaseOrderCopy,
  purchaseOrderSaveIssue,
  purchaseOrderShareText,
  purchaseOrderStage,
  receivedAgainstOrder,
  shipToChoices,
  termsOptions,
} from "@/components/transactions/purchase-order-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";

const line = (id: string, quantity: number, unitPriceNgn: number, description = `Item ${id}`): TransactionLineItem => ({
  id,
  description,
  accountCode: "1310 Inventory",
  quantity,
  unitPriceNgn,
  vatApplicable: true,
});

const order = (over: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: "po-1",
  typeId: "purchase-orders",
  reference: "PO-2026-001",
  counterparty: "Eko Diesel & Haulage Ltd",
  date: "2026-12-01",
  dueDate: "2026-12-08",
  status: "Open",
  amountNgn: 0,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "",
  lineItems: [line("a", 10, 1000), line("b", 4, 2500.5)],
  ...over,
});

describe("purchaseOrderStage", () => {
  it("reads the saved status for draft, waiting and cancelled orders", () => {
    expect(purchaseOrderStage(order({ status: "Draft" }))).toBe("draft");
    expect(purchaseOrderStage(order({ status: "Pending" }))).toBe("waiting");
    expect(purchaseOrderStage(order({ status: "Voided" }))).toBe("cancelled");
  });

  it("works out open, part received and fully received from what has come in", () => {
    expect(purchaseOrderStage(order())).toBe("open");
    expect(purchaseOrderStage(order(), new Map([["a", 3]]))).toBe("part-received");
    expect(purchaseOrderStage(order(), new Map([["a", 10], ["b", 4]]))).toBe("received");
  });

  it("reads older orders saved as Posted as open, and Posted with closedOn as closed", () => {
    expect(purchaseOrderStage(order({ status: "Posted" }))).toBe("open");
    expect(purchaseOrderStage(order({ status: "Posted", details: { closedOn: "2026-12-10" } }))).toBe("closed");
  });

  it("ignores blank lines when deciding an order is fully received", () => {
    const o = order({ lineItems: [line("a", 2, 100), line("blank", 1, 0, "")] });
    expect(purchaseOrderStage(o, new Map([["a", 2]]))).toBe("received");
  });
});

describe("what each stage allows", () => {
  it("receives, removes, cancels, closes and locks only at the right stages", () => {
    expect(canReceiveAgainst("open")).toBe(true);
    expect(canReceiveAgainst("part-received")).toBe(true);
    expect(canReceiveAgainst("draft")).toBe(false);
    expect(canReceiveAgainst("received")).toBe(false);
    expect(canRemoveOrder("draft")).toBe(true);
    expect(canRemoveOrder("open")).toBe(false);
    expect(canCancelOrder("open")).toBe(true);
    expect(canCancelOrder("part-received")).toBe(false);
    expect(canCloseOrder("part-received")).toBe(true);
    expect(isOrderLocked("draft")).toBe(false);
    expect(isOrderLocked("open")).toBe(true);
  });
});

describe("lineProgress", () => {
  it("gives what is still to come, in naira rounded to the kobo, never below zero", () => {
    const p = lineProgress(order().lineItems, new Map([["a", 12], ["b", 1]]));
    expect(p[0]).toMatchObject({ ordered: 10, received: 12, outstanding: 0, outstandingNgn: 0 });
    expect(p[1]).toMatchObject({ ordered: 4, received: 1, outstanding: 3, outstandingNgn: 7501.5 });
  });
});

describe("purchaseOrderSaveIssue", () => {
  const base = { date: "2026-12-01", expectedDelivery: "2026-12-08" };
  it("rejects negative prices and quantities with plain messages", () => {
    expect(purchaseOrderSaveIssue({ ...base, lines: [line("a", 1, -5)] })).toMatch(/Line 1 has a negative price/);
    expect(purchaseOrderSaveIssue({ ...base, lines: [line("a", -1, 5)] })).toMatch(/Line 1 has a negative quantity/);
  });
  it("needs a description on priced lines", () => {
    expect(purchaseOrderSaveIssue({ ...base, lines: [line("a", 1, 5, "  ")] })).toMatch(/description of what is being ordered/);
  });
  it("rejects a delivery date before the order date", () => {
    expect(purchaseOrderSaveIssue({ date: "2026-12-10", expectedDelivery: "2026-12-01", lines: [] })).toMatch(/can't be before/);
  });
  it("passes a good order", () => {
    expect(purchaseOrderSaveIssue({ ...base, lines: [line("a", 2, 5)] })).toBeNull();
  });
});

describe("approval", () => {
  it("needs approval only above a set limit", () => {
    expect(needsApproval(500_000.01, 500_000)).toBe(true);
    expect(needsApproval(500_000, 500_000)).toBe(false);
    expect(needsApproval(9_000_000, null)).toBe(false);
    expect(needsApproval(9_000_000, 0)).toBe(false);
  });
  it("reads the limit from the setting text", () => {
    expect(parseApprovalLimit("₦500,000")).toBe(500_000);
    expect(parseApprovalLimit("")).toBeNull();
    expect(parseApprovalLimit("0")).toBeNull();
  });
  it("issues as Open, or as waiting for approval when over the limit", () => {
    expect(issueStatus(100, 500, false)).toBe("Open");
    expect(issueStatus(1000, 500, false)).toBe("Pending");
    expect(issueStatus(1000, 500, true)).toBe("Open");
  });
});

describe("dates, terms and accounts", () => {
  it("keeps the delivery lead time when the order date moves", () => {
    expect(movedExpectedDelivery("2026-12-01", "2026-12-05", "2026-12-08")).toBe("2026-12-12");
    expect(movedExpectedDelivery("2026-12-01", "2026-12-05", "")).toBe("2026-12-12");
  });
  it("adds a supplier's own terms to the list once", () => {
    expect(termsOptions("Net 45 Days")).toContain("Net 45 Days");
    expect(termsOptions("net 30 days").filter((t) => /net 30/i.test(t))).toHaveLength(1);
  });
  it("offers stock, assets and expenses, never bank, receivables, tax or revenue", () => {
    const ok = (code: string, name: string, category: string) => isPurchaseLineAccount({ code, name, category });
    expect(ok("1310", "Merchandise & Finished Goods Inventory", "ASSET")).toBe(true);
    expect(ok("1510", "Plant, Machinery & Generators", "ASSET")).toBe(true);
    expect(ok("6130", "Power, Diesel & Generator Maintenance", "EXPENSE")).toBe(true);
    expect(ok("1110", "Zenith Bank Operating Account", "ASSET")).toBe(false);
    expect(ok("1210", "Trade Accounts Receivable", "ASSET")).toBe(false);
    expect(ok("1220", "WHT Credit Notes Receivable (NRS)", "ASSET")).toBe(false);
    expect(ok("1590", "Accumulated Depreciation — PPE", "ASSET")).toBe(false);
    expect(ok("2210", "7.5% Output VAT Payable", "LIABILITY")).toBe(false);
    expect(ok("4010", "Retail & Online Sales Revenue", "REVENUE")).toBe(false);
  });
});

describe("copies and follow-on documents", () => {
  it("copies an order to a new draft dated today with the same lead time, without approval or links", () => {
    const src = order({
      memo: "Monthly diesel",
      vatAmountNgn: 10,
      details: { paymentTerms: "Net 14 Days", approvedBy: "Ada", fromRequisition: "REQ-1", shipToWarehouse: "Lekki" },
    });
    const copy = purchaseOrderCopy(src, "2026-12-20", (i) => `n${i}`);
    expect(copy.date).toBe("2026-12-20");
    expect(copy.dueDate).toBe("2026-12-27");
    expect(copy.vatEnabled).toBe(true);
    expect(copy.lineItems.map((l) => l.id)).toEqual(["n0", "n1"]);
    expect(copy.details).toEqual({ paymentTerms: "Net 14 Days", shipToWarehouse: "Lekki", copiedFromId: "po-1" });
  });

  it("starts a receipt with only what is still to come, linked to the order lines", () => {
    const lines = linesFromOrder(order(), new Map([["a", 10], ["b", 1]]), (i) => `g${i}`);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ id: "g0", quantity: 3, sourceLineId: "b", unitPriceNgn: 2500.5 });
  });
});

describe("openOrders", () => {
  it("lists issued orders still waiting for goods, oldest expected first, flagging late ones", () => {
    const all: TransactionRecord[] = [
      order({ id: "1", reference: "PO-1", dueDate: "2026-12-30" }),
      order({ id: "2", reference: "PO-2", dueDate: "2026-12-05" }),
      order({ id: "3", reference: "PO-3", status: "Draft" }),
      order({ id: "4", reference: "PO-4", status: "Voided" }),
      order({ id: "5", reference: "PO-5", counterparty: "Ikeja Packaging Hub" }),
      { ...order({ id: "6", reference: "GRN-1" }), typeId: "purchases-receive-inventory" },
    ];
    const received = (o: TransactionRecord) => (o.id === "1" ? new Map([["a", 10]]) : new Map<string, number>());
    const rows = openOrders(all, received, "2026-12-10", "eko diesel & haulage ltd");
    expect(rows.map((r) => r.reference)).toEqual(["PO-2", "PO-1"]);
    expect(rows[0]).toMatchObject({ late: true, stage: "open", outstandingNgn: 20002 });
    expect(rows[1]).toMatchObject({ late: false, stage: "part-received", outstandingNgn: 10002 });
  });
});


describe("receivedAgainstOrder", () => {
  const po = order({ lineItems: [{ ...line("a", 10, 1000, "Diesel"), itemId: "inv-9" }, line("b", 4, 2500, "Drums")] });
  const doc = (over: Partial<TransactionRecord>): TransactionRecord =>
    order({ id: "x", typeId: "purchases-receive-inventory", status: "Posted", details: { linkedPoId: "po-1" }, ...over });

  it("adds up linked goods received by order line, by link, stock item or description", () => {
    const got = receivedAgainstOrder(po, [
      doc({ lineItems: [{ ...line("g1", 3, 1000, "anything"), sourceLineId: "a" }] }),
      doc({ lineItems: [{ ...line("g2", 2, 1000, "Diesel AGO"), itemId: "inv-9" }, line("g3", 1, 2500, "drums")] }),
    ]);
    expect(got.get("a")).toBe(5);
    expect(got.get("b")).toBe(1);
  });

  it("ignores drafts, voided documents, other orders and other document types", () => {
    const got = receivedAgainstOrder(po, [
      doc({ status: "Draft", lineItems: [{ ...line("g", 3, 1), sourceLineId: "a" }] }),
      doc({ status: "Voided", lineItems: [{ ...line("g", 3, 1), sourceLineId: "a" }] }),
      doc({ details: { linkedPoId: "other" }, lineItems: [{ ...line("g", 3, 1), sourceLineId: "a" }] }),
      doc({ typeId: "payments", lineItems: [{ ...line("g", 3, 1), sourceLineId: "a" }] }),
    ]);
    expect(got.size).toBe(0);
  });

  it("matches older receipts by the order number typed in Linked PO #", () => {
    const got = receivedAgainstOrder(po, [doc({ details: { linkedPoNumber: " po-2026-001 " }, lineItems: [line("g", 4, 2500, "Drums")] })]);
    expect(got.get("b")).toBe(4);
  });

  it("doesn't count goods twice when they are received and then billed", () => {
    const got = receivedAgainstOrder(po, [
      doc({ lineItems: [{ ...line("g", 6, 1), sourceLineId: "a" }] }),
      doc({ typeId: "bills", lineItems: [{ ...line("b1", 6, 1), sourceLineId: "a" }] }),
    ]);
    expect(got.get("a")).toBe(6);
  });
});

describe("sharing and delivery", () => {
  it("writes a short WhatsApp order", () => {
    const text = purchaseOrderShareText({
      companyName: "Lagos Trading Ltd",
      reference: "PO-2026-003",
      date: "22 Dec 2026",
      expected: "29 Dec 2026",
      shipTo: "Lekki Warehouse",
      terms: "Net 14 Days",
      totalNgn: 10750,
      lines: [line("a", 10, 1000, "Diesel")],
    });
    expect(text).toBe(
      "Lagos Trading Ltd: purchase order PO-2026-003 dated 22 Dec 2026.\n- Diesel: 10 × ₦1,000.00\nTotal ₦10,750.00 incl. 7.5% VAT.\nDeliver to Lekki Warehouse by 29 Dec 2026.\nPayment terms: Net 14 Days.\nPlease quote PO-2026-003 on your delivery note and invoice.",
    );
  });
  it("offers the company address and each warehouse once", () => {
    expect(shipToChoices("12 Allen Ave, Ikeja", ["Lekki Warehouse", "lekki warehouse", ""], "")).toEqual(["12 Allen Ave, Ikeja", "Lekki Warehouse"]);
  });
});
