import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { AdminRecordEditorWorkspace } from "@/components/admin/AdminRecordEditorWorkspace";
import { loadAdminRecords, resetAdminStore, upsertAdminRecord } from "@/components/admin/admin-store";
import { loadTransactions, resetTransactionsStore, upsertTransaction } from "@/components/transactions/transactions-store";
import { TransactionRecordEditorWorkspace } from "@/components/transactions/TransactionRecordEditorWorkspace";
import { buildPostingPlan } from "@/lib/posting-rules";
import {
  COMPOSABLE_MODULES,
  SECTOR_TEMPLATES,
  buildComposableAccounts,
  getIfrsGroupForAccount,
} from "@/components/onboarding/company-wizard-data";
import { suggestLineAccountCode, type PostingChartAccount } from "@/lib/posting-rules";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  CONTROL_ONLY_POLICY,
  groupCodeRange,
  groupForCode,
  normalSideForElement,
  presentationForElement,
  suggestAccountCode,
  suggestGroupCode,
  validateAccountForm,
} from "@/components/admin/account-rules";

const acc = (code: string, level: "GROUP" | "INDIVIDUAL", parent?: string): AdminRecord => ({
  id: `a-${code}`,
  module: "accounts",
  name: `Account ${code}`,
  code,
  category: "Assets — Non-Current",
  primaryMetricLabel: "Balance",
  primaryMetricValue: "₦0.00",
  contactOrNote: "",
  isActive: true,
  accountLevel: level,
  parentGroupCode: parent,
  ifrsElement: "Assets — Non-Current",
});

beforeEach(() => {
  resetAdminStore();
  resetTransactionsStore();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => vi.unstubAllGlobals());

describe("chart of accounts rules", () => {
  it("gives assets and expenses a debit normal balance, the rest credit", () => {
    expect(normalSideForElement("Assets — Current")).toBe("DR");
    expect(normalSideForElement("Expenses")).toBe("DR");
    expect(normalSideForElement("Liabilities — Non-Current")).toBe("CR");
    expect(normalSideForElement("Equity")).toBe("CR");
    expect(normalSideForElement("Revenue")).toBe("CR");
  });

  it("presents non-current liabilities and cost of sales on their own IAS 1 lines", () => {
    expect(presentationForElement("Liabilities — Non-Current")).toMatch(/Non-Current Liability/);
    expect(presentationForElement("Expenses", "Cost of Sales")).toMatch(/Cost of Sales/);
    expect(presentationForElement("Expenses", "Administrative Expenses")).toMatch(/Operating Expense/);
  });

  it("suggests the next free code inside the group, never a used one or the next group's code", () => {
    const chart = [acc("1500", "GROUP"), acc("1510", "INDIVIDUAL", "1500"), acc("1590", "INDIVIDUAL", "1500"), acc("1600", "GROUP")];
    expect(suggestAccountCode(chart, "1500")).toBe("1520");
    const full = [acc("1500", "GROUP"), ...[10, 20, 30, 40, 50, 60, 70, 80, 90].map((n) => acc(String(1500 + n), "INDIVIDUAL", "1500"))];
    expect(suggestAccountCode(full, "1500")).toBe("1501");
    expect(suggestGroupCode([acc("1000", "GROUP"), acc("1100", "GROUP"), acc("1110", "INDIVIDUAL", "1100")], "Assets — Current")).toBe("1200");
  });

  it("rejects non-numeric codes, balances on group headings and a missing parent", () => {
    const chart = [acc("1500", "GROUP")];
    expect(validateAccountForm({ code: "1520", accountLevel: "INDIVIDUAL", parentGroupCode: "1500", openingAmount: 100 }, chart)).toEqual([]);
    expect(validateAccountForm({ code: "CASH-1", accountLevel: "INDIVIDUAL", parentGroupCode: "1500", openingAmount: 0 }, chart).join(" ")).toMatch(/3 to 6 digits/);
    expect(validateAccountForm({ code: "1700", accountLevel: "GROUP", parentGroupCode: "", openingAmount: 5000 }, chart).join(" ")).toMatch(/can't hold a balance/);
    expect(validateAccountForm({ code: "1520", accountLevel: "INDIVIDUAL", parentGroupCode: "9999", openingAmount: 0 }, chart).join(" ")).toMatch(/parent group/);
  });
});

describe("new GL account form", () => {
  const groups = () => loadAdminRecords().filter((r) => r.module === "accounts" && r.accountLevel === "GROUP");

  it("follows the parent group: code, normal balance, statement line and opening side", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="accounts" />);
    const liability = groups().find((g) => g.ifrsElement?.startsWith("Liabilities"));
    expect(liability).toBeDefined();

    fireEvent.change(screen.getByLabelText("Parent Group Account"), { target: { value: liability!.code } });

    const code = (screen.getByLabelText("GL Code") as HTMLInputElement).value;
    expect(code).toBe(suggestAccountCode(loadAdminRecords(), liability!.code));
    expect(code.slice(0, 2)).toBe(liability!.code.slice(0, 2));
    expect((screen.getByLabelText("Normal Statement Balance") as HTMLSelectElement).value).toMatch(/^Credit Normal/);
    expect(screen.getByRole("button", { name: "CR (Credit)" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a code the user typed when the parent changes", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="accounts" />);
    fireEvent.change(screen.getByLabelText("GL Code"), { target: { value: "1555" } });
    fireEvent.change(screen.getByLabelText("Parent Group Account"), { target: { value: groups()[0]!.code } });
    expect((screen.getByLabelText("GL Code") as HTMLInputElement).value).toBe("1555");
  });

  it("a group heading takes no opening balance", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="accounts" />);
    fireEvent.change(screen.getByLabelText("Opening Balance (₦)"), { target: { value: "50000" } });
    fireEvent.change(screen.getByLabelText("IFRS Account Level"), { target: { value: "GROUP" } });
    const balance = screen.getByLabelText("Opening Balance (₦)") as HTMLInputElement;
    expect(balance.disabled).toBe(true);
    expect(balance.value).toBe("₦0.00");
  });

  it("refuses a code the ledger can't post to", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="accounts" />);
    fireEvent.change(screen.getByLabelText("GL Code"), { target: { value: "CASH-1" } });
    fireEvent.change(screen.getByLabelText("GL Account Name"), { target: { value: "Petty Cash Lekki" } });
    fireEvent.click(screen.getByRole("button", { name: /Create GL Account/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/3 to 6 digits/);
    expect(loadAdminRecords().some((r) => r.name === "Petty Cash Lekki")).toBe(false);
  });

  it("shows no made-up history for a new account", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="accounts" />);
    fireEvent.click(screen.getByText("Full Creation"));
    fireEvent.click(screen.getByRole("tab", { name: "Period History" }));
    expect(screen.getByText(/Nothing is posted to a new account yet/)).toBeTruthy();
    expect(screen.queryByText(/Period 08/)).toBeNull();
  });
});

