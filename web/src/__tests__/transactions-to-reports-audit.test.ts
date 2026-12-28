/**
 * Transaction → ledger → report audit.
 *
 * Posts one (or more) of every Transactions Hub type for one company through the real API
 * route, with each record's amounts computed exactly as the editor saves them. Then checks:
 *   1. each voucher hits the right accounts with the right amounts (hand-calculated),
 *   2. every report that rebuilds figures from saved records agrees with the ledger.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/transactions/route";
import { PUT as PUT_RECORDS } from "@/app/api/records/[collection]/route";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { fetchChartOfAccounts, fetchFiscalPeriods, fetchFrcnPackage } from "@/lib/bff-client";
import { seedTailoredAccountsForWorkspace } from "@/components/admin/admin-store";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { FrcnFinancialStatementPackage, JournalVoucher } from "@/types/ledger";
import {
  cashMovement,
  computeRecordTotals,
  VAT_TYPES,
  WHT_TYPES,
  type PostingLineInput,
  type PostingTransactionInput,
} from "@/lib/posting-rules";
import { TRANSACTION_EDITOR_BLUEPRINTS } from "@/components/transactions/transaction-editor-schemas";

let cookie = "";
let workspaceId = "";

const RICE = "inv-rice";
const CUSTOMER = "Chika Stores";
const VENDOR = "Gen Fixers";
const EMPLOYEE = "Ada Obi";

function req(method: string, url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function adminRecords(): AdminRecord[] {
  const seeded = seedTailoredAccountsForWorkspace(workspaceId, "RETAIL_ECOMMERCE").map((r) => {
    if (r.code === "1110") return { ...r, primaryMetricValue: "₦1,000,000.00 DR", balanceSide: "DR" as const };
    if (r.code === "3010") return { ...r, primaryMetricValue: "₦1,000,000.00 CR", balanceSide: "CR" as const };
    return r;
  });
  const base = { primaryMetricLabel: "", primaryMetricValue: "", contactOrNote: "", isActive: true, category: "Standard" };
  return [
    ...seeded,
    {
      ...base,
      id: "acc-6175",
      module: "accounts",
      name: "Generator Repairs",
      code: "6175",
      category: "Expenses",
      primaryMetricValue: "₦0.00 DR",
      balanceSide: "DR",
      accountLevel: "INDIVIDUAL",
      parentGroupCode: "6000",
      ifrsElement: "Expenses",
      ifrsStandard: "IAS 1",
    },
    { ...base, id: "cust-chika", module: "customers", name: CUSTOMER, code: "CUS-001" },
    { ...base, id: "vend-gen", module: "vendors", name: VENDOR, code: "VEN-001" },
    {
      ...base,
      id: RICE,
      module: "inventory",
      name: "50kg Rice Bag",
      code: "SKU-RICE",
      primaryMetricValue: "₦30,000",
      details: {
        itemClass: "Stock Item",
        priceLevel1: "₦30,000",
        lastUnitCost: "₦20,000",
        qtyOnHand: "10",
        glInventoryAcct: "1310 — Retail Merchandise Inventory",
        glCogsAcct: "5010 — Cost of Goods Sold",
      },
    },
    ...([["1320", "Raw Materials Stock"], ["1340", "Finished Goods Stock"]] as const).map(([code, name]) => ({
      ...base,
      id: `acc-${code}`,
      module: "accounts",
      name,
      code,
      category: "Current Assets",
      primaryMetricLabel: "Current Balance",
      primaryMetricValue: "₦0.00 DR",
      balanceSide: "DR",
      contactOrNote: "",
      isActive: true,
      accountLevel: "INDIVIDUAL",
      ifrsElement: "Assets — Current",
      ifrsStandard: "IAS 2",
    })),
    // A build's part and the item made from it, each in its own stock account.
    ...([["inv-ribbon", "Ribbon", "10", "₦200", "1320"], ["inv-bow", "Gift Bow", "0", "₦0", "1340"]] as const).map(
      ([id, name, qtyOnHand, lastUnitCost, account]) => ({
        ...base,
        id,
        module: "inventory",
        name,
        code: id,
        details: { itemClass: "Stock Item", qtyOnHand, lastUnitCost, glInventoryAcct: account },
      }),
    ),
    {
      ...base,
      id: "emp-ada",
      module: "employees",
      name: EMPLOYEE,
      code: "EMP-001",
      details: { monthlyGross: "450000", lirsTaxState: "LIRS (Lagos State)" },
    },
  ] as AdminRecord[];
}

/** A saved Transactions Hub record, with amounts exactly as the editor computes them. */
type SavedRecord = PostingTransactionInput & {
  amountNgn: number;
  vatAmountNgn: number;
  whtAmountNgn: number;
  whtRatePct: number;
  counterparty: string;
  status: string;
  lineItems: PostingLineInput[];
  details: Record<string, string>;
};

