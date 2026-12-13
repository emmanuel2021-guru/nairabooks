import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { AdminEditorTabWidget } from "@/components/admin/AdminEditorWidgets";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import {
  committedOnSalesOrders,
  inventoryFieldApplies,
  inventoryHeadline,
  openingStockValue,
  validateInventoryItem,
} from "@/components/admin/inventory-rules";
import {
  buildPostingPlan,
  runInventoryCosting,
  stockItemUnitPrice,
  type PostingChartAccount,
  type PostingStockItem,
  type PostingTransactionInput,
} from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Main Bank Account", category: "ASSET" },
  { code: "1210", name: "Trade Receivables", category: "ASSET" },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "2110", name: "Trade Payables", category: "LIABILITY" },
  { code: "4010", name: "Sales Revenue", category: "REVENUE" },
  { code: "5010", name: "Cost of Goods Sold", category: "EXPENSE" },
];

const item = (costMethod: string, extra: Record<string, string> = {}): PostingStockItem => ({
  id: "inv-x",
  code: "SKU-900",
  name: "Solar Panel",
  module: "inventory",
  details: {
    itemClass: "Stock Item",
    qtyOnHand: "10",
    lastUnitCost: "100",
    priceLevel1: "200",
    costMethod,
    glInventoryAcct: "1310 Merchandise Inventory",
    glCogsAcct: "5010 Cost of Goods Sold",
    ...extra,
  },
});

const bill = (date: string, qty: number, unit: number): PostingTransactionInput => ({
  id: `bill-${date}`,
  typeId: "bills",
  reference: `BILL-${date}`,
  date,
  vatEnabled: false,
  lineItems: [{ itemId: "inv-x", quantity: qty, unitPriceNgn: unit }],
});
const sale = (id: string, date: string, qty: number): PostingTransactionInput => ({
  id,
  typeId: "sales-invoicing",
  reference: id,
  date,
  vatEnabled: false,
  lineItems: [{ itemId: "inv-x", quantity: qty, unitPriceNgn: 200 }],
});

/** Cost of sales (naira) a transaction's journal debits. */
function cogs(tx: PostingTransactionInput, stock: PostingStockItem, history?: PostingTransactionInput[]): number {
  const plan = buildPostingPlan(tx, { chart: CHART, stockItems: [stock], history });
  if (plan.kind !== "post") throw new Error(`did not post: ${JSON.stringify(plan)}`);
  return plan.lines.filter((l) => l.accountCode === "5010").reduce((s, l) => s + l.debitKobo - l.creditKobo, 0) / 100;
}

