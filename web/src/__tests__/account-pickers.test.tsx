import React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore } from "@/components/admin/admin-store";
import { accountChoices, accountPickerRule } from "@/components/admin/account-pickers";
import { MODULE_EDITOR_BLUEPRINTS } from "@/components/admin/admin-editor-schemas";

beforeEach(() => resetAdminStore());

const codes = (moduleId: string, key: string) =>
  accountChoices(moduleId, key, loadAdminRecords()).map((a) => a.code);

function optionTexts(label: RegExp): { value: string; texts: string[] } {
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  return { value: select.value, texts: Array.from(select.options).map((o) => o.text) };
}

describe("chart-of-account pickers", () => {
  it("no admin form carries a hard-coded account code as a default", () => {
    for (const blueprint of Object.values(MODULE_EDITOR_BLUEPRINTS)) {
      for (const field of blueprint.fields) {
        if (accountPickerRule(blueprint.moduleId, field.key)) {
          expect(field.defaultValue ?? "", `${blueprint.moduleId}.${field.key}`).toBe("");
          expect(field.options ?? [], `${blueprint.moduleId}.${field.key}`).toEqual([]);
        }
        expect(field.defaultValue ?? "", `${blueprint.moduleId}.${field.key}`).not.toMatch(/^\d{4}\s*—/);
      }
    }
  });

  it("offers each field only the right kind of account from the demo chart", () => {
    expect(codes("inventory", "glSalesAcct")).toEqual(["4010", "4020"]);
    expect(codes("inventory", "glInventoryAcct")).toEqual(["1310"]);
    // Cost of sales only (IAS 2.34): operating expenses such as power or salaries don't qualify.
    expect(codes("inventory", "glCogsAcct")).toEqual(["5010"]);
    expect(codes("inventory", "glCogsAcct")).not.toContain("1310");
    // The demo chart has no payroll liability yet: the rule then posts to the automatic payable account.
    expect(codes("payroll", "liabilityAcct")).toEqual([]);
    expect(codes("payroll", "expenseAcct")).toEqual(["6110"]);
    expect(codes("assets", "assetClassGl")).toEqual(["1510", "1530", "1540"]);
    expect(codes("taxes", "liabilityAccount")).toContain("2210");
  });

  it("stock item GL fields start on Automatic and list only matching accounts", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="inventory" />);
    fireEvent.click(screen.getByRole("button", { name: /^Full Creation$/i }));
    fireEvent.click(screen.getByRole("tab", { name: /GL Accounts & Stock/ }));
    const cogs = optionTexts(/GL Cost of Sales Account/);
    expect(cogs.value).toBe("");
    expect(cogs.texts[0]).toMatch(/Automatic/);
    expect(cogs.texts.some((t) => /^5010/.test(t))).toBe(true);
    expect(cogs.texts.some((t) => /^(1110|2110|4010)/.test(t))).toBe(false);
    expect(optionTexts(/GL Sales Account/).value).toBe("");
    expect(optionTexts(/GL Inventory Account/).value).toBe("");
  });

  it("a fixed asset can only be filed under PPE (no accumulated depreciation or software)", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="assets" />);
    const ppe = optionTexts(/Fixed Asset \(PPE\) Account/);
    expect(ppe.value).toBe("");
    expect(ppe.texts.some((t) => /1590|1610/.test(t))).toBe(false);
    expect(ppe.texts.some((t) => /^1530/.test(t))).toBe(true);
  });
});