const saved: SavedRecord[] = [];
const voucherIdByRef = new Map<string, string>();

async function post(
  tx: Partial<SavedRecord> & { typeId: string; reference: string },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const blueprint = TRANSACTION_EDITOR_BLUEPRINTS[tx.typeId as keyof typeof TRANSACTION_EDITOR_BLUEPRINTS];
  const draft: PostingTransactionInput = {
    id: `tx-${tx.reference}`,
    counterparty: "Walk-in",
    date: "2026-03-15",
    status: "Posted",
    lineItems: [],
    details: {},
    whtRatePct: 0,
    ...tx,
  };
  // What the editor does on save (TransactionRecordEditorWorkspace.handleSave).
  const vatEnabled = Boolean(blueprint?.supportsVat && tx.vatEnabled);
  const whtRatePct = blueprint?.supportsWht ? (tx.whtRatePct ?? 0) : 0;
  const totals = computeRecordTotals({ ...draft, vatEnabled, whtRatePct });
  const record: SavedRecord = {
    ...(draft as SavedRecord),
    whtRatePct: tx.whtRatePct ?? 0,
    amountNgn: totals.grandTotal,
    vatAmountNgn: totals.vatAmount,
    whtAmountNgn: totals.whtAmount,
  };
  const res = await POST(req("POST", "http://localhost/api/transactions", { ...record, vatEnabled }));
  const body = (await res.json()) as Record<string, unknown>;
  saved.push(record);
  if (res.status === 201) voucherIdByRef.set(tx.reference, String(body.voucherId));
  return { status: res.status, body };
}

const line = (unitPriceNgn: number, extra: Partial<PostingLineInput> & Record<string, unknown> = {}) => ({
  description: "Line",
  quantity: 1,
  unitPriceNgn,
  vatApplicable: true,
  ...extra,
});

async function pkg(): Promise<FrcnFinancialStatementPackage> {
  const periods = await fetchFiscalPeriods(workspaceId);
  const open = periods.find((p) => p.status === "OPEN")!;
  const res = await fetchFrcnPackage(open.id, workspaceId);
  expect(res.status).toBe(200);
  return res.body as FrcnFinancialStatementPackage;
}

function ledgerNet(p: FrcnFinancialStatementPackage, code: string): number {
  const row = p.trialBalance.find((r) => r.accountCode === code);
  return row ? Math.round((Number(row.debitBalanceNgn) - Number(row.creditBalanceNgn)) * 100) / 100 : 0;
}

/** Net effect of one voucher per account, debit positive. */
function voucherNets(v: JournalVoucher): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of v.lines) {
    const n = Number(l.debit.functionalAmountNgn) - Number(l.credit.functionalAmountNgn);
    out[l.accountCode] = Math.round(((out[l.accountCode] ?? 0) + n) * 100) / 100;
  }
  for (const k of Object.keys(out)) if (out[k] === 0) delete out[k];
  return out;
}

let code: Record<string, string> = {};

