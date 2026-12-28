/**
 * Purchase request batches: stages (and older records), save and conversion checks, stock below
 * its reorder point, grouping by supplier, the purchase orders made, CSV export, approval, and
 * rounding a pasted amount to the kobo.
 */
import { describe, expect, it } from "vitest";
import {
  activeRequisitionLines,
  buildPurchaseOrders,
  conversionIssue,
  convertedOrders,
  detailsAfterEdit,
  groupBySupplier,
  isRequisitionLocked,
  lowStockSuggestions,
  markConverted,
  poPaymentMethodForTerms,
  preferredSupplierName,
  requisitionCsv,
  requisitionSaveIssue,
  requisitionStage,
  warehouseChoices,
  type RequisitionParty,
  type RequisitionStockItem,
} from "@/components/transactions/requisition-rules";
import type { TransactionLineItem, TransactionRecord } from "@/components/transactions/transactions-data";
import { approveRequisitionViaBff } from "@/lib/requisition-approval-bff";
import { roundedPastedAmount } from "@/components/transactions/MoneyInput";
import type { AuthorizedActorContext } from "@/lib/auth-bff";

const line = (p: Partial<TransactionLineItem>): TransactionLineItem => ({
  id: p.id ?? `l-${Math.random()}`,
  description: "",
  accountCode: "1310 Merchandise & Finished Goods Inventory",
  quantity: 1,
  unitPriceNgn: 0,
  vatApplicable: false,
  selected: true,
  ...p,
});

const SUPPLIERS: RequisitionParty[] = [
  { id: "v1", code: "VND-201", name: "Eko Diesel & Haulage Ltd", details: { paymentTerms: "Net 30 Days" } },
  { id: "v2", code: "VND-209", name: "Ikeja Packaging Hub", details: { paymentTerms: "Cash on Delivery" } },
];

function batch(p: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: "req-1",
    typeId: "select-for-purchase-orders",
    reference: "REQ-2026-004",
    counterparty: "December restock",
    date: "2026-12-22",
    dueDate: "2027-01-05",
    status: "Open",
    amountNgn: 0,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "Purchase request",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [
      line({ id: "a", description: "Diesel (litres)", quantity: 500, unitPriceNgn: 1250.5, supplier: "Eko Diesel & Haulage Ltd", itemId: "itm-d" }),
      line({ id: "b", description: "Cartons", quantity: 200, unitPriceNgn: 350, supplier: "Ikeja Packaging Hub" }),
      line({ id: "c", description: "Tape", quantity: 10, unitPriceNgn: 900, supplier: "ikeja packaging hub" }),
      line({ id: "d", description: "Not this one", quantity: 5, unitPriceNgn: 100, supplier: "Eko Diesel & Haulage Ltd", selected: false }),
    ],
    details: { warehouse: "Ikeja Main Warehouse", requestedBy: "Ada" },
    ...p,
  };
}

describe("stages", () => {
  it("maps statuses to stages, reading old 'Posted' batches with no orders as approved", () => {
    expect(requisitionStage({ status: "Draft" })).toBe("draft");
    expect(requisitionStage({ status: "Pending" })).toBe("waiting");
    expect(requisitionStage({ status: "Open" })).toBe("approved");
    expect(requisitionStage({ status: "Voided" })).toBe("cancelled");
    expect(requisitionStage({ status: "Posted" })).toBe("approved");
    expect(requisitionStage({ status: "Cleared" })).toBe("approved");
    const converted = { status: "Posted" as const, details: { purchaseOrders: JSON.stringify([{ id: "p", reference: "PO-1", supplier: "X" }]) } };
    expect(requisitionStage(converted)).toBe("converted");
    expect(isRequisitionLocked("converted")).toBe(true);
    expect(isRequisitionLocked("cancelled")).toBe(true);
    expect(isRequisitionLocked("approved")).toBe(false);
  });

  it("ignores a damaged purchase-order list", () => {
    expect(convertedOrders({ purchaseOrders: "not json" })).toEqual([]);
    expect(convertedOrders({ purchaseOrders: '[{"id":1}]' })).toEqual([]);
  });

  it("clears the approval when an approved batch is edited", () => {
    expect(detailsAfterEdit({ warehouse: "W", approvedBy: "A", approvedById: "u", approvedAt: "t", selfApproved: "true" })).toEqual({
      warehouse: "W",
    });
  });
});

