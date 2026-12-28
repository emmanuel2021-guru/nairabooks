/**
 * Account register rules (bank-register-rules.ts) and the journal an entry posts
 * (posting-rules.ts, "account-register"): direction, accounts a line may use, defaults by
 * direction, charges and the transfer levy, balances, save checks, transfers, and older entries.
 */
import { describe, expect, it } from "vitest";
import {
  clearedOn,
  defaultRegisterLineAccount,
  directionOf,
  registerAccountOptions,
  registerBalanceAfter,
  registerLineAccountGroups,
  registerMoney,
  registerOverdraws,
  registerSaveIssue,
  registerSavedDetails,
  retargetLineAccounts,
  transferLevyApplies,
  withClearedOn,
  type RegisterSaveInput,
} from "@/components/transactions/bank-register-rules";
import { buildPostingPlan, cashMovement, type PostingChartAccount, type PostingTransactionInput } from "@/lib/posting-rules";

const CHART: PostingChartAccount[] = [
  { code: "1110", name: "Zenith Bank Operating Account", category: "ASSET" },
  { code: "1115", name: "GTBank Collections Account", category: "ASSET" },
  { code: "1105", name: "Petty Cash Drawer", category: "ASSET" },
  { code: "1108", name: "Undeposited Funds", category: "ASSET" },
  { code: "1210", name: "Trade Accounts Receivable", category: "ASSET", controlOnly: true },
  { code: "1310", name: "Merchandise Inventory", category: "ASSET" },
  { code: "1530", name: "Motor Vehicles", category: "ASSET" },
  { code: "2110", name: "Trade Accounts Payable", category: "LIABILITY" },
  { code: "2210", name: "7.5% Output VAT Payable", category: "LIABILITY" },
  { code: "2510", name: "Bank Term Loan", category: "LIABILITY" },
  { code: "3010", name: "Issued Ordinary Share Capital", category: "EQUITY" },
  { code: "4010", name: "Retail Sales Revenue", category: "REVENUE" },
  { code: "4900", name: "Other Income", category: "REVENUE" },
  { code: "6160", name: "Bank Charges & Payment Fees", category: "EXPENSE" },
  { code: "6900", name: "General Operating Expenses", category: "EXPENSE" },
];

const line = (amount: number, accountCode: string, description = "Item") => ({
  id: `l-${accountCode}-${amount}`,
  description,
  accountCode,
  quantity: 1,
  unitPriceNgn: amount,
  vatApplicable: false,
});

const entry = (over: Partial<PostingTransactionInput> & { details: Record<string, string> }): PostingTransactionInput => ({
  typeId: "account-register",
  reference: "REG-2026-010",
  counterparty: "Zenith Bank Operating Account",
  date: "2026-12-20",
  status: "Posted",
  vatEnabled: false,
  ...over,
});

function journal(tx: PostingTransactionInput) {
  const plan = buildPostingPlan(tx, { chart: CHART });
  if (plan.kind !== "post") throw new Error(plan.kind === "error" ? plan.message : "skipped");
  return plan.lines.map((l) => `${l.accountCode} ${l.debitKobo ? "DR" : "CR"} ${(l.debitKobo || l.creditKobo) / 100}`);
}

describe("direction", () => {
  it("reads new and older wording", () => {
    expect(directionOf("Money in")).toBe("in");
    expect(directionOf("Money out")).toBe("out");
    expect(directionOf("Transfer")).toBe("transfer");
    expect(directionOf("Deposit / Increase (+)")).toBe("in");
    expect(directionOf("Withdrawal / Decrease (-)")).toBe("out");
    expect(directionOf(undefined)).toBe("in");
  });
});

