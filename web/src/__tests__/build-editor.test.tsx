/** The build page driven as a user would; what it sends goes through the ledger's rules. */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as adminStore from "@/components/admin/admin-store";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { PrintDocument } from "@/components/transactions/print/documents";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import type { TransactionRecord } from "@/components/transactions/transactions-data";
import { buildPostingPlan, computeStockOnHand, type PostingChartAccount } from "@/lib/posting-rules";

/** The company's own chart, as the server reads it. */
const EXPENSE = /expens|cost/i;
const chart = (): PostingChartAccount[] =>
  loadAdminRecords()
    .filter((r) => r.module === "accounts")
    .map((r) => ({ code: r.code, name: r.name, category: EXPENSE.test(r.ifrsElement ?? r.category) ? "EXPENSE" : "ASSET" }));
const posted: TransactionRecord[] = [];
let approveReply: { status: number; body: unknown };
const stock = () => loadAdminRecords().filter((r) => r.module === "inventory");
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const u = String(url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  if (u.startsWith("/api/auth/session")) return json({ user: { id: "u-1", fullName: "Ada Maker" } });
  if (u.startsWith("/api/builds/approve")) return json(approveReply.body, approveReply.status);
  if (u === "/api/transactions" && init?.method === "POST") {
    const body = JSON.parse(String(init.body)) as TransactionRecord;
    const plan = buildPostingPlan(body, { chart: chart(), stockItems: stock(), history: loadTransactions() });
    if (plan.kind === "error") return json({ message: plan.message }, 422);
    posted.push(body);
    return json({ posted: plan.kind === "post", voucherId: "v", voucherNumber: "GL-1", reference: body.reference });
  }
  return json({}, 404);
});
const item = (id: string, name: string, qty: string, cost: string) =>
  upsertAdminRecord({
    id, module: "inventory", code: `T-${id}`, name, category: "", primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true,
    details: { itemClass: "Stock Item", qtyOnHand: qty, lastUnitCost: cost, glInventoryAcct: "1310 Merchandise Inventory" },
  } as never);

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  posted.length = 0;
  approveReply = { status: 200, body: { approvedBy: "Ada Maker", approvedById: "u-1", approvedAt: "2026-12-24T10:00:00.000Z", selfApproved: true } };
  vi.stubGlobal("fetch", fetchMock);
  item("zz-cloth", "Testcloth", "20", "100");
  item("zz-button", "Testbutton", "50", "10");
  item("zz-shirt", "Testshirt", "0", "0");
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
const summary = () => screen.getByTestId("build-summary").textContent;
const add = (name: string) => {
  type("Add a part", name);
  fireEvent.click(button(`Add ${name}`));
};
async function create() {
  render(<TransactionRecordEditorWorkspace mode="create" typeId="assemblies" />);
  await screen.findByTestId("build-panel");
}
async function shirts(many = "10", cloth = "1") {
  await create();
  type("Item built", "zz-shirt");
  type("How many", many);
  add("Testcloth");
  type("Testcloth for one", cloth);
}
const edit = async (id: string) => {
  render(<TransactionRecordEditorWorkspace mode="edit" typeId="assemblies" recordId={id} />);
  await screen.findByTestId("build-panel");
};
async function post(): Promise<TransactionRecord> {
  fireEvent.click(button("Post build"));
  await waitFor(() => expect(posted).toHaveLength(1));
  await waitFor(() => expect(saved(posted[0]!.id)).toBeTruthy());
  return saved(posted[0]!.id);
}