describe("save and conversion checks", () => {
  it("needs a batch name and a complete ticked line", () => {
    expect(requisitionSaveIssue("", [line({ description: "x", unitPriceNgn: 1 })])).toMatch(/name/);
    expect(requisitionSaveIssue("Batch", [line({})])).toBe("Add at least one item to buy.");
    expect(requisitionSaveIssue("Batch", [line({ unitPriceNgn: 10 })])).toBe("Line 1 needs the item to buy.");
    expect(requisitionSaveIssue("Batch", [line({ description: "x", quantity: 0, unitPriceNgn: 10 })])).toMatch(/quantity above zero/);
    expect(requisitionSaveIssue("Batch", [line({ description: "x", quantity: 2 })])).toMatch(/unit cost above zero/);
    expect(requisitionSaveIssue("Batch", [line({}), line({ description: "x", quantity: 2, unitPriceNgn: 5 })])).toBeNull();
  });

  it("an unticked line doesn't count", () => {
    expect(requisitionSaveIssue("Batch", [line({ description: "x", quantity: 2, unitPriceNgn: 5, selected: false })])).toBe(
      "Add at least one item to buy.",
    );
  });

  it("needs a supplier on every ticked line before ordering", () => {
    expect(conversionIssue([line({ description: "Tape", quantity: 1, unitPriceNgn: 5 })])).toBe("Line 1 (Tape) has no supplier.");
    expect(conversionIssue(batch().lineItems)).toBeNull();
  });
});

describe("grouping and purchase orders", () => {
  it("groups ticked lines by supplier, ignoring case, totalled to the kobo", () => {
    const groups = groupBySupplier(batch().lineItems);
    expect(groups.map((g) => [g.supplier, g.lines.length, g.totalNgn])).toEqual([
      ["Eko Diesel & Haulage Ltd", 1, 625_250],
      ["Ikeja Packaging Hub", 2, 79_000],
    ]);
    expect(activeRequisitionLines(batch().lineItems)).toHaveLength(3);
  });

  it("makes one draft purchase order per supplier with 7.5% VAT, terms and links", () => {
    const orders = buildPurchaseOrders(batch(), SUPPLIERS, "2026-12-22", (i) => `po-${i}`);
    expect(orders).toHaveLength(2);
    const [eko, ikeja] = orders;
    expect(eko!.typeId).toBe("purchase-orders");
    expect(eko!.status).toBe("Draft");
    expect(eko!.counterparty).toBe("Eko Diesel & Haulage Ltd");
    expect(eko!.counterpartyId).toBe("v1");
    expect(eko!.lineItems).toEqual([
      expect.objectContaining({ description: "Diesel (litres)", quantity: 500, unitPriceNgn: 1250.5, vatApplicable: true, itemId: "itm-d" }),
    ]);
    expect(eko!.vatAmountNgn).toBe(46_893.75); // 7.5% of 625,250
    expect(eko!.amountNgn).toBe(672_143.75);
    expect(eko!.dueDate).toBe("2027-01-05"); // the batch's "needed by"
    expect(eko!.details).toMatchObject({ fromRequisition: "REQ-2026-004", fromRequisitionId: "req-1", shipToWarehouse: "Ikeja Main Warehouse" });
    expect(ikeja!.paymentMethod).toBe("Pay on Delivery");
    expect(ikeja!.lineItems).toHaveLength(2);
    expect(ikeja!.vatAmountNgn).toBe(5925);
  });

  it("uses the supplier's terms when there is no 'needed by' date", () => {
    const [eko] = buildPurchaseOrders(batch({ dueDate: undefined }), SUPPLIERS, "2026-12-22", (i) => `po-${i}`);
    expect(eko!.dueDate).toBe("2027-01-21"); // Net 30
  });

  it("skips suppliers already ordered from, and marks the batch converted with links", () => {
    const made = [{ id: "po-0", reference: "PO-2026-010", supplier: "Eko Diesel & Haulage Ltd" }];
    const half = markConverted(batch(), made, "2026-12-22T10:00:00Z");
    expect(half.status).toBe("Posted");
    expect(convertedOrders(half.details)).toEqual(made);
    const rest = buildPurchaseOrders({ ...half, status: "Open" }, SUPPLIERS, "2026-12-22", (i) => `po-${i}`);
    expect(rest.map((o) => o.counterparty)).toEqual(["Ikeja Packaging Hub"]);
  });

  it("maps purchase terms to the order's payment arrangement", () => {
    expect(poPaymentMethodForTerms("50% Deposit")).toBe("Advance Deposit 50%");
    expect(poPaymentMethodForTerms("Cash on Delivery")).toBe("Pay on Delivery");
    expect(poPaymentMethodForTerms("Net 14 Days")).toBe("Supplier Credit 14 Days");
    expect(poPaymentMethodForTerms(undefined)).toBe("Supplier Credit 14 Days");
  });
});

