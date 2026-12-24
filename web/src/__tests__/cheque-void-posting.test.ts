/**
 * Voiding a cheque through the real API route and ledger: posting a void of a cheque takes the
 * cheque's own entry (expense, VAT, WHT, bank charges, the bank it was drawn on) back out on the
 * void date, the void itself posts nothing, the same cheque can't be voided twice, a void can't
 * be dated before its cheque, and an older void saved without its cheque still posts as before.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/transactions/route";
import { PUT as PUT_RECORDS } from "@/app/api/records/[collection]/route";
import { registerWorkspaceAccountViaBff } from "@/lib/auth-bff";
import { fetchFiscalPeriods, fetchFrcnPackage } from "@/lib/bff-client";
import { seedTailoredAccountsForWorkspace } from "@/components/admin/admin-store";
import { cashMovement, isPostingTransaction, type PostingTransactionInput } from "@/lib/posting-rules";
import type { FrcnFinancialStatementPackage } from "@/types/ledger";

let cookie = "";
let workspaceId = "";

function req(method: string, url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function put(collection: string, data: unknown): Promise<number> {
  const res = await PUT_RECORDS(req("PUT", `http://localhost/api/records/${collection}`, data), {
    params: Promise.resolve({ collection }),
  });
  return res.status;
}

async function post(tx: PostingTransactionInput): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await POST(req("POST", "http://localhost/api/transactions", tx));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function tb(): Promise<(code: string) => number> {
  const periods = await fetchFiscalPeriods(workspaceId);
  const open = periods.find((p) => p.status === "OPEN")!;
  const res = await fetchFrcnPackage(open.id, workspaceId);
  const pkg = res.body as FrcnFinancialStatementPackage;
  expect(pkg.isBalanced).toBe(true);
  return (code) => {
    const row = pkg.trialBalance.find((r) => r.accountCode === code);
    return row ? Math.round((Number(row.debitBalanceNgn) - Number(row.creditBalanceNgn)) * 100) / 100 : 0;
  };
}

const CHEQUE: PostingTransactionInput = {
  id: "chk-1",
  typeId: "write-checks",
  reference: "CHK-2026-001",
  counterparty: "Eko Diesel & Haulage Ltd",
  date: "2026-03-15",
  status: "Posted",
  paymentMethod: "Cheque",
  vatEnabled: true,
  whtRatePct: 5,
  lineItems: [
    { description: "Generator diesel", accountCode: "6120 Occupancy & Rent Expense", quantity: 1, unitPriceNgn: 100_000, vatApplicable: true, whtRatePct: 5 },
  ],
  details: { payFromAccountCode: "1110", chequeNumber: "004101", bankChargesNgn: "50" },
};

const voidOf = (over: Partial<PostingTransactionInput> = {}): PostingTransactionInput => ({
  id: "void-1",
  typeId: "void-checks",
  reference: "VOID-2026-001",
  counterparty: "Eko Diesel & Haulage Ltd",
  date: "2026-04-10",
  status: "Posted",
  lineItems: [{ description: "Void of cheque 004101", quantity: 1, unitPriceNgn: 102_550, vatApplicable: false }],
  details: { originalTxId: "chk-1", voidReason: "Wrong payee name" },
  ...over,
});

beforeAll(async () => {
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Ngozi Haulage",
      email: `void-${Date.now()}@haulage.ng`,
      password: "Haulage#2026",
      workspaceName: "Ngozi Haulage Ltd",
      rcNumber: "RC 880088",
      businessType: "RETAIL_ECOMMERCE",
    }),
  );
  expect(res.status).toBe(201);
  cookie = res.setCookie!.split(";")[0]!;
  workspaceId = (res.body as { workspace: { id: string } }).workspace.id;
  expect(await put("admin-records", seedTailoredAccountsForWorkspace(workspaceId, "RETAIL_ECOMMERCE"))).toBe(200);
});

describe("voiding a cheque", () => {
  it("takes the cheque's whole entry back out on the void date, and the void posts nothing itself", async () => {
    const written = await post(CHEQUE);
    expect(written.status, JSON.stringify(written.body)).toBe(201);
    let net = await tb();
    // 100,000 + 7,500 VAT - 5,000 WHT + ₦50 charges left the bank.
    expect(net("1110")).toBe(-102_550);
    expect(net("6120")).toBe(100_000);
    expect(net("2215")).toBe(7_500);

    const voided = await post(voidOf());
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(voided.body).toMatchObject({ ok: true, posted: false, reference: "VOID-2026-001" });
    expect(String(voided.body.reversalVoucherNumber)).toMatch(/^GL-/);
    expect(voided.body.reversedVoucherId).toBeTruthy();

    net = await tb();
    for (const code of ["1110", "6120", "2215", "2110", "2220"]) expect(net(code), code).toBe(0);
  });

  it("doesn't reverse the cheque a second time", async () => {
    // The cheque is saved Voided by the first void (as the page does after posting it).
    expect(
      await put("transactions", [
        { ...CHEQUE, status: "Voided", details: { ...CHEQUE.details, voidedByTxId: "void-1", voidedByRef: "VOID-2026-001" } },
        { ...voidOf(), status: "Posted" },
      ]),
    ).toBe(200);
    const again = await post(voidOf({ id: "void-2", reference: "VOID-2026-002" }));
    expect(again.status).toBe(409);
    expect(String(again.body.message)).toMatch(/already voided by VOID-2026-001/);
    // Saving the first void again (a retry) is fine and changes nothing.
    const retry = await post(voidOf());
    expect(retry.status).toBe(200);
    expect(retry.body.reversedVoucherId).toBeUndefined();
    const net = await tb();
    expect(net("1110")).toBe(0);
  });

  it("won't date a void before its cheque, and a draft void touches nothing", async () => {
    const second: PostingTransactionInput = { ...CHEQUE, id: "chk-2", reference: "CHK-2026-002", details: { ...CHEQUE.details, chequeNumber: "004102" } };
    expect((await post(second)).status).toBe(201);
    const early = await post(voidOf({ id: "void-3", reference: "VOID-2026-003", date: "2026-03-01", details: { originalTxId: "chk-2", voidReason: "Spoiled" } }));
    expect(early.status).toBe(422);
    expect(String(early.body.message)).toMatch(/can't be before the cheque's date \(2026-03-15\)/);

    const draft = await post(voidOf({ id: "void-4", reference: "VOID-2026-004", status: "Draft", details: { originalTxId: "chk-2" } }));
    expect(draft.status).toBe(200);
    expect(draft.body.reversedVoucherId).toBeUndefined();
    expect((await tb())("1110")).toBe(-102_550);

    // Voided on the cheque's own day: out of the books, same day.
    const sameDay = await post(voidOf({ id: "void-4", reference: "VOID-2026-004", date: "2026-03-15", details: { originalTxId: "chk-2", voidReason: "Spoiled leaf" } }));
    expect(sameDay.status).toBe(200);
    expect((await tb())("1110")).toBe(0);
  });

  it("still posts an older void saved without its cheque: bank back up, payable reinstated", async () => {
    const legacy = await post(voidOf({ id: "void-old", reference: "VOID-OLD-1", details: {}, lineItems: [{ description: "Old", quantity: 1, unitPriceNgn: 3_000, vatApplicable: false }] }));
    expect(legacy.status, JSON.stringify(legacy.body)).toBe(201);
    const net = await tb();
    expect(net("1110")).toBe(3_000);
    expect(net("2110")).toBe(-3_000);
  });
});

describe("a linked void in the browser's reports", () => {
  it("is not a posting record and moves no cash; an older void still does", () => {
    expect(isPostingTransaction(voidOf())).toBe(false);
    expect(cashMovement({ ...voidOf(), amountNgn: 102_550 })).toEqual({ inNgn: 0, outNgn: 0 });
    const legacy = voidOf({ details: {} });
    expect(isPostingTransaction(legacy)).toBe(true);
    expect(cashMovement({ ...legacy, amountNgn: 3_000 })).toEqual({ inNgn: 3_000, outNgn: 0 });
  });
});