describe("a new build", () => {
  it("is one page in plain words, starts empty and won't post blank", async () => {
    await create();
    for (const gone of ["tx-status", "tx-due-date", "inv-yield-qty", "inv-unit-cost"]) expect(document.getElementById(gone)).toBeNull();
    expect(screen.queryByTestId("tx-creation-mode-toggle")).toBeNull();
    expect(document.body.textContent).not.toMatch(/SKU \/|Rail|Yield|Due \/ Target/);
    for (const label of ["Build no.", "Date built", "Item built", "How many"]) expect(field(label)).toBeTruthy();
    expect(button("Save Draft")).toBeTruthy();
    fireEvent.click(button("Post build"));
    await waitFor(() => expect(alerts()).toMatch(/Pick the item you built.*more than 0.*Add the parts/));
    type("How many", "-3");
    expect(field("How many").value).toBe("");
    expect(posted).toHaveLength(0);
  });

  it("posts parts, waste and labour, and the page, the record and the books agree", async () => {
    await shirts();
    type("Normal waste of Testcloth", "1");
    type("Testcloth lost by accident", "2");
    fireEvent.click(button("Add labour or another cost"));
    type("What cost 1 is for", "Wages");
    const account = field("Expense account for Wages") as unknown as HTMLSelectElement;
    const salaries = [...account.options].find((o) => /salar|payroll|wage/i.test(o.text));
    expect(salaries).toBeTruthy();
    expect([...account.options].some((o) => /cost of (goods|sales)/i.test(o.text))).toBe(false);
    fireEvent.change(account, { target: { value: salaries!.value } });
    type("Amount for Wages", "500");
    await waitFor(() => expect(summary()).toMatch(/Parts₦1,300\.00Labour and other costs₦500\.00Lost by accident \(expense\)−₦200\.00Cost of the finished items₦1,600\.00Cost of one₦160\.00/));
    expect(within(screen.getByTestId("build-posting")).getByTestId("journal-preview").textContent).toMatch(/1,600\.00/);
    const t = await post();
    expect(t).toMatchObject({ status: "Posted", amountNgn: 1600, counterparty: "Testshirt" });
    expect(t.counterpartyId).toBeUndefined();
    expect([onHand("zz-cloth"), onHand("zz-shirt")]).toEqual([7, 10]);
    const plan = buildPostingPlan(posted[0]!, { chart: chart(), stockItems: stock(), history: loadTransactions() });
    const wages = salaries!.value.split(" ")[0];
    expect(plan.kind === "post" && plan.lines.map((l) => [l.accountCode, (l.debitKobo - l.creditKobo) / 100])).toEqual(
      expect.arrayContaining([["1310", 1600], ["1310", -1300], [wages, -500]]),
    );
  });

  it("takes the parts out of stock and brings the finished item in", async () => {
    await shirts();
    const t = await post();
    expect(t).toMatchObject({ status: "Posted", amountNgn: 1000, counterparty: "Testshirt", details: { itemId: "zz-shirt", buildValueNgn: "1000" } });
    expect([onHand("zz-cloth"), onHand("zz-shirt")]).toEqual([10, 10]);
  });

  it("shows what's short and how many can be built, and won't post it", async () => {
    await shirts("25");
    await waitFor(() => expect(screen.getByTestId("part-short").textContent).toMatch(/5 short/));
    expect(screen.getByTestId("most-you-can-build").textContent).toMatch(/build 20\. Testcloth runs out first/);
    fireEvent.click(button("Post build"));
    await waitFor(() => expect(alerts()).toMatch(/Testcloth \(need 25, 20 in stock\)/));
    expect(posted).toHaveLength(0);
  });

  it("saves a recipe that fills in next time", async () => {
    await shirts("10", "2");
    fireEvent.click(button("Save as recipe"));
    await waitFor(() => expect(screen.getByTestId("recipe-note").textContent).toMatch(/Recipe saved/));
    cleanup();
    await create();
    type("Item built", "zz-shirt");
    type("How many", "4");
    await waitFor(() => expect(field("Total Testcloth used").value).toBe("8"));
    expect(screen.queryByRole("button", { name: /recipe/i })).toBeNull();
    type("Testcloth for one", "3");
    expect(button("Update the recipe")).toBeTruthy();
    fireEvent.click(button("Fill in from the recipe"));
    await waitFor(() => expect(field("Total Testcloth used").value).toBe("8"));
  });

  it("keeps a recipe saved before the page finished loading from the server", async () => {
    const before = JSON.stringify(loadAdminRecords());
    const hydrate = vi.spyOn(adminStore, "hydrateAdminFromServer").mockImplementation(async () => {
      // The late answer replaces the browser's copy with what the server had.
      adminStore.saveAdminRecords(JSON.parse(before));
    });
    await shirts("10", "2");
    fireEvent.click(button("Save as recipe"));
    await waitFor(() => expect(screen.getByTestId("recipe-note").textContent).toMatch(/Recipe saved/));
    expect(hydrate).toHaveBeenCalled();
    expect(loadAdminRecords().find((r) => r.id === "zz-shirt")?.details?.buildRecipe).toMatch(/zz-cloth/);
    await waitFor(() => expect(screen.queryByRole("button", { name: /recipe/i })).toBeNull());
    hydrate.mockRestore();
  });

  it("takes an item apart: parts come back, the item goes", async () => {
    item("zz-shirt", "Testshirt", "5", "150");
    await create();
    fireEvent.click(button("Take it apart"));
    type("Item taken apart", "zz-shirt");
    type("How many", "2");
    add("Testcloth");
    type("Testcloth got back", "2");
    expect(screen.queryByRole("button", { name: /labour/ })).toBeNull();
    await waitFor(() => expect(summary()).toMatch(/taken apart₦300\.00Cost not recovered−₦100\.00Back into stock₦200\.00/));
    const t = await post();
    expect(t).toMatchObject({ counterparty: "Testshirt (taken apart)", amountNgn: 300 });
    expect([onHand("zz-cloth"), onHand("zz-shirt")]).toEqual([22, 3]);
  });
});