beforeAll(async () => {
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Chika Audit",
      email: `audit-${Date.now()}@retail.ng`,
      password: "Retail#2026",
      workspaceName: "Audit Retail Ltd",
      businessType: "RETAIL_ECOMMERCE",
    }),
  );
  expect(res.status).toBe(201);
  cookie = res.setCookie!.split(";")[0]!;
  workspaceId = (res.body as { workspace: { id: string } }).workspace.id;
  const put = await PUT_RECORDS(req("PUT", "http://localhost/api/records/admin-records", adminRecords()), {
    params: Promise.resolve({ collection: "admin-records" }),
  });
  expect(put.status).toBe(200);
});

describe("editor and ledger use the same tax rules", () => {
  it("VAT and WHT are offered on exactly the types the ledger posts them for", () => {
    for (const [typeId, bp] of Object.entries(TRANSACTION_EDITOR_BLUEPRINTS)) {
      expect(bp.supportsVat, `${typeId} VAT`).toBe(VAT_TYPES.has(typeId));
      expect(bp.supportsWht, `${typeId} WHT`).toBe(WHT_TYPES.has(typeId));
    }
  });
});

describe("opening balances", () => {
  it("posts typed account balances and the opening stock value", async () => {
    const p = await pkg();
    expect(ledgerNet(p, "1110")).toBe(1_000_000);
    expect(ledgerNet(p, "3010")).toBe(-1_000_000);
    expect(ledgerNet(p, "1310")).toBe(200_000); // 10 bags x 20,000
    expect(ledgerNet(p, "1320")).toBe(2_000); // 10 ribbons x 200
    expect(ledgerNet(p, "3900")).toBe(-202_000);
    expect(p.isBalanced).toBe(true);
  });
});