describe("IAS 2 cost formulas", () => {
  const history = [bill("2026-02-01", 10, 130), sale("s1", "2026-03-01", 15)];

  it("FIFO issues the oldest units first", () => {
    const stock = item("FIFO (First-In, First-Out)");
    // 10 opening @ ₦100 + 5 bought @ ₦130
    expect(cogs(history[1]!, stock, history)).toBe(1650);
    const pos = runInventoryCosting([stock], history).positions.get("inv-x")!;
    expect(pos).toMatchObject({ qty: 5, value: 650, unitCost: 130 });
  });

  it("weighted average re-averages on each purchase", () => {
    const stock = item("Weighted Average Cost");
    // (10 × 100 + 10 × 130) / 20 = ₦115 a unit
    expect(cogs(history[1]!, stock, history)).toBe(1725);
    const pos = runInventoryCosting([stock], history).positions.get("inv-x")!;
    expect(pos.qty).toBe(5);
    expect(pos.value).toBeCloseTo(575, 6);
  });

  it("only purchases dated before the sale count, wherever they sit in the list", () => {
    const stock = item("FIFO (First-In, First-Out)");
    const later = [sale("s1", "2026-03-01", 15), bill("2026-04-01", 10, 130)];
    // Only 10 on hand at ₦100: the 5 short are costed at the last known cost.
    expect(cogs(later[0]!, stock, later)).toBe(1500);
  });

  it("costs a sale from the opening layer when no history is given", () => {
    expect(cogs(sale("s9", "2026-01-05", 4), item("FIFO (First-In, First-Out)"))).toBe(400);
  });

  it("brings a sales return back at the current cost", () => {
    const stock = item("FIFO (First-In, First-Out)");
    const ret: PostingTransactionInput = {
      id: "cm1",
      typeId: "credit-memos",
      reference: "CM-1",
      date: "2026-03-05",
      vatEnabled: false,
      lineItems: [{ itemId: "inv-x", quantity: 2, unitPriceNgn: 200 }],
    };
    const all = [...history, ret];
    // After the sale only the ₦130 layer is left.
    expect(cogs(ret, stock, all)).toBe(-260);
  });

  it("costs a stock count shortage with the item's formula, not the typed unit cost", () => {
    const stock = item("FIFO (First-In, First-Out)");
    const count: PostingTransactionInput = {
      id: "adj1",
      typeId: "inventory-adjustments",
      reference: "ADJ-1",
      date: "2026-01-10",
      details: { itemId: "inv-x", systemQty: "10", actualQty: "8", unitCost: "999" },
    };
    const plan = buildPostingPlan(count, { chart: CHART, stockItems: [stock], history: [count] });
    if (plan.kind !== "post") throw new Error("did not post");
    const credit = plan.lines.find((l) => l.accountCode === "1310")!;
    expect(credit.creditKobo).toBe(20000); // 2 × ₦100
  });

  it("never reads a stock headline as a selling price", () => {
    expect(stockItemUnitPrice({ id: "a", code: "a", name: "a", primaryMetricValue: "24 units · ₦756,000.00" })).toBe(0);
    expect(stockItemUnitPrice({ id: "a", code: "a", name: "a", primaryMetricValue: "₦45,000" })).toBe(45000);
  });
});