describe("after saving", () => {
  it("keeps an unfinished draft out of the books and opens it again", async () => {
    await create();
    type("Item built", "zz-shirt");
    add("Testcloth");
    fireEvent.click(button("Save Draft"));
    await waitFor(() => expect(loadTransactions().some((t) => t.counterparty === "Testshirt")).toBe(true));
    const t = loadTransactions().find((x) => x.counterparty === "Testshirt")!;
    expect(t.status).toBe("Draft");
    expect(posted.filter((p) => p.status === "Posted")).toHaveLength(0);
    cleanup();
    await edit(t.id);
    expect(field("Item built").value).toBe("zz-shirt");
    expect(screen.getAllByTestId("build-part")).toHaveLength(1);
  });

  it("locks a posted build and needs a reason to void it", async () => {
    await shirts();
    const t = await post();
    cleanup();
    await edit(t.id);
    expect(field("How many").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    fireEvent.click(button(/Void/));
    const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"));
    expect(dialog.textContent).toMatch(/parts go back into stock/);
    const confirm = within(dialog).getAllByRole("button", { name: /void/i }).at(-1) as HTMLButtonElement;
    fireEvent.click(confirm);
    expect(saved(t.id).status).toBe("Posted");
  });

  it("sends a build above the limit for approval, moving no stock", async () => {
    approveReply = { status: 403, body: { code: "APPROVAL_LIMIT_EXCEEDED", message: "Above your limit." } };
    await shirts();
    const { id } = await post();
    expect(saved(id)).toMatchObject({ status: "Pending", details: { approvalStage: "awaiting-approval", submittedById: "u-1" } });
    expect(onHand("zz-cloth")).toBe(20);
    cleanup();
    await edit(id);
    approveReply = { status: 200, body: { approvedBy: "Bola Checker", approvedById: "u-2", approvedAt: "2026-12-24T10:00:00.000Z", selfApproved: false } };
    fireEvent.click(button("Approve & Post"));
    await waitFor(() => expect(saved(id)).toMatchObject({ status: "Posted", details: { approvedBy: "Bola Checker" } }));
    expect(onHand("zz-cloth")).toBe(10);
  });

  it("shows an older build with the figures it was posted with", async () => {
    upsertTransaction({
      id: "old-asm", typeId: "assemblies", reference: "ASM-OLD", counterparty: "Some Supplier", date: "2026-06-10", dueDate: "2026-06-10", status: "Posted", amountNgn: 100, vatAmountNgn: 0,
      whtRatePct: 0, whtAmountNgn: 0, paymentMethod: "", bankOrGlAccount: "", memo: "", isPostedToLedger: true, details: { itemId: "zz-shirt", yieldQuantity: "2", unitCost: "50" }, lineItems: [],
    });
    await edit("old-asm");
    expect(screen.getByTestId("older-build").textContent).toMatch(/2 built at ₦50\.00 each, ₦100\.00 in all/);
    expect(screen.queryByTestId("build-summary")).toBeNull();
  });

  it("prints a sheet to pick parts from and sign", async () => {
    await shirts();
    const t = await post();
    cleanup();
    render(<PrintDocument tx={t} company={{ legalName: "Test Ltd" } as never} />);
    const text = document.body.textContent!;
    expect(text).toMatch(/Testcloth/);
    expect(text).toMatch(/Cost of one₦100\.00/);
    for (const who of ["Parts issued by", "Built by", "Checked by"]) expect(text).toContain(who);
  });
});
