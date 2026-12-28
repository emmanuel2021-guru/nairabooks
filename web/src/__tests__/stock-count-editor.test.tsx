/** The stock count page driven as a user would; what it sends goes through the ledger's rules. */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { BlankCountSheetRouteClient } from "@/components/transactions/BlankCountSheetRouteClient";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { PrintDocument } from "@/components/transactions/print/documents";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, computeStockOnHand, type PostingChartAccount } from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "5010", name: "Cost of Goods Sold", category: "EXPENSE" },
];
const posted: TransactionRecord[] = [];
let approveReply: { status: number; body: unknown };
const stock = () => loadAdminRecords().filter((r) => r.module === "inventory");
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (u.startsWith("/api/auth/session")) return json({ user: { id: "u-1", fullName: "Ada Maker" } });
  if (u.startsWith("/api/stock-counts/approve")) return json(approveReply.body, approveReply.status);
  if (u === "/api/transactions" && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as TransactionRecord;
    const plan = buildPostingPlan(body, { chart: CHART, stockItems: stock(), history: loadTransactions() });
    if (plan.kind === "error") return json({ message: plan.message }, 422);
    posted.push(body);
    return json({ posted: plan.kind === "post", voucherId: "v", voucherNumber: "GL-1", reference: body.reference });
  }
  return json({}, 404);
});
const item = (id: string, name: string, qty: string, cost: string, place = "") =>
  upsertAdminRecord({
    id, module: "inventory", code: `T-${id}`, name, category: "", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true,
    details: { itemClass: "Stock Item", qtyOnHand: qty, lastUnitCost: cost, glInventoryAcct: "1310 Merchandise Inventory", warehouseLocation: place },
  } as never);

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  approveReply = { status: 200, body: { approvedBy: "Ada Maker", approvedById: "u-1", approvedAt: "2026-12-24T10:00:00.000Z", selfApproved: true } };
  vi.stubGlobal("fetch", fetchMock);
  item("zz-soap", "Testsoap", "20", "50", "Test Shed");
  item("zz-milk", "Testmilk", "10", "300", "Test Shed");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name: RegExp | string) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const alerts = () => screen.queryAllByRole("alert").map((a) => a.textContent).join(" ");
const saved = (id: string) => loadTransactions().find((t) => t.id === id)!;
const onHand = (id: string) => computeStockOnHand(stock(), loadTransactions()).get(id);
async function create() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="inventory-adjustments" />);
  await screen.findByTestId("stock-count-panel");
}
async function count(soap = "18", milk = "10") {
  await create();
  fireEvent.change(screen.getByLabelText(/everything kept in one place/), { target: { value: "Test Shed" } });
  type("Counted Testsoap", soap);
  type("Counted Testmilk", milk);
}
const edit = async (id: string) => {
  render(<TransactionRecordEditorWorkspace mode="edit" typeId="inventory-adjustments" recordId={id} />);
  await screen.findByTestId("stock-count-panel");
};
async function post(): Promise<TransactionRecord> {
  fireEvent.click(button("Post stock count"));
  await waitFor(() => expect(posted).toHaveLength(1));
  await waitFor(() => expect(saved(posted[0]!.id)).toBeTruthy());
  return saved(posted[0]!.id);
}