describe("accounts", () => {
  it("offers the company's bank, cash and clearing accounts, not Undeposited Funds", () => {
    expect(registerAccountOptions(CHART).map((o) => o.code)).toEqual(["1110", "1115", "1105"]);
  });

  it("offers the standard bank when the chart has none", () => {
    const [only] = registerAccountOptions([]);
    expect(only).toMatchObject({ code: "1110", virtual: true });
  });

  it("never offers money, receivable, payable, stock or tax accounts on a line", () => {
    const codes = registerLineAccountGroups(CHART, "out").flatMap((g) => g.options.map((o) => o.split(" ")[0]));
    for (const banned of ["1110", "1115", "1105", "1108", "1210", "1310", "2110", "2210"]) expect(codes).not.toContain(banned);
    expect(codes).toEqual(expect.arrayContaining(["6900", "3010", "2510", "1530"]));
  });

  it("lists income first for money in and expenses first for money out", () => {
    expect(registerLineAccountGroups(CHART, "in")[0]!.label).toBe("Income");
    expect(registerLineAccountGroups(CHART, "out")[0]!.label).toBe("Expenses");
  });

  it("starts lines on other income or general expenses, never sales", () => {
    expect(defaultRegisterLineAccount(CHART, "in")).toBe("4900 Other Income");
    expect(defaultRegisterLineAccount(CHART, "out")).toBe("6900 General Operating Expenses");
    expect(defaultRegisterLineAccount(CHART.filter((a) => a.code !== "4900"), "in")).toBe("");
  });

  it("moves lines on the old default to the new one, keeping hand-picked accounts", () => {
    const lines = [line(1, "4900 Other Income"), line(2, "3010 Issued Ordinary Share Capital"), line(3, "")];
    expect(retargetLineAccounts(lines, "4900 Other Income", "6900 General Operating Expenses").map((l) => l.accountCode)).toEqual([
      "6900 General Operating Expenses",
      "3010 Issued Ordinary Share Capital",
      "6900 General Operating Expenses",
    ]);
  });
});

describe("money", () => {
  it("takes charges off money in and adds them to money out and transfers", () => {
    expect(registerMoney("in", 20_000, 50).accountChangeNgn).toBe(19_950);
    expect(registerMoney("out", 1_000.555, 10.5).accountChangeNgn).toBe(-1_011.06);
    expect(registerMoney("transfer", 5_000, 25).accountChangeNgn).toBe(-5_025);
  });

  it("applies the ₦50 levy only to money in of ₦10,000 or more", () => {
    expect(transferLevyApplies("in", 10_000)).toBe(true);
    expect(transferLevyApplies("in", 9_999.99)).toBe(false);
    expect(transferLevyApplies("out", 50_000)).toBe(false);
  });

  it("works out the balance after and warns when it goes below zero", () => {
    const out = registerMoney("out", 3_000, 0);
    expect(registerBalanceAfter(2_000, out)).toBe(-1_000);
    expect(registerOverdraws(2_000, out)).toBe(true);
    expect(registerOverdraws(5_000, out)).toBe(false);
    expect(registerOverdraws(-100, registerMoney("in", 50, 0))).toBe(false);
    expect(registerBalanceAfter(null, out)).toBeNull();
  });
});

describe("cleared", () => {
  it("reads the cleared date, and older entries saved as Cleared", () => {
    expect(clearedOn({ clearedOn: "2026-12-21" }, "Posted")).toBe("2026-12-21");
    expect(clearedOn({}, "Cleared")).toBe("yes");
    expect(clearedOn({}, "Posted")).toBe("");
    expect(withClearedOn({ clearedOn: "2026-12-21", a: "1" }, null)).toEqual({ a: "1" });
  });
});

describe("before it posts", () => {
  const base: RegisterSaveInput = {
    status: "Posted",
    direction: "out",
    accountCode: "1110",
    accountOptions: registerAccountOptions(CHART),
    transferToCode: "",
    lines: [line(5_000, "6900 General Operating Expenses", "Generator repair")],
    chart: CHART,
    chargesNgn: 0,
  };

  it("accepts a complete entry", () => {
    expect(registerSaveIssue(base)).toBeNull();
  });

  it("needs an amount, the account and a description", () => {
    expect(registerSaveIssue({ ...base, lines: [line(0, "6900 General Operating Expenses")] })).toMatch(/Enter the amount/);
    expect(registerSaveIssue({ ...base, accountCode: "" })).toMatch(/Pick the bank or cash account/);
    expect(registerSaveIssue({ ...base, lines: [line(5_000, "6900 General Operating Expenses", " ")] })).toMatch(
      /Line 1 needs a description of what the money was for/,
    );
  });

  it("asks for descriptions on a draft too, but nothing else", () => {
    expect(registerSaveIssue({ ...base, status: "Draft", accountCode: "" })).toBeNull();
    expect(registerSaveIssue({ ...base, status: "Draft", lines: [line(1, "", "")] })).toMatch(/needs a description/);
  });

  it("refuses a line with no account, on its own account, on a money or a control account", () => {
    expect(registerSaveIssue({ ...base, lines: [line(5_000, "", "x")] })).toMatch(/Line 1: pick what the money was for/);
    expect(registerSaveIssue({ ...base, lines: [line(5_000, "1110 Zenith", "x")] })).toMatch(/the account this entry is for/);
    expect(registerSaveIssue({ ...base, lines: [line(5_000, "1105 Petty Cash Drawer", "x")] })).toMatch(/Use Transfer/);
    expect(registerSaveIssue({ ...base, lines: [line(5_000, "2210 7.5% Output VAT Payable", "x")] })).toMatch(/own documents/);
  });

  it("refuses charges larger than the money received", () => {
    expect(registerSaveIssue({ ...base, direction: "in", lines: [line(30, "4900 Other Income", "Interest")], chargesNgn: 50 })).toMatch(
      /can't be more than the money received/,
    );
  });

  it("needs a different account to transfer to", () => {
    const t = { ...base, direction: "transfer" as const, lines: [line(10_000, "", "")] };
    expect(registerSaveIssue(t)).toMatch(/Pick the account the money was moved to/);
    expect(registerSaveIssue({ ...t, transferToCode: "1110" })).toMatch(/different account/);
    expect(registerSaveIssue({ ...t, transferToCode: "1105" })).toBeNull();
  });

  it("saves the account names beside their codes and drops a stale transfer target", () => {
    const options = registerAccountOptions(CHART);
    expect(
      registerSavedDetails({ entryDirection: "Money out", registerAccountCode: "1110", transferToAccountCode: "1105", bankChargesNgn: "" }, options),
    ).toEqual({ entryDirection: "Money out", registerAccountCode: "1110", registerAccountLabel: "1110 Zenith Bank Operating Account" });
    expect(registerSavedDetails({ entryDirection: "Transfer", registerAccountCode: "1110", transferToAccountCode: "1105" }, options)).toMatchObject({
      transferToAccountLabel: "1105 Petty Cash Drawer",
    });
  });
});

