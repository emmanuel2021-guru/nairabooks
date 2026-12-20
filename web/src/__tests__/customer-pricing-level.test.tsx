import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

/** Types the item's code in a line's description box and picks it from the stock list. */
function pickStock(lineLabel: string, code: string) {
  fireEvent.change(screen.getByLabelText(`${lineLabel} Description`), { target: { value: code } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(code) }));
}

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return {
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 DR",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  upsertAdminRecord(rec({ id: "item-x", module: "inventory", name: "Solar Panel 400W", code: "SKU-900", primaryMetricValue: "10 units", details: { priceLevel1: "₦12,500" } }));
  upsertAdminRecord(
    rec({
      id: "tier-a",
      module: "prices",
      name: "Corporate Tier",
      code: "PRC-801",
      details: { adjustmentPct: "-8", roundingRule: "Exact Kobo (.00)" },
    }),
  );
  upsertAdminRecord(rec({ id: "cus-a", module: "customers", name: "Tier A Hotel", code: "CUS-901", details: { pricingLevel: "PRC-801 · Corporate Tier" } }));
  upsertAdminRecord(rec({ id: "cus-s", module: "customers", name: "Standard Shop", code: "CUS-902", details: { pricingLevel: "Standard Retail Price" } }));
});
afterEach(() => vi.unstubAllGlobals());

function pickCustomer(name: string) {
  fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}

describe("pricing level discounts on a new invoice", () => {
  it("prices stock at list less the customer's discount, re-prices on customer change, and keeps typed prices", async () => {
    expect(loadAdminRecords().some((r) => r.code === "SKU-900")).toBe(true);
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByLabelText("Line 1 Description");
    const price = (n: number) => (screen.getByLabelText(`Line ${n} Unit Price (NGN)`) as HTMLInputElement).value;

    pickStock("Line 1", "SKU-900");
    expect(price(1)).toBe("12,500");

    fireEvent.click(screen.getByRole("button", { name: /Add Line Item/i }));
    pickStock("Line 2", "SKU-900");
    fireEvent.change(screen.getByLabelText("Line 2 Unit Price (NGN)"), { target: { value: "13000" } });

    pickCustomer("Tier A Hotel");
    expect(price(1)).toBe("11,500");
    expect(price(2)).toBe("13,000");
    expect(screen.getByTestId("pricing-discount-note").textContent).toMatch(/8% off list price/);

    pickCustomer("Standard Shop");
    expect(price(1)).toBe("12,500");
    expect(price(2)).toBe("13,000");
    expect(screen.queryByTestId("pricing-discount-note")).toBeNull();
  });
});
