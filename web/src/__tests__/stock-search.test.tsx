/**
 * Stock search in a line's description box: the matching rules, and the box on the sales invoice.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { matchStockItems, moveHighlight } from "@/components/transactions/stock-search";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import { resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

const item = (id: string, code: string, name: string, isActive = true) => ({ id, code, name, isActive });
const ITEMS = [
  item("a", "SKU-100", "Bottled water 75cl"),
  item("b", "SKU-200", "Solar panel 400W"),
  item("c", "SKU-300", "Panel mounting kit"),
  item("d", "SKU-400", "Old solar panel", false),
];

describe("matchStockItems", () => {
  it("lists every active item for an empty search", () => {
    expect(matchStockItems(ITEMS, "  ").map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("matches every typed word in the code or name, starts-with first", () => {
    expect(matchStockItems(ITEMS, "panel").map((i) => i.id)).toEqual(["c", "b"]);
    expect(matchStockItems(ITEMS, "solar 400").map((i) => i.id)).toEqual(["b"]);
    expect(matchStockItems(ITEMS, "sku-3").map((i) => i.id)).toEqual(["c"]);
    expect(matchStockItems(ITEMS, "conference hall")).toEqual([]);
  });

  it("keeps a line's own inactive item, and hides other inactive ones", () => {
    expect(matchStockItems(ITEMS, "old").map((i) => i.id)).toEqual([]);
    expect(matchStockItems(ITEMS, "old", { keepId: "d" }).map((i) => i.id)).toEqual(["d"]);
  });

  it("stops at the limit", () => {
    expect(matchStockItems(ITEMS, "", { limit: 2 })).toHaveLength(2);
  });
});

describe("moveHighlight", () => {
  it("wraps round and starts from the top or bottom", () => {
    expect(moveHighlight(-1, 3, "ArrowDown")).toBe(0);
    expect(moveHighlight(2, 3, "ArrowDown")).toBe(0);
    expect(moveHighlight(-1, 3, "ArrowUp")).toBe(2);
    expect(moveHighlight(0, 3, "ArrowUp")).toBe(2);
    expect(moveHighlight(0, 0, "ArrowDown")).toBe(-1);
  });
});

describe("the description box on a sales invoice", () => {
  beforeEach(() => {
    resetTransactionsStore();
    resetAdminStore();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    upsertAdminRecord({
      id: "inv-search",
      module: "inventory",
      name: "Generator service kit",
      code: "SKU-777",
      category: "Stock",
      primaryMetricLabel: "On hand",
      primaryMetricValue: "4 units",
      contactOrNote: "",
      isActive: true,
      details: { priceLevel1: "₦8,000" },
    } as AdminRecord);
  });
  afterEach(() => vi.unstubAllGlobals());

  const box = () => screen.getByLabelText("Line 1 Description") as HTMLInputElement;

  it("has no separate inventory picker", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    expect(screen.queryByLabelText(/Inventory Item Picker/)).toBeNull();
    expect(box().getAttribute("role")).toBe("combobox");
  });

  it("finds stock as you type and picks it with the arrow keys and Enter", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    box().focus();
    fireEvent.change(box(), { target: { value: "generator" } });
    expect(box().getAttribute("aria-expanded")).toBe("true");
    const options = within(screen.getByRole("listbox", { name: "Stock items for line 1" })).getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toMatch(/Generator service kit.*SKU-777.*₦8,000\.00/);

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box().getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("Generator service kit");
    expect((screen.getByLabelText("Line 1 Unit Price (NGN)") as HTMLInputElement).value).toBe("8,000");
    // Enter moves on to the quantity, as it does from any description.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Line 1 Quantity");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps a typed description that matches no stock, and Escape closes the list", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    box().focus();
    fireEvent.change(box(), { target: { value: "Consulting day" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("Consulting day");
    expect((screen.getByLabelText("Line 1 Unit Price (NGN)") as HTMLInputElement).value).toBe("0");

    box().focus();
    fireEvent.change(box(), { target: { value: "SKU" } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("lists all stock from the chevron, and the open list passes an accessibility check", async () => {
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByTestId("tx-simple-pane");
    fireEvent.click(screen.getByRole("button", { name: "Show stock items for line 1" }));
    const options = within(screen.getByRole("listbox", { name: "Stock items for line 1" })).getAllByRole("option");
    expect(options.some((o) => /SKU-777/.test(o.textContent ?? ""))).toBe(true);
    const results = await axe.run(document.body, {
      runOnly: { type: "rule", values: ["aria-allowed-attr", "aria-required-children", "aria-required-parent", "aria-valid-attr-value", "button-name"] },
    });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(options.find((o) => /SKU-777/.test(o.textContent ?? ""))!);
    expect(box().value).toBe("Generator service kit");
  });
});