describe("a new count", () => {
  it("starts empty, on one page, in plain words, and posts nothing blank", async () => {
    await create();
    for (const gone of ["tx-status", "tx-due-date", "inv-sys-qty"]) expect(document.getElementById(gone)).toBeNull();
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(document.body.textContent).not.toMatch(/IAS 2|Rail|Weighted|Audit Memo|45,600/);
    expect(screen.queryAllByTestId("count-line")).toHaveLength(0);
    fireEvent.click(button("Post stock count"));
    await waitFor(() => expect(alerts()).toMatch(/Add the items you counted/));
    expect(posted).toHaveLength(0);
  });

  it("finds an item by typing, and shows what the books say without letting it be changed", async () => {
    await create();
    type("Find an item to count", "testso");
    fireEvent.keyDown(field("Find an item to count"), { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("book-qty").textContent).toBe("20"));
    expect(screen.getByTestId("book-qty").querySelector("input")).toBeNull();
    fireEvent.click(button("Post stock count"));
    await waitFor(() => expect(alerts()).toMatch(/1 item has no count yet: Testsoap/));
    type("Counted Testsoap", "-5");
    expect(field("Counted Testsoap").value).toBe("");
    expect(screen.getByText("Type a number, 0 or more.")).toBeTruthy();
  });

  it("posts several items with reasons, and the page, the record and the books agree", async () => {
    await count("18", "12");
    fireEvent.change(screen.getByLabelText("Reason for Testsoap"), { target: { value: "damaged" } });
    expect(within(field("Reason for Testmilk")).queryByText("Stolen")).toBeNull();
    type("What one Testmilk cost", "250");
    type("Counted by", "Bola");
    const summary = screen.getByTestId("stock-count-summary").textContent!;
    expect(summary).toMatch(/Value before₦4,000\.00Written off−₦100\.00Added\+₦500\.00Value after₦4,400\.00/);
    const t = await post();
    expect(t).toMatchObject({ status: "Posted", amountNgn: 600, counterparty: "Stock count", details: { countedBy: "Bola" } });
    expect(t.counterpartyId).toBeUndefined();
    const plan = buildPostingPlan(posted[0]!, { chart: CHART, stockItems: stock(), history: loadTransactions() });
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, (l.debitKobo - l.creditKobo) / 100])).toEqual([["1310", 500], ["5190", -500], ["5195", 100], ["1310", -100]]);
    expect([onHand("zz-soap"), onHand("zz-milk")]).toEqual([18, 12]);
  });

  it("counts a typed zero, warns about a big change and shows the entry in the fold-out", async () => {
    await count("0", "10");
    expect(screen.getByTestId("count-warning").textContent).toMatch(/100% less/);
    expect(within(screen.getByTestId("count-posting")).getByTestId("journal-preview").textContent).toMatch(/₦1,000\.00/);
    expect((await post()).amountNgn).toBe(1000);
  });

  it("uses the stock as at the date counted", async () => {
    upsertTransaction({
      id: "late-bill", typeId: "bills", reference: "B-1", counterparty: "X", date: "2026-06-10", dueDate: "2026-06-10", status: "Posted", amountNgn: 250, vatAmountNgn: 0,
      whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "", bankOrGlAccount: "", memo: "", details: {},
      lineItems: [{ id: "l", itemId: "zz-soap", description: "", accountCode: "1310", quantity: 5, unitPriceNgn: 50, vatApplicable: false }],
    });
    await count("20");
    const book = () => screen.getAllByTestId("book-qty")[1]!.textContent;
    const date = document.getElementById("tx-date")!;
    await waitFor(() => expect(book()).toBe("25"));
    fireEvent.change(date, { target: { value: "2026-06-09" } });
    fireEvent.blur(date);
    await waitFor(() => expect(book()).toBe("20"));
  });

  it("keeps a count that matched, saying nothing was posted", async () => {
    await count("20", "10");
    const t = await post();
    expect(t).toMatchObject({ status: "Posted", isPostedToLedger: false, amountNgn: 0 });
    await waitFor(() => expect(document.body.textContent).toMatch(/The count matched the books, so nothing was posted/));
  });

  it("offers a blank sheet for the items on it", async () => {
    await count();
    const link = screen.getByRole("link", { name: "Print a blank count sheet" });
    expect(link.getAttribute("href")).toMatch(/count-sheet\?items=zz-/);
    cleanup();
    render(<BlankCountSheetRouteClient itemIds={["zz-soap"]} date="2026-12-24" place="Shed" />);
    const paper = await screen.findByLabelText("Blank stock count sheet");
    expect(paper.textContent).toMatch(/T-zz-soapTestsoapTest Shed/);
    expect(paper.textContent).not.toMatch(/Testmilk|\b20\b/);
  });
});

