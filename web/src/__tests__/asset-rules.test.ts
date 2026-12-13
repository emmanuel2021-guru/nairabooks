import { describe, expect, it } from "vitest";
import { INITIAL_ADMIN_RECORDS } from "@/components/admin/admin-maintain-data";
import {
  assetClassLabel,
  assetHeadline,
  defaultAssetAccounts,
  depreciationSchedule,
  validateAssetDetails,
} from "@/components/admin/asset-rules";

const base = {
  assetClassGl: "1530 Motor Vehicles",
  acquisitionDate: "2026-02-15",
  acquisitionCost: "14500000",
  residualValue: "1500000",
  usefulLifeYears: "5",
  depreciationMethod: "Straight-Line",
  accumDepreciationAccount: "1590 Accumulated Depreciation — PPE",
  depreciationExpenseAccount: "6190 Depreciation & Amortisation Expense",
};

describe("fixed asset depreciation (IAS 16)", () => {
  it("straight line spreads cost less residual evenly, and month 12 absorbs the rounding", () => {
    const s = depreciationSchedule(base)!;
    expect(s.firstYear).toBe(2600000);
    expect(s.monthly).toBe(216666.67);
    expect(s.finalMonth).toBe(216666.63);
    expect(s.monthly * 11 + s.finalMonth).toBeCloseTo(2600000, 2);
  });

  it("reducing balance uses a rate that brings cost down to the residual value over the life", () => {
    const s = depreciationSchedule({ ...base, depreciationMethod: "Reducing Balance" })!;
    expect(s.rate).toBeCloseTo(1 - (1500000 / 14500000) ** (1 / 5), 10);
    expect(s.firstYear).not.toBe(2600000);
    expect(s.firstYear).toBeCloseTo(14500000 * s.rate, 1);
    // Five years at that rate leave exactly the residual value.
    expect(14500000 * (1 - s.rate) ** 5).toBeCloseTo(1500000, 0);
  });

  it("reducing balance with no residual value uses the double-declining rate", () => {
    const s = depreciationSchedule({ ...base, residualValue: "0", depreciationMethod: "Reducing Balance" })!;
    expect(s.rate).toBe(0.4);
    expect(s.firstYear).toBe(5800000);
  });

  it("gives no figure for values the standard doesn't allow", () => {
    expect(depreciationSchedule({ ...base, usefulLifeYears: "0" })).toBeNull();
    expect(depreciationSchedule({ ...base, usefulLifeYears: "-5" })).toBeNull();
    expect(depreciationSchedule({ ...base, acquisitionCost: "-100" })).toBeNull();
    expect(depreciationSchedule({ ...base, residualValue: "20000000" })).toBeNull();
  });
});

describe("fixed asset checks", () => {
  const records = INITIAL_ADMIN_RECORDS;

  it("accepts a complete asset", () => {
    expect(validateAssetDetails(base, records)).toEqual([]);
  });

  it("blocks residual ≥ cost, zero or negative life, and a missing or text cost", () => {
    expect(validateAssetDetails({ ...base, residualValue: "14500000" }, records).join(" ")).toMatch(/less than the Acquisition Cost/);
    expect(validateAssetDetails({ ...base, usefulLifeYears: "0" }, records).join(" ")).toMatch(/Useful Life/);
    expect(validateAssetDetails({ ...base, usefulLifeYears: "-5" }, records).join(" ")).toMatch(/Useful Life/);
    expect(validateAssetDetails({ ...base, acquisitionCost: "" }, records).join(" ")).toMatch(/Acquisition Cost/);
    expect(validateAssetDetails({ ...base, acquisitionCost: "abc-12" }, records).join(" ")).toMatch(/Acquisition Cost/);
  });

  it("requires the PPE, accumulated depreciation and expense accounts, of the right kind", () => {
    expect(validateAssetDetails({ ...base, assetClassGl: "" }, records).join(" ")).toMatch(/Pick the Fixed Asset \(PPE\) Account/);
    expect(
      validateAssetDetails({ ...base, accumDepreciationAccount: "1530 Motor Vehicles" }, records).join(" "),
    ).toMatch(/isn't an accumulated depreciation account/);
  });

  it("blocks an available-for-use date before acquisition", () => {
    expect(validateAssetDetails({ ...base, availableForUseDate: "2026-01-01" }, records).join(" ")).toMatch(/can't be before/);
  });

  it("derives the list class and headline from the details", () => {
    expect(assetClassLabel(base)).toBe("Motor Vehicles");
    expect(assetHeadline(base)).toBe("₦14,500,000.00");
    expect(defaultAssetAccounts(records)).toEqual({
      accumDepreciationAccount: "1590 Accumulated Depreciation — PPE",
      depreciationExpenseAccount: "6190 Depreciation & Amortisation Expense",
    });
  });
});