describe("every transaction type posts to the right accounts", () => {
  it("posts all money-in, money-out, banking, payroll and stock types", async () => {
    const ok = async (tx: Parameters<typeof post>[0]) => {
      const r = await post(tx);
      expect(r.status, `${tx.reference} ${tx.typeId}: ${JSON.stringify(r.body)}`).toBe(201);
    };
    const CUST = { counterparty: CUSTOMER };
    const VEND = { counterparty: VENDOR };

    // Money in
    await ok({ ...CUST, typeId: "sales-invoicing", reference: "INV-1", vatEnabled: true, whtRatePct: 5,
      lineItems: [line(30_000, { quantity: 2, itemId: RICE, accountCode: "4010 Retail Store & Online Revenue" })] });
    await ok({ ...CUST, typeId: "receive-money", reference: "RCT-1", lineItems: [line(61_500, { entryKind: "invoice-link" })] });
    await ok({ ...CUST, typeId: "sales-invoicing", reference: "INV-2", vatEnabled: true,
      lineItems: [line(100_000, { accountCode: "4010 Retail Store & Online Revenue" })] });
    await ok({ ...CUST, typeId: "receive-money", reference: "RCT-2", whtRatePct: 5,
      lineItems: [line(107_500, { selected: true })] });
    await ok({ ...CUST, typeId: "credit-memos", reference: "CM-1", vatEnabled: true, lineItems: [line(30_000, { itemId: RICE })] });
    await ok({ ...CUST, typeId: "finance-charge", reference: "FC-1", whtRatePct: 5, lineItems: [line(1_000)] });
    await ok({ ...CUST, typeId: "invoice-time-expenses", reference: "TI-1", whtRatePct: 5, lineItems: [line(5_000, { vatApplicable: false })] });
    // Direct item on a receipt (no invoice): a cash sale of 1 bag with VAT
    await ok({ counterparty: "Lekki Walk-In Buyer", typeId: "receive-money", reference: "RCT-3", vatEnabled: true,
      lineItems: [line(30_000, { entryKind: "manual-item", itemId: RICE, accountCode: "4010 Retail Store & Online Revenue" })] });

    // Money out
    await ok({ ...VEND, typeId: "bills", reference: "BILL-1", vatEnabled: true, whtRatePct: 5,
      lineItems: [line(50_000, { accountCode: "6175 Generator Repairs" })] });
    await ok({ ...VEND, typeId: "purchases-receive-inventory", reference: "PO-1",
      lineItems: [line(20_000, { quantity: 5, itemId: RICE, vatApplicable: false })] });
    await ok({ ...VEND, typeId: "payments", reference: "PAY-1", lineItems: [line(51_250, { entryKind: "invoice-link" })] });
    await ok({ ...VEND, typeId: "payments", reference: "PAY-2", whtRatePct: 2, lineItems: [line(100_000, { selected: true })] });
    await ok({ ...VEND, typeId: "vendor-credit-memos", reference: "VCM-1", lineItems: [line(20_000, { itemId: RICE, vatApplicable: false })] });
    await ok({ counterparty: "Lekki Landlord", typeId: "write-checks", reference: "CHK-1", whtRatePct: 10,
      lineItems: [line(10_000, { accountCode: "6120 Occupancy & Rent Expense", vatApplicable: false })] });
    await ok({ ...VEND, typeId: "bills", reference: "BILL-2", lineItems: [line(3_000, { accountCode: "6175 Generator Repairs", vatApplicable: false })] });
    await ok({ ...VEND, typeId: "select-for-payment", reference: "SFP-1", lineItems: [line(3_000, { selected: true })] });
    // Direct item on a payment (no bill): a cash purchase with VAT
    await ok({ counterparty: "Yaba Logistics Riders", typeId: "payments", reference: "PAY-3", vatEnabled: true,
      lineItems: [line(5_000, { quantity: 3, entryKind: "manual-item", accountCode: "6140 Telecoms, Internet & Subscriptions" })] });

    // Banking
    await ok({ ...VEND, typeId: "void-checks", reference: "VOID-1", lineItems: [line(3_000)] });
    await ok({ counterparty: "Owner", typeId: "account-register", reference: "DEP-1", details: { entryDirection: "Deposit / Increase (+)" },
      lineItems: [line(7_000, { accountCode: "3010 Issued Share Capital / Owner Equity" })] });
    await ok({ counterparty: "NITDA", typeId: "account-register", reference: "WD-1", details: { entryDirection: "Withdrawal / Decrease (-)" },
      lineItems: [line(4_000, { accountCode: "6140 Telecoms, Internet & Subscriptions" })] });

    // Time & payroll
    await ok({ counterparty: "Chidi Okafor", typeId: "time-expense", reference: "TE-1",
      details: { billableToClient: "Yes — Billable to Client", jobRef: "Abuja Site" },
      lineItems: [line(2_000, { accountCode: "6140 Telecoms, Internet & Subscriptions" })] });
    await ok({ counterparty: "Chidi Okafor", typeId: "time-expense", reference: "TE-2",
      details: { billableToClient: "No — Internal Overhead" },
      lineItems: [line(1_500, { accountCode: "6140 Telecoms, Internet & Subscriptions" })] });
    await ok({ counterparty: EMPLOYEE, typeId: "payroll-entry", reference: "SLIP-1",
      details: { basicSalary: "300000", housingAllowance: "100000", transportAllowance: "50000", payeTax: "40000" } });
    await ok({ counterparty: "March staff", typeId: "select-for-payroll", reference: "BATCH-1", lineItems: [line(100_000, { selected: true })] });

    // Ledger & stock
    await ok({ counterparty: "Year-end", typeId: "general-journal", reference: "GJ-1", lineItems: [
      { description: "Depreciation", accountCode: "6190 Depreciation on Property & Equipment", debitNgn: 8_000, creditNgn: 0 },
      { description: "Depreciation", accountCode: "1590 Accumulated Depreciation", debitNgn: 0, creditNgn: 8_000 },
    ] });
    await ok({ counterparty: "Store count", typeId: "inventory-adjustments", reference: "ADJ-1",
      details: { itemId: RICE, systemQty: "13", actualQty: "12", unitCost: "20000" } });
    await ok({ counterparty: "Workshop", typeId: "assemblies", reference: "ASM-1", details: { itemId: "inv-bow", yieldQuantity: "2", buildValueNgn: "2000" },
      lineItems: [{ itemId: "inv-ribbon", description: "Ribbon", build: { kind: "part", qty: 10, wasteQty: 0, lostQty: 0, amountNgn: 0, availableQty: 10, valueNgn: 2_000 } }] });

    // Not accounting events: no voucher
    for (const [typeId, reference] of [["quotes-sales-orders", "QT-1"], ["purchase-orders", "PO-ORDER-1"]] as const) {
      const r = await post({ ...CUST, typeId, reference, vatEnabled: true, lineItems: [line(99_999)] });
      expect(r.body.posted, reference).toBe(false);
    }
    const draft = await post({ ...CUST, typeId: "sales-invoicing", reference: "INV-DRAFT", status: "Draft", lineItems: [line(99_999)] });
    expect(draft.body.posted).toBe(false);

    const chart = await fetchChartOfAccounts(workspaceId);
    const byName = (re: RegExp) => {
      const a = chart.find((c) => re.test(c.name));
      expect(a, String(re)).toBeTruthy();
      return a!.code;
    };
    code = {
      whtRec: byName(/withholding tax credit|wht.*(credit|receivable)/i),
      whtPay: byName(/withholding tax payable|wht payable/i),
      inputVat: byName(/input vat/i),
      returns: byName(/return|allowance/i),
      finIncome: byName(/finance (charge|income)|interest income/i),
      staffPay: byName(/staff expense/i),
      salaries: byName(/payroll|salar/i),
      paye: byName(/paye/i),
      pension: byName(/pencom pension|pension contributions/i),
      nhf: byName(/nhf|housing fund/i),
      variance: byName(/shrinkage|count variance/i),
      fg: byName(/finished goods/i),
      rm: byName(/raw material/i),
    };
  });

  it("each voucher carries the hand-calculated double entry", async () => {
    const p = await pkg();
    const nets = (ref: string) => {
      const v = p.journalVouchers!.find((x) => x.id === voucherIdByRef.get(ref));
      expect(v, ref).toBeTruthy();
      return voucherNets(v!);
    };
    const c = code;
    const expected: Record<string, Record<string, number>> = {
      // 2 bags @30,000 + 7.5% VAT, customer withholds 5% WHT; stock issued at cost 20,000
      "INV-1": { "4010": -60_000, "2210": -4_500, "1210": 61_500, [c.whtRec!]: 3_000, "5010": 40_000, "1310": -40_000 },
      "RCT-1": { "1110": 61_500, "1210": -61_500 },
      "INV-2": { "4010": -100_000, "2210": -7_500, "1210": 107_500 },
      // Customer withholds 5% when paying: less cash, WHT credit, invoice fully settled
      "RCT-2": { "1110": 102_125, [c.whtRec!]: 5_375, "1210": -107_500 },
      // Return of 1 bag: revenue reversed with VAT, stock back at cost
      "CM-1": { [c.returns!]: 30_000, "2210": 2_250, "1210": -32_250, "1310": 20_000, "5010": -20_000 },
      // Finance charges carry no WHT (the editor offers none)
      "FC-1": { [c.finIncome!]: -1_000, "1210": 1_000 },
      "TI-1": { "4010": -5_000, "1210": 4_750, [c.whtRec!]: 250 },
      // Cash sale: revenue + output VAT straight to the bank; receivables untouched
      "RCT-3": { "4010": -30_000, "2210": -2_250, "1110": 32_250, "5010": 20_000, "1310": -20_000 },
      "BILL-1": { "6175": 50_000, [c.inputVat!]: 3_750, "2110": -51_250, [c.whtPay!]: -2_500 },
      "PO-1": { "1310": 100_000, "2110": -100_000 },
      "PAY-1": { "2110": 51_250, "1110": -51_250 },
      // 2% WHT withheld at payment: supplier paid less, WHT owed to NRS
      "PAY-2": { "2110": 100_000, "1110": -98_000, [c.whtPay!]: -2_000 },
      "VCM-1": { "1310": -20_000, "2110": 20_000 },
      "CHK-1": { "6120": 10_000, "1110": -9_000, [c.whtPay!]: -1_000 },
      "BILL-2": { "6175": 3_000, "2110": -3_000 },
      "SFP-1": { "2110": 3_000, "1110": -3_000 },
      // Cash purchase: expense + input VAT straight from the bank; payables untouched
      "PAY-3": { "6140": 15_000, [c.inputVat!]: 1_125, "1110": -16_125 },
      "VOID-1": { "1110": 3_000, "2110": -3_000 },
      "DEP-1": { "1110": 7_000, "3010": -7_000 },
      "WD-1": { "6140": 4_000, "1110": -4_000 },
      "TE-1": { "6140": 2_000, [c.staffPay!]: -2_000 },
      "TE-2": { "6140": 1_500, [c.staffPay!]: -1_500 },
      // Gross 450,000; employee pension 8% = 36,000; employer 10% = 45,000; NHF 2.5% of basic = 7,500
      "SLIP-1": { [c.salaries!]: 495_000, [c.paye!]: -40_000, [c.pension!]: -81_000, [c.nhf!]: -7_500, "1110": -366_500 },
      "BATCH-1": { [c.salaries!]: 100_000, "1110": -100_000 },
      "GJ-1": { "6190": 8_000, "1590": -8_000 },
      "ADJ-1": { [c.variance!]: 20_000, "1310": -20_000 },
      "ASM-1": { [c.fg!]: 2_000, [c.rm!]: -2_000 },
    };
    for (const [ref, want] of Object.entries(expected)) {
      expect(nets(ref), ref).toEqual(want);
    }
    expect(p.isBalanced).toBe(true);
    expect(p.financialPosition.isBalanced).toBe(true);
  });
});

