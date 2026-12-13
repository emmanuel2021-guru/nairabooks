import React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import { accountChoices } from "@/components/admin/account-pickers";
import {
  TAX_CONSUMPTION,
  TAX_INPUT_VAT,
  TAX_OUTPUT_VAT,
  TAX_WHT,
  legacyTaxDetails,
  taxRateLabel,
  validateTaxRule,
} from "@/components/admin/tax-rules";

beforeEach(() => resetAdminStore());

const valid = {
  taxType: TAX_OUTPUT_VAT,
  taxAuthority: "FIRS / NRS Federal",
  taxRatePct: "7.5",
  effectiveDate: "2026-01-01",
  liabilityAccount: "2210 7.5% Output VAT Payable",
};
const codes = (details: Record<string, string>) =>
  accountChoices("taxes", "liabilityAccount", loadAdminRecords(), details).map((a) => a.code);

describe("tax rule checks", () => {
  it("accepts a well-formed VAT rule", () => {
    expect(validateTaxRule(valid, loadAdminRecords())).toEqual([]);
  });

  it("rejects text, negative and over-100 rates", () => {
    for (const taxRatePct of ["abc", "-5", "150"]) {
      expect(validateTaxRule({ ...valid, taxRatePct }, loadAdminRecords()).join(" ")).toMatch(/statutory rate/i);
    }
    expect(validateTaxRule({ ...valid, taxRatePct: "0" }, loadAdminRecords())).toEqual([]);
  });

  it("requires a tax control account of the right kind", () => {
    expect(validateTaxRule({ ...valid, liabilityAccount: "" }, loadAdminRecords()).join(" ")).toMatch(/tax control/i);
    expect(
      validateTaxRule({ ...valid, liabilityAccount: "2510 Bank Term Loan (36-Month Facility)" }, loadAdminRecords()).join(" "),
    ).toMatch(/isn't a current-liability tax account/);
  });

  it("rejects an end date before the effective date", () => {
    expect(validateTaxRule({ ...valid, endDate: "2025-12-31" }, loadAdminRecords()).join(" ")).toMatch(/end date/i);
  });

  it("offers only tax accounts that suit the tax type", () => {
    expect(codes({ taxType: TAX_OUTPUT_VAT })).toEqual(["2210"]);
    expect(codes({ taxType: TAX_WHT })).toEqual(["2220"]);
    // Trade payables and loans never qualify; the demo chart has no input VAT asset.
    expect(codes({ taxType: TAX_INPUT_VAT })).toEqual([]);
    expect(codes({ taxType: TAX_CONSUMPTION })).toEqual([]);
  });

  it("shows WHT with its doubled no-TIN rate", () => {
    expect(taxRateLabel({ taxType: TAX_WHT, taxRatePct: "5" })).toBe("5% (10% No-TIN)");
    expect(taxRateLabel({ taxType: TAX_OUTPUT_VAT, taxRatePct: "7.5" })).toBe("7.5%");
  });

  it("reads older rules' fields from their list line", () => {
    const records = loadAdminRecords();
    const lirs = records.find((r) => r.id === "tax-2")!;
    expect(legacyTaxDetails(lirs, records)).toMatchObject({
      taxType: TAX_CONSUMPTION,
      taxAuthority: "LIRS (Lagos State)",
      taxRatePct: "5",
    });
  });
});

describe("New Tax Rule form", () => {
  it("shows authority and rate from the fields below, and switches rate with the tax type", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="taxes" />);
    expect(screen.getByText("NRS Federal")).toBeTruthy();
    expect(screen.getByText("7.5%")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tax Type"), { target: { value: TAX_CONSUMPTION } });
    expect((screen.getByLabelText("Statutory Rate (%)") as HTMLInputElement).value).toBe("5");
    expect((screen.getByLabelText("Tax Authority") as HTMLSelectElement).value).toBe("LIRS (Lagos State)");
    expect(screen.getByText("LIRS State")).toBeTruthy();
  });

  it("refuses to save without a tax control account", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="taxes" />);
    fireEvent.change(screen.getByPlaceholderText(/tax rule name/i), { target: { value: "VAT" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Tax Rule/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/tax control GL account/i);
  });

  it("asks before Cancel discards typed changes", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="taxes" />);
    fireEvent.change(screen.getByPlaceholderText(/tax rule name/i), { target: { value: "VAT" } });
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    expect(screen.getByRole("alertdialog", { name: /Discard unsaved changes/i })).toBeTruthy();
  });
});
