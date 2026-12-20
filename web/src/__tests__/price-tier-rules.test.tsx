import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { resetTransactionsStore } from "@/components/transactions/transactions-store";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";

/** Types the item's code in a line's description box and picks it from the stock list. */
function pickStock(lineLabel: string, code: string) {
  fireEvent.change(screen.getByLabelText(`${lineLabel} Description`), { target: { value: code } });
  fireEvent.click(screen.getByRole("option", { name: new RegExp(code) }));
}
import {
  customerPricing,
  linesBelowMarginFloor,
  pricingLevelChoices,
  priceTierHeadline,
  roundNaira,
  tierUnitPrice,
  validateCustomerPricingLevel,
  validatePriceTier,
} from "@/components/admin/price-rules";

function rec(partial: Partial<AdminRecord> & Pick<AdminRecord, "id" | "module" | "name" | "code">): AdminRecord {
  return {
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "",
    contactOrNote: "",
    isActive: true,
    details: {},
    ...partial,
  } as AdminRecord;
}

const ITEM = rec({
  id: "item-x",
  module: "inventory",
  name: "Solar Panel 400W",
  code: "SKU-900",
  primaryMetricValue: "10 units",
  details: { priceLevel1: "₦12,500", lastUnitCost: "₦9,000" },
});
const TIER = rec({
  id: "tier-w",
  module: "prices",
  name: "Wholesale",
  code: "PRC-900",
  details: { adjustmentPct: "-10", floorMarginPct: "18", roundingRule: "Nearest ₦50", eligibleSegment: "Wholesale Distributors" },
});