describe("after saving", () => {
  it("locks a posted count; voiding asks why and puts the stock back", async () => {
    await count("18");
    const { id } = await post();
    cleanup();
    await edit(id);
    // Its own movement isn't in the book quantity.
    expect(screen.getAllByTestId("book-qty").map((q) => q.textContent)).toEqual(["10", "20"]);
    expect(field("Counted Testsoap").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /^(Remove|Add all)/ })).toBeNull();
    fireEvent.click(button("Void Stock count"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Wrong store" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void stock count" }));
    await waitFor(() => expect(saved(id)).toMatchObject({ status: "Voided", details: { voidReason: "Wrong store" } }));
    expect(onHand("zz-soap")).toBe(20);
  });

  it("reopens a draft where it was left, with nothing posted", async () => {
    await count("18", "");
    fireEvent.click(button(/^Save draft$/i));
    await waitFor(() => expect(posted).toHaveLength(1));
    const { id } = posted[0]!;
    await waitFor(() => expect(saved(id)).toMatchObject({ status: "Draft" }));
    expect(onHand("zz-soap")).toBe(20);
    cleanup();
    await edit(id);
    expect([field("Counted Testsoap").value, field("Counted Testmilk").value]).toEqual(["18", ""]);
    expect((document.getElementById("tx-counterparty") as HTMLInputElement).value).toBe("");
    fireEvent.click(button("Remove 1 not counted"));
    expect(screen.getAllByTestId("count-line")).toHaveLength(1);
  });

  it("shows an older one-item adjustment as a sheet", async () => {
    await edit("tx-adj-015");
    expect(screen.getByTestId("count-difference").textContent).toBe("−6");
    expect(screen.getByTestId("count-value").textContent).toBe("−₦45,600.00");
    expect(screen.getByTestId("old-count-reason").textContent).toMatch(/moisture/);
  });
});

describe("approval", () => {
  it("waits for approval above the limit, moves no stock, then posts once approved", async () => {
    approveReply = { status: 403, body: { code: "APPROVAL_LIMIT_EXCEEDED", message: "Above your limit." } };
    await count("0");
    fireEvent.click(button("Post stock count"));
    await waitFor(() => expect(posted).toHaveLength(1));
    const { id } = posted[0]!;
    await waitFor(() => expect(saved(id)).toMatchObject({ status: "Pending", details: { approvalStage: "awaiting-approval", submittedById: "u-1" } }));
    expect(onHand("zz-soap")).toBe(20);
    cleanup();
    await edit(id);
    expect(field("Counted Testsoap").matches(":disabled")).toBe(true);
    approveReply = { status: 200, body: { approvedBy: "Bola Checker", approvedById: "u-2", approvedAt: "2026-12-24T10:00:00.000Z", selfApproved: false } };
    fireEvent.click(button("Approve & Post"));
    await waitFor(() => expect(saved(id)).toMatchObject({ status: "Posted", isPostedToLedger: true, details: { approvedBy: "Bola Checker" } }));
    expect(onHand("zz-soap")).toBe(0);
  });

  it("stays on the page when stock changed meanwhile", async () => {
    approveReply = { status: 409, body: { code: "STOCK_CHANGED", message: "Stock has changed since this sheet was worked out." } };
    await count("18");
    fireEvent.click(button("Post stock count"));
    await waitFor(() => expect(alerts()).toMatch(/Stock has changed/));
    expect(posted).toHaveLength(0);
  });
});

describe("printing", () => {
  it("prints the finished count with its people and values", async () => {
    await count("18");
    type("Counted by", "Bola");
    const t = await post();
    cleanup();
    render(<PrintDocument tx={t} company={{ legalName: "Test Ltd" } as never} />);
    const text = screen.getByLabelText(/^Stock Count/).textContent!;
    expect(text).toMatch(/Testsoap.*20.*18.*−2.*−₦100\.00/);
    expect(text).toMatch(/Written off−₦100\.00/);
    expect(text).toMatch(/BolaCounted by/);
  });
});

describe("Build", () => {
  it("no longer starts with sample figures", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="assemblies" />);
    await screen.findByTestId("build-panel");
    expect(field("How many").value).toBe("");
    expect(screen.queryAllByTestId("build-part")).toHaveLength(0);
  });
});