describe("GL code must sit in its parent group's number block", () => {
  const chart = [acc("1000", "GROUP"), acc("1100", "GROUP"), acc("1500", "GROUP"), acc("6000", "GROUP")];
  const check = (code: string, parent: string, checkCodeRange?: boolean) =>
    validateAccountForm({ code, accountLevel: "INDIVIDUAL", parentGroupCode: parent, openingAmount: 0, checkCodeRange }, chart).join(" ");

  it("places a code in the most specific group whose block holds it", () => {
    expect(groupForCode("1520", chart)?.code).toBe("1500");
    expect(groupForCode("1020", chart)?.code).toBe("1000");
    expect(groupForCode("6110", chart)?.code).toBe("6000");
    expect(groupCodeRange("1500")).toEqual({ low: "1501", high: "1599" });
    expect(groupCodeRange("6000")).toEqual({ low: "6001", high: "6999" });
  });

  it("accepts codes inside the block and rejects codes outside it, naming the right block", () => {
    expect(check("1520", "1500")).toBe("");
    expect(check("6110", "6000")).toBe("");
    expect(check("1010", "1500")).toMatch(/outside 1500 .*1501 to 1599 \(1010 is in the 1000 .* block\)/);
    expect(check("15200", "1500")).toMatch(/outside 1500/);
  });

  it("leaves a saved account's existing number alone when neither code nor parent changed", () => {
    expect(check("1010", "1500", false)).toBe("");
  });

  it("suggests only codes inside the parent's block, skipping a sub-group's block", () => {
    const withSub = [acc("1000", "GROUP"), acc("1100", "GROUP"), acc("1010", "INDIVIDUAL", "1000")];
    const code = suggestAccountCode(withSub, "1000");
    expect(code).toBe("1020");
    expect(groupForCode(code, withSub)?.code).toBe("1000");
  });

  it("every sector template (with any add-on module) numbers each account inside its group's block", () => {
    const charts = SECTOR_TEMPLATES.flatMap((t) => [
      t.accounts,
      buildComposableAccounts(t.accounts, COMPOSABLE_MODULES),
    ]);
    for (const accounts of charts) {
      const records: AdminRecord[] = [];
      for (const a of accounts) {
        const g = getIfrsGroupForAccount(a);
        if (!records.some((r) => r.code === g.groupCode)) records.push(acc(g.groupCode, "GROUP"));
      }
      for (const a of accounts) records.push(acc(a.code, "INDIVIDUAL", getIfrsGroupForAccount(a).groupCode));
      const codes = records.map((r) => r.code);
      expect(new Set(codes).size).toBe(codes.length); // no account shares a group's code
      for (const a of accounts) {
        const parent = getIfrsGroupForAccount(a).groupCode;
        expect(groupForCode(a.code, records)?.code, `${a.code} ${a.accountName}`).toBe(parent);
      }
    }
  });

  it("checks the block on a new account in the form", () => {
    render(<AdminRecordEditorWorkspace mode="create" moduleId="accounts" />);
    const parent = (screen.getByLabelText("Parent Group Account") as HTMLSelectElement).value;
    expect(screen.getByText(new RegExp(`under ${parent}$`))).toBeTruthy();
    fireEvent.change(screen.getByLabelText("GL Code"), { target: { value: "9990" } });
    fireEvent.change(screen.getByLabelText("GL Account Name"), { target: { value: "Misfiled Account" } });
    fireEvent.click(screen.getByRole("button", { name: /Create GL Account/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/9990 is outside/);
    expect(loadAdminRecords().some((r) => r.name === "Misfiled Account")).toBe(false);
  });
});

describe("control accounts on General Journal lines", () => {
  it("the posting rules reject a journal line on a control account", () => {
    const chart = [
      { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" as const, controlOnly: true },
      { code: "4010", name: "Sales", category: "REVENUE" as const },
    ];
    const plan = buildPostingPlan(
      {
        typeId: "general-journal",
        reference: "JV-1",
        date: "2026-03-01",
        lineItems: [
          { id: "1", description: "", accountCode: "1210", quantity: 1, unitPriceNgn: 0, vatApplicable: false, debitNgn: 500 },
          { id: "2", description: "", accountCode: "4010", quantity: 1, unitPriceNgn: 0, vatApplicable: false, creditNgn: 500 },
        ],
      } as never,
      { chart },
    );
    expect(plan.kind).toBe("error");
    expect(plan.kind === "error" && plan.message).toMatch(/Line 1: 1210 .*control account/);
  });

  it("an existing draft journal on an account later made control-only is flagged and can't be posted", () => {
    const receivable = loadAdminRecords().find(
      (r) => r.module === "accounts" && r.accountLevel !== "GROUP" && /receivable/i.test(r.name) && /^\d+$/.test(r.code),
    )!;
    const other = loadAdminRecords().find(
      (r) => r.module === "accounts" && r.accountLevel !== "GROUP" && r.ifrsElement === "Revenue" && /^\d+$/.test(r.code),
    )!;
    upsertAdminRecord({ ...receivable, details: { ...receivable.details, allowDirectPosting: CONTROL_ONLY_POLICY } });
    upsertTransaction({
      id: "tx-old-jv",
      typeId: "general-journal",
      reference: "JV-OLD-1",
      counterparty: "General",
      date: "2026-02-01",
      status: "Draft",
      amountNgn: 1000,
      vatAmountNgn: 0,
      whtRatePct: 0,
      whtAmountNgn: 0,
      paymentMethod: "",
      bankOrGlAccount: "",
      memo: "Old journal",
      lineItems: [
        { id: "l1", description: "", accountCode: `${receivable.code} ${receivable.name}`, quantity: 1, unitPriceNgn: 0, vatApplicable: false, debitNgn: 1000 },
        { id: "l2", description: "", accountCode: `${other.code} ${other.name}`, quantity: 1, unitPriceNgn: 0, vatApplicable: false, creditNgn: 1000 },
      ],
    } as never);
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<TransactionRecordEditorWorkspace mode="edit" typeId="general-journal" recordId="tx-old-jv" />);
    expect(screen.getByTestId("journal-control-warning").textContent).toContain(`line 1 (${receivable.code}`);

    fireEvent.click(screen.getByRole("button", { name: "Post journal" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Line 1: .*can't be used on a journal/);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/transactions", expect.anything());
    expect(loadTransactions().find((t) => t.id === "tx-old-jv")?.memo).toBe("Old journal");
  });
});

describe("posting rules after the template renumbering", () => {
  const sale = (chart: PostingChartAccount[]) => {
    const plan = buildPostingPlan(
      {
        typeId: "sales-invoicing",
        reference: "INV-1",
        date: "2026-03-01",
        counterparty: "Ada Stores",
        amountNgn: 1000,
        lineItems: [{ id: "1", description: "Rice", accountCode: "", quantity: 1, unitPriceNgn: 1000, vatApplicable: false }],
      } as never,
      { chart },
    );
    if (plan.kind !== "post") throw new Error(plan.kind);
    return plan.lines.find((l) => l.debitKobo > 0)!.accountCode;
  };
  const sales = { code: "4010", name: "Sales Revenue", category: "REVENUE" as const };

  it("a new company's receivables are 1210 and its stock 1310", () => {
    const chart: PostingChartAccount[] = [
      { code: "1125", name: "POS & PSP Clearing Receivable", category: "ASSET" },
      { code: "1210", name: "Trade Accounts Receivable", category: "ASSET" },
      { code: "1310", name: "Retail Merchandise Inventory (IAS 2)", category: "ASSET" },
      sales,
    ];
    expect(sale(chart)).toBe("1210");
    expect(suggestLineAccountCode("select-for-purchase-orders", chart)).toBe("1310");
  });

  it("an older company keeps 1120 receivables, and its 1210 stays stock, not receivables", () => {
    const chart: PostingChartAccount[] = [
      { code: "1120", name: "Distributor Trade Receivables", category: "ASSET" },
      { code: "1210", name: "Wholesale Warehouse Inventory", category: "ASSET" },
      sales,
    ];
    expect(sale(chart)).toBe("1120");
    expect(suggestLineAccountCode("select-for-purchase-orders", chart)).toBe("1210");
  });
});