describe("journal", () => {
  it("posts money in to the picked account, net of charges", () => {
    const tx = entry({
      details: { entryDirection: "Money in", registerAccountCode: "1115", bankChargesNgn: "50" },
      lineItems: [line(20_000, "3010 Issued Ordinary Share Capital", "Owner capital")],
    });
    expect(journal(tx)).toEqual(["3010 CR 20000", "1115 DR 19950", "6160 DR 50"]);
    expect(cashMovement({ ...tx, amountNgn: 20_000 })).toEqual({ inNgn: 19_950, outNgn: 0 });
  });

  it("posts money out to the line's expense, with charges out of the same account", () => {
    const tx = entry({
      details: { entryDirection: "Money out", registerAccountCode: "1110", bankChargesNgn: "10.75" },
      lineItems: [line(1_000.555, "6900 General Operating Expenses", "Diesel")],
    });
    expect(journal(tx)).toEqual(["6900 DR 1000.56", "1110 CR 1011.31", "6160 DR 10.75"]);
    expect(cashMovement({ ...tx, amountNgn: 1_000.56 })).toEqual({ inNgn: 0, outNgn: 1_011.31 });
  });

  it("posts a transfer between two of the company's accounts", () => {
    const tx = entry({
      details: { entryDirection: "Transfer", registerAccountCode: "1110", transferToAccountCode: "1105", bankChargesNgn: "25" },
      lineItems: [line(50_000, "", "Petty cash top-up")],
    });
    expect(journal(tx)).toEqual(["1105 DR 50000", "1110 CR 50025", "6160 DR 25"]);
    expect(cashMovement({ ...tx, amountNgn: 50_000 })).toEqual({ inNgn: 0, outNgn: 25 });
  });

  it("refuses a line on the entry's own account instead of posting nothing", () => {
    const plan = buildPostingPlan(
      entry({ details: { entryDirection: "Money out", registerAccountCode: "1110" }, lineItems: [line(500, "1110 Zenith", "x")] }),
      { chart: CHART },
    );
    expect(plan).toMatchObject({ kind: "error", message: expect.stringMatching(/the account this entry is for/) });
  });

  it("refuses a transfer to the same account", () => {
    const plan = buildPostingPlan(
      entry({ details: { entryDirection: "Transfer", registerAccountCode: "1110", transferToAccountCode: "1110" }, lineItems: [line(500, "")] }),
      { chart: CHART },
    );
    expect(plan).toMatchObject({ kind: "error" });
  });

  it("still posts an older entry (old wording, no account picked) to the usual bank", () => {
    const tx = entry({
      details: { entryDirection: "Withdrawal / Decrease (-)" },
      lineItems: [line(750, "6900 General Operating Expenses", "Stationery")],
    });
    expect(journal(tx)).toEqual(["6900 DR 750", "1110 CR 750"]);
  });

  it("posts nothing for a draft", () => {
    const plan = buildPostingPlan(
      entry({ status: "Draft", details: { entryDirection: "Money in", registerAccountCode: "1110" }, lineItems: [line(10, "4900 Other Income")] }),
      { chart: CHART },
    );
    expect(plan.kind).toBe("skip");
  });
});