describe("every report agrees with the ledger", () => {
  let p: FrcnFinancialStatementPackage;
  let gen: (id: string) => ReturnType<
    (typeof import("@/components/reports/reports-data"))["REPORTS_CATALOG"][number]["generateRows"]
  >;
  const kpi = (id: string, label: string) => gen(id).summaryKpis.find((k) => k.label === label)?.value;
  const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  beforeAll(async () => {
    const { getReportDefinition } = await import("@/components/reports/reports-data");
    const { saveAdminRecords } = await import("@/components/admin/admin-store");
    const { saveTransactions } = await import("@/components/transactions/transactions-store");
    window.localStorage.setItem("nairabooks_active_workspace", workspaceId);
    saveAdminRecords(adminRecords(), workspaceId);
    saveTransactions(
      saved.map((t) => ({ paymentMethod: "", bankOrGlAccount: "", memo: "", dueDate: t.date, ...t })) as never,
      workspaceId,
    );
    p = await pkg();
    gen = (id) => getReportDefinition(id).generateRows(p, {});
  });

  it("trial balance, P&L, balance sheet and journal register", () => {
    expect(kpi("trial-balance", "Total Debits")).toBe(naira(Number(p.totalDebitsNgn)));
    expect(kpi("trial-balance", "Equilibrium Status")).toBe("Balanced (0.00 variance)");
    expect(kpi("income-statement", "Net Profit")).toBe(naira(Number(p.profitAndLoss.netProfitNgn)));
    expect(kpi("balance-sheet", "Total Assets")).toBe(naira(Number(p.financialPosition.totalAssetsNgn)));
    const gj = gen("general-journal");
    expect(gj.rows.length).toBe(p.journalVouchers!.reduce((s, v) => s + v.lines.length, 0));
  });

  it("aged receivables equals the receivables account, per customer", () => {
    const ar = ledgerNet(p, "1210"); // 61,500 -61,500 +107,500 -107,500 -32,250 +1,000 +4,750
    expect(ar).toBe(-26_500);
    const rows = gen("aged-receivables").rows;
    expect(rows.find((r) => r.values.customer === CUSTOMER)?.values.totalDue).toBe(ar);
    expect(rows.find((r) => r.isTotal)?.values.totalDue).toBe(ar);
  });

  it("aged payables equals the payables account, per supplier", () => {
    const ap = -ledgerNet(p, "2110");
    expect(ap).toBe(-17_000); // supplier credit + voided cheque leave Gen Fixers owing us
    const rows = gen("aged-payables").rows;
    expect(rows.find((r) => r.values.vendor === VENDOR)?.values.totalDue).toBe(ap);
    expect(rows.find((r) => r.isTotal)?.values.totalDue).toBe(ap);
  });

  it("invoice register shows posted invoices with the ledger's output VAT", () => {
    const reg = gen("invoice-register");
    expect(kpi("invoice-register", "Invoiced Total")).toBe(naira(64_500 + 107_500 + 1_000 + 5_000));
    expect(kpi("invoice-register", "Output VAT (7.5%)")).toBe(naira(4_500 + 7_500));
    const statuses = Object.fromEntries(reg.rows.map((r) => [r.values.ref, r.values.status]));
    expect(statuses).toMatchObject({ "INV-1": "Paid", "INV-2": "Paid", "FC-1": "Paid", "TI-1": "Paid", "INV-DRAFT": "Draft" });
    // Output VAT account: invoices 12,000 + cash sale 2,250 - 2,250 reversed by the credit memo
    expect(ledgerNet(p, "2210")).toBe(-12_000);
  });

  it("inventory valuation equals the inventory accounts", () => {
    const inv = gen("inventory-valuation");
    // 10 opening -2 invoiced +1 returned -1 cash sale +5 bought -1 back to supplier -1 count shortage = 11
    expect(inv.rows.find((r) => r.id === RICE)?.values).toMatchObject({ qtyOnHand: 11, assetValue: 220_000 });
    expect(inv.rows.find((r) => r.isTotal)?.values.assetValue).toBe(ledgerNet(p, "1310") + ledgerNet(p, "1320") + ledgerNet(p, "1340"));
  });

  it("payroll register equals the payroll accounts", () => {
    const row = gen("payroll-register").rows.find((r) => r.id === "emp-ada")?.values;
    expect(row).toMatchObject({ gross: 450_000, pencomEmployee: 36_000, payeTax: 40_000, netPay: 366_500, pencomEmployer: 45_000 });
    expect(-ledgerNet(p, code.paye!)).toBe(row!.payeTax);
    expect(-ledgerNet(p, code.pension!)).toBe(Number(row!.pencomEmployee) + Number(row!.pencomEmployer));
  });

  it("bank reconciliation shows the ledger's bank balance", () => {
    const bank = ledgerNet(p, "1110");
    // 1,000,000 +61,500 +102,125 +32,250 -51,250 -98,000 -9,000 -3,000 -16,125 +3,000 +7,000 -4,000
    //           -366,500 -100,000
    expect(bank).toBe(558_000);
    const rows = gen("bank-reconciliation-summary").rows;
    expect(rows.find((r) => r.id === "br-1110")?.values.amountNgn).toBe(bank);
    expect(rows.some((r) => r.id === "br-1210" || r.id === "br-1310")).toBe(false); // not cash
  });

  it("Transactions Hub money in / out matches the bank account's movement", () => {
    let moneyIn = 0;
    let moneyOut = 0;
    for (const t of saved) {
      const m = cashMovement(t);
      moneyIn += m.inNgn;
      moneyOut += m.outNgn;
    }
    expect(moneyIn - moneyOut).toBe(ledgerNet(p, "1110") - 1_000_000);
  });

  it("value-added statement KPIs read the ledger's figures", () => {
    const va = p.valueAddedStatement.find((r) => r.lineLabel === "Value Added")!;
    expect(kpi("value-added", "Value Added Generated")).toBe(naira(Number(va.amountNgn)));
    expect(Number(va.amountNgn)).not.toBe(0);
  });

  it("unbilled time lists billable staff tickets only", () => {
    const rows = gen("unbilled-time-tickets").rows;
    expect(rows.map((r) => r.values.ticketRef)).toEqual(["TE-1"]);
    expect(rows[0]!.values).toMatchObject({ consultant: "Chidi Okafor", client: "Abuja Site", billableNgn: 2_000 });
  });
});
