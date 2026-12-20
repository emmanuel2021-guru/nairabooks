import { describe, expect, it } from "vitest";

import { INITIAL_ADMIN_RECORDS } from "@/components/admin/admin-maintain-data";
import { inventoryHeadline, openingStockValue, validateInventoryItem } from "@/components/admin/inventory-rules";
import { customerPricing, priceTierHeadline, validateCustomerPricingLevel, validatePriceTier } from "@/components/admin/price-rules";
import { parseAccountCode, stockItemUnitCost, stockItemUnitPrice, toAmount } from "@/lib/posting-rules";

/** The demo company must be internally consistent, so the editors raise no warnings on it. */
const records = INITIAL_ADMIN_RECORDS;
const accounts = records.filter((r) => r.module === "accounts" && r.accountLevel !== "GROUP" && r.isActive);
const account = (value: string | undefined) => accounts.find((a) => a.code === parseAccountCode(value));

describe("demo data", () => {
  it("customers post to income accounts that exist, on price tiers in effect", () => {
    for (const c of records.filter((r) => r.module === "customers")) {
      const d = c.details ?? {};
      if (d.salesGlAccount) expect(account(d.salesGlAccount)?.ifrsElement, `${c.name} sales account`).toBe("Revenue");
      expect(validateCustomerPricingLevel(d, records), c.name).toEqual([]);
      if (d.pricingLevel?.includes(" · ")) expect(customerPricing(d.pricingLevel, records, "2026-12-15"), c.name).not.toBeNull();
    }
  });

  it("price tiers are valid", () => {
    for (const t of records.filter((r) => r.module === "prices")) {
      expect(validatePriceTier(t.details ?? {}, records), t.code).toEqual([]);
      expect(t.primaryMetricValue).toBe(priceTierHeadline(t.details ?? {}, records));
    }
  });

  it("stock items have a price, a cost, real accounts, and opening stock equal to the inventory balance", () => {
    const items = records.filter((r) => r.module === "inventory");
    let opening = 0;
    for (const item of items) {
      const d = item.details ?? {};
      expect(validateInventoryItem(d, records), item.code).toEqual([]);
      expect(stockItemUnitPrice(item), item.code).toBeGreaterThan(stockItemUnitCost(item));
      expect(stockItemUnitCost(item), item.code).toBeGreaterThan(0);
      for (const key of ["glSalesAcct", "glInventoryAcct", "glCogsAcct"]) expect(account(d[key]), `${item.code} ${key}`).toBeDefined();
      expect(item.primaryMetricValue).toBe(inventoryHeadline(d));
      opening += openingStockValue(d);
    }
    const inventoryGl = accounts.find((a) => a.code === "1310");
    expect(opening).toBe(toAmount(inventoryGl?.primaryMetricValue ?? "0"));
  });
});