describe("stock at or below its reorder point", () => {
  const items: RequisitionStockItem[] = [
    { id: "i1", code: "SKU-1", name: "Cement 42.5N", details: { itemClass: "Stock Item", minStock: "100", qtyOnHand: "40", lastUnitCost: "7600", preferredVendor: "VND-201 · Eko Diesel & Haulage Ltd", warehouseLocation: "Ikeja Main Warehouse", glInventoryAcct: "1310 Inventory" } },
    { id: "i2", code: "SKU-2", name: "Paint", details: { itemClass: "Stock Item", minStock: "10", qtyOnHand: "50", lastUnitCost: "100" } },
    { id: "i3", code: "SKU-3", name: "Consulting", details: { itemClass: "Service", minStock: "10" } },
    { id: "i4", code: "SKU-4", name: "Sand", details: { itemClass: "Stock Item", minStock: "20", qtyOnHand: "5", warehouseLocation: "Abuja Hub" } },
    { id: "i5", code: "SKU-5", name: "Old item", isActive: false, details: { itemClass: "Stock Item", minStock: "20", qtyOnHand: "0" } },
  ];

  it("suggests stock back up to twice the reorder point, less what is promised", () => {
    const s = lowStockSuggestions({
      items,
      onHand: new Map([["i1", 40], ["i2", 50], ["i4", 5]]),
      committed: (id) => (id === "i1" ? 10 : 0),
      suppliers: SUPPLIERS,
      warehouse: "Ikeja Main Warehouse",
    });
    expect(s.map((x) => x.itemId)).toEqual(["i1"]); // i4 is in another warehouse, i5 inactive
    expect(s[0]).toMatchObject({ available: 30, reorderPoint: 100, suggestedQty: 170, supplier: "Eko Diesel & Haulage Ltd", unitCostNgn: 7600, inventoryAccount: "1310 Inventory" });
  });

  it("lists every warehouse when none is picked, furthest below first, and skips items already listed", () => {
    const s = lowStockSuggestions({ items, onHand: new Map([["i1", 40], ["i4", 5]]), suppliers: SUPPLIERS });
    expect(s.map((x) => x.itemId)).toEqual(["i4", "i1"]);
    expect(lowStockSuggestions({ items, onHand: new Map([["i1", 40], ["i4", 5]]), suppliers: SUPPLIERS, alreadyListed: ["i4"] }).map((x) => x.itemId)).toEqual(["i1"]);
  });

  it("reads the preferred supplier by code, name or text", () => {
    expect(preferredSupplierName("VND-209 · Ikeja Packaging Hub", SUPPLIERS)).toBe("Ikeja Packaging Hub");
    expect(preferredSupplierName("VND-201", SUPPLIERS)).toBe("Eko Diesel & Haulage Ltd");
    expect(preferredSupplierName("VND-999 · New Supplier Ltd", SUPPLIERS)).toBe("New Supplier Ltd");
    expect(preferredSupplierName("", SUPPLIERS)).toBe("");
  });

  it("offers the warehouses on stock items, keeping an older batch's own", () => {
    expect(warehouseChoices(items)).toEqual(["Abuja Hub", "Ikeja Main Warehouse"]);
    expect(warehouseChoices(items, "Lekki Depot")).toEqual(["Lekki Depot", "Abuja Hub", "Ikeja Main Warehouse"]);
  });
});

describe("export", () => {
  it("writes ticked lines as CSV, quoting commas", () => {
    const csv = requisitionCsv(batch({ counterparty: "Restock, December" })).split("\r\n");
    expect(csv[0]).toBe("Request,Batch,Request date,Needed by,Warehouse,Item,Quantity,Unit cost (NGN),Line total (NGN),Supplier");
    expect(csv).toHaveLength(4);
    expect(csv[1]).toBe(
      'REQ-2026-004,"Restock, December",2026-12-22,2027-01-05,Ikeja Main Warehouse,Diesel (litres),500,1250.50,625250.00,Eko Diesel & Haulage Ltd',
    );
  });
});

describe("approval (server)", () => {
  const ctx = (userId: string): AuthorizedActorContext =>
    ({ userId, email: "a@b.ng", fullName: "Tunde Bakare FCA", workspaceId: "ws-req-test", role: "OWNER", permissions: [], isAuthenticatedCookie: true }) as unknown as AuthorizedActorContext;

  it("approves a waiting batch and says when the requester approved it", () => {
    const res = approveRequisitionViaBff(
      ctx("u1"),
      JSON.stringify({ record: batch({ status: "Pending", details: { requestedById: "u1" } }) }),
      new Date("2026-12-22T09:00:00Z"),
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ approvedBy: "Tunde Bakare FCA", approvedById: "u1", approvedAt: "2026-12-22T09:00:00.000Z", selfApproved: true });
  });

  it("refuses batches that aren't waiting, aren't requests, or are incomplete", () => {
    expect(approveRequisitionViaBff(ctx("u1"), JSON.stringify({ record: batch({ status: "Open" }) })).status).toBe(422);
    expect(approveRequisitionViaBff(ctx("u1"), JSON.stringify({ record: batch({ status: "Pending", typeId: "bills" }) })).status).toBe(422);
    const empty = approveRequisitionViaBff(ctx("u1"), JSON.stringify({ record: batch({ status: "Pending", lineItems: [] }) }));
    expect(empty).toMatchObject({ status: 422, body: { message: "Add at least one item to buy." } });
    expect(approveRequisitionViaBff(ctx("u1"), "{").status).toBe(400);
  });
});

describe("pasted amounts", () => {
  it("rounds a paste with more than two decimals to the kobo, half up", () => {
    expect(roundedPastedAmount("760,000.555")).toBe(760000.56);
    expect(roundedPastedAmount("1.005")).toBe(1.01);
    expect(roundedPastedAmount("1,234.5")).toBeNull();
    expect(roundedPastedAmount("-5.125")).toBeNull();
  });
});