beforeEach(() => {
  resetTransactionsStore();
  resetAdminStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe("price tier rules", () => {
  it("rounds by the tier's rule and never goes below zero", () => {
    expect(roundNaira(11_249, "Nearest ₦100")).toBe(11_200);
    expect(roundNaira(11_226, "Nearest ₦50")).toBe(11_250);
    expect(roundNaira(11_225.555, "Exact Kobo (.00)")).toBe(11_225.56);
    expect(tierUnitPrice(12_500, { adjustmentPct: "-10", roundingRule: "Nearest ₦100" })).toBe(11_300);
    expect(tierUnitPrice(12_500, { adjustmentPct: "12.5", roundingRule: "Exact Kobo (.00)" })).toBe(14_062.5);
  });

  it("refuses impossible discounts, margins and dates", () => {
    const errs = (d: Record<string, string>) => validatePriceTier(d, [ITEM]).join(" ");
    expect(errs({ adjustmentPct: "-150", floorMarginPct: "18" })).toMatch(/less than 100%/);
    expect(errs({ adjustmentPct: "", floorMarginPct: "18" })).toMatch(/Enter the discount/);
    expect(errs({ adjustmentPct: "-8", floorMarginPct: "250" })).toMatch(/0% up to/);
    expect(errs({ adjustmentPct: "-8", effectiveFrom: "2026-12-31", effectiveTo: "2026-01-01" })).toMatch(/can't be before/);
    expect(errs({ adjustmentPct: "-8", floorMarginPct: "18" })).toBe("");
  });

  it("blocks a tier that sells its item below the margin floor", () => {
    // ₦12,500 less 40% = ₦7,500, under the ₦9,000 cost.
    expect(validatePriceTier({ adjustmentPct: "-40", floorMarginPct: "18", itemId: "SKU-900" }, [ITEM]).join(" ")).toMatch(
      /below the 18% floor/,
    );
    expect(validatePriceTier({ adjustmentPct: "-8", itemId: "SKU-404" }, [ITEM]).join(" ")).toMatch(/isn't in your inventory/);
  });

  it("shows the item's tier price, or the % rule when the tier covers every item", () => {
    expect(priceTierHeadline({ adjustmentPct: "-10", roundingRule: "Nearest ₦100", itemId: "SKU-900" }, [ITEM])).toBe("₦11,300.00");
    expect(priceTierHeadline({ adjustmentPct: "-10" }, [ITEM])).toBe("10% off list price");
    expect(priceTierHeadline({ adjustmentPct: "abc" }, [ITEM])).toBe("Not set");
  });

  it("offers only active tiers of the customer's segment, and checks the pick on save", () => {
    const retail = rec({ ...TIER, id: "tier-r", code: "PRC-901", details: { adjustmentPct: "5", eligibleSegment: "Walk-In Retail" } });
    const off = rec({ ...TIER, id: "tier-o", code: "PRC-902", isActive: false });
    const all = [TIER, retail, off];
    expect(pricingLevelChoices(all, "Wholesale Distributors").map((t) => t.code)).toEqual(["PRC-900"]);
    expect(pricingLevelChoices(all).map((t) => t.code)).toEqual(["PRC-900", "PRC-901"]);
    expect(
      validateCustomerPricingLevel({ pricingLevel: "PRC-900 · Wholesale", customerSegment: "Walk-In Retail" }, all).join(" "),
    ).toMatch(/is for Wholesale Distributors/);
    expect(validateCustomerPricingLevel({ pricingLevel: "PRC-902 · Wholesale" }, all).join(" ")).toMatch(/inactive/);
    // Old flat-discount levels skipped margin floors and dates: the customer must move to a tier.
    expect(validateCustomerPricingLevel({ pricingLevel: "Corporate Tier A (-8%)" }, all).join(" ")).toMatch(/isn't a price tier/);
    expect(validateCustomerPricingLevel({ pricingLevel: "Standard Retail Price" }, all)).toEqual([]);
  });

  it("applies a tier only inside its dates and to its own item; old flat-discount levels price at list", () => {
    const dated = rec({ ...TIER, details: { ...TIER.details, effectiveFrom: "2026-01-01", effectiveTo: "2026-06-30" } });
    expect(customerPricing("PRC-900 · Wholesale", [dated], "2026-07-01")).toBeNull();
    expect(customerPricing("PRC-900 · Wholesale", [dated], "2026-03-01")?.priceFor(ITEM)).toBe(11_250);
    const itemOnly = rec({ ...TIER, details: { ...TIER.details, itemId: "SKU-777" } });
    expect(customerPricing("PRC-900 · Wholesale", [itemOnly], "2026-03-01")?.priceFor(ITEM)).toBeNull();
    expect(customerPricing("Corporate Tier A (-8%)", [], "2026-03-01")).toBeNull();
    expect(customerPricing("Standard Retail Price", [TIER], "2026-03-01")).toBeNull();
  });

  it("flags lines under the margin floor", () => {
    const below = linesBelowMarginFloor([{ itemId: "item-x", unitPriceNgn: 10_000 }, { itemId: "item-x", unitPriceNgn: 12_000 }], [ITEM], 18);
    expect(below.map((b) => b.index)).toEqual([0]);
  });
});

describe("price tier editor", () => {
  it("won't save a 150% discount, a 250% margin, and shows a worked-out unit price", () => {
    upsertAdminRecord(ITEM);
    render(<AdminRecordEditorWorkspace mode="create" moduleId="prices" />);
    fireEvent.change(screen.getByLabelText("Price Tier Name"), { target: { value: "Bad Tier" } });
    fireEvent.change(screen.getByLabelText("Discount / Markup Percentage (%)"), { target: { value: "-150" } });
    fireEvent.change(screen.getByLabelText("Minimum Gross Margin Floor (%)"), { target: { value: "250" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Price Tier/i }));
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).toMatch(/less than 100%/);
    expect(alert).toMatch(/0% up to/);
    expect(loadAdminRecords().some((r) => r.name === "Bad Tier")).toBe(false);

    fireEvent.change(screen.getByLabelText("Discount / Markup Percentage (%)"), { target: { value: "-10" } });
    fireEvent.change(screen.getByLabelText("Minimum Gross Margin Floor (%)"), { target: { value: "18" } });
    expect(document.getElementById("editor-balance-amount")?.tagName).toBe("OUTPUT");
    expect(document.getElementById("editor-balance-amount")?.textContent).toBe("10% off list price");
    fireEvent.click(screen.getByRole("button", { name: /Create Price Tier/i }));
    const saved = loadAdminRecords().find((r) => r.name === "Bad Tier");
    expect(saved?.primaryMetricValue).toBe("10% off list price");
    expect(saved?.category).toBe("Corporate Key Accounts");
  });
});

describe("price tiers on a new invoice", () => {
  it("prices stock at the customer's tier and warns below the margin floor", async () => {
    upsertAdminRecord(ITEM);
    upsertAdminRecord(TIER);
    upsertAdminRecord(rec({ id: "cus-w", module: "customers", name: "Bulk Buyer", code: "CUS-990", details: { pricingLevel: "PRC-900 · Wholesale" } }));
    render(<TransactionRecordEditorWorkspace mode="create" typeId="sales-invoicing" />);
    await screen.findByLabelText("Line 1 Description");
    fireEvent.change(document.getElementById("tx-counterparty")!, { target: { value: "Bulk Buyer" } });
    fireEvent.click(screen.getByRole("option", { name: /Bulk Buyer/ }));
    pickStock("Line 1", "SKU-900");
    const price = screen.getByLabelText("Line 1 Unit Price (NGN)") as HTMLInputElement;
    expect(price.value).toBe("11,250");
    expect(screen.getByTestId("pricing-discount-note").textContent).toMatch(/10% off list price/);
    expect(screen.queryByTestId("pricing-floor-warning")).toBeNull();

    fireEvent.change(price, { target: { value: "10000" } });
    expect(screen.getByTestId("pricing-floor-warning").textContent).toMatch(/18% minimum gross margin/);
  });
});