describe("stock item rules", () => {
  const records = () => loadAdminRecords();
  beforeEach(() => resetAdminStore());

  it("values opening stock at quantity × unit cost, only for stocked classes", () => {
    expect(openingStockValue({ itemClass: "Stock Item", qtyOnHand: "24", lastUnitCost: "₦31,500" })).toBe(756000);
    expect(openingStockValue({ itemClass: "Service Item", qtyOnHand: "24", lastUnitCost: "31500" })).toBe(0);
    expect(inventoryHeadline({ itemClass: "Stock Item", qtyOnHand: "24", lastUnitCost: "31500", stockingUnit: "Bag" })).toBe(
      "24 bags · ₦756,000.00",
    );
    expect(inventoryHeadline({ itemClass: "Service Item", priceLevel1: "5000" })).toBe("Not stocked · sells at ₦5,000.00");
  });

  it("rejects amounts and quantities that aren't valid", () => {
    const errors = validateInventoryItem(
      { itemClass: "Stock Item", priceLevel1: "abc", lastUnitCost: "-31500", qtyOnHand: "-5", minStock: "x" },
      records(),
    );
    expect(errors).toEqual([
      expect.stringMatching(/Price Level 1 must be an amount/),
      expect.stringMatching(/Unit Cost must be an amount/),
      expect.stringMatching(/Quantity on Hand must be a number/),
      expect.stringMatching(/Minimum Reorder Stock must be a number/),
    ]);
  });

  it("needs a unit cost for opening stock", () => {
    expect(validateInventoryItem({ itemClass: "Stock Item", qtyOnHand: "10", lastUnitCost: "" }, records())).toEqual([
      expect.stringMatching(/Enter the Unit Cost of the opening stock/),
    ]);
  });

  it("refuses an operating expense as cost of sales", () => {
    expect(
      validateInventoryItem({ itemClass: "Stock Item", glCogsAcct: "6110 Employee Benefits & Salaries" }, records()),
    ).toEqual([expect.stringMatching(/isn't a cost of sales account/)]);
  });

  it("ignores stock fields on service items", () => {
    expect(inventoryFieldApplies("qtyOnHand", { itemClass: "Service Item" })).toBe(false);
    expect(inventoryFieldApplies("priceLevel1", { itemClass: "Service Item" })).toBe(true);
    expect(validateInventoryItem({ itemClass: "Service Item", qtyOnHand: "-5" }, records())).toEqual([]);
  });

  it("counts units on confirmed sales orders that are still open", () => {
    const line = (q: number) => [{ itemId: "inv-x", quantity: q }];
    const txs = [
      { typeId: "quotes-sales-orders", status: "Open", paymentMethod: "Confirmed Sales Order", lineItems: line(4) },
      { typeId: "quotes-sales-orders", status: "Pending", paymentMethod: "Confirmed Sales Order", lineItems: line(2) },
      { typeId: "quotes-sales-orders", status: "Open", paymentMethod: "Quote — Convert to Invoice", lineItems: line(50) },
      { typeId: "quotes-sales-orders", status: "Paid", paymentMethod: "Confirmed Sales Order", lineItems: line(50) },
    ];
    expect(committedOnSalesOrders("inv-x", txs)).toBe(6);
  });
});

describe("stock KPIs", () => {
  const kpi = (details: Record<string, string>) =>
    render(
      <AdminEditorTabWidget
        widget="inventory-stock-kpi"
        balanceAmount="0"
        balanceSide="DR"
        onUpdateDetail={() => undefined}
        details={details}
      />,
    );

  it("shows a shortfall when orders exceed stock", () => {
    kpi({ itemClass: "Stock Item", qtyOnHand: "10", qtyOnSo: "15", minStock: "3" });
    expect(screen.getByText("-5 units")).toBeInTheDocument();
    expect(screen.getByRole("status").textContent).toBe("Short by 5 units for open orders");
  });

  it("marks low stock in the warning colour", () => {
    kpi({ itemClass: "Stock Item", qtyOnHand: "4", minStock: "5", stockingUnit: "Litre" });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("Low Stock (reorder at 5)");
    expect(status.className).toContain("text-warningSoftInk");
    expect(screen.getAllByText("4 litres")).toHaveLength(2);
  });

  it("explains that service items aren't held in stock", () => {
    kpi({ itemClass: "Service Item" });
    expect(screen.getByText(/isn.t held in stock/)).toBeInTheDocument();
  });
});

describe("new stock item form", () => {
  beforeEach(() => {
    resetAdminStore();
    resetTransactionsStore();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("works out the opening stock value and saves it as the headline", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="inventory" />);
    fireEvent.change(screen.getByLabelText("Stock Item Name"), { target: { value: "Test Panel" } });
    fireEvent.change(screen.getByLabelText("Unit Cost (₦)"), { target: { value: "31500" } });
    fireEvent.change(screen.getByLabelText("Opening Quantity on Hand"), { target: { value: "24" } });
    expect(document.getElementById("editor-balance-amount")?.textContent).toBe("₦756,000.00");

    fireEvent.click(screen.getByRole("button", { name: /Create Stock Item/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Test Panel");
    expect(saved?.primaryMetricValue).toBe("24 units · ₦756,000.00");
  });

  it("blocks junk amounts and hides stock fields for a service", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="inventory" />);
    fireEvent.change(screen.getByLabelText("Stock Item Name"), { target: { value: "Bad Item" } });
    fireEvent.change(screen.getByLabelText("Price Level 1 (₦)"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Stock Item/i }));
    expect(screen.getByText(/Price Level 1 must be an amount/)).toBeInTheDocument();
    expect(loadAdminRecords().some((r) => r.name === "Bad Item")).toBe(false);

    fireEvent.change(screen.getByLabelText("Item Class"), { target: { value: "Service Item" } });
    expect(screen.queryByLabelText("Opening Quantity on Hand")).toBeNull();
    expect(document.getElementById("editor-balance-amount")?.textContent).toBe("Not held in stock");
  });
});
