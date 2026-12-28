/** Issuing a purchase order on the server: within the member's approval limit, or waiting for approval. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizedActorContext } from "@/lib/auth-bff";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

const controls = vi.hoisted(() => ({ limit: null as number | null, audit: [] as unknown[] }));
vi.mock("@/lib/auth-bff", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth-bff")>()),
  memberControls: () => ({ approvalLimitNgn: controls.limit, closePermission: "ALLOWED" }),
  recordAuditTrailForMutation: (entry: unknown) => controls.audit.push(entry),
}));

import { approvePurchaseOrderViaBff } from "@/lib/purchase-order-approval-bff";

const ctx = (userId: string): AuthorizedActorContext =>
  ({ userId, email: "a@b.ng", fullName: "Ngozi Eze", workspaceId: "ws-po-test", role: "OWNER" }) as unknown as AuthorizedActorContext;

const order = (over: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: "po-1",
  typeId: "purchase-orders",
  reference: "PO-2026-007",
  counterparty: "Eko Diesel & Haulage Ltd",
  date: "2026-12-22",
  dueDate: "2026-12-29",
  status: "Draft",
  amountNgn: 0,
  vatAmountNgn: 0,
  whtRatePct: 0,
  whtAmountNgn: 0,
  paymentMethod: "",
  bankOrGlAccount: "",
  memo: "",
  // 400 × ₦1,250 = ₦500,000 + 7.5% VAT = ₦537,500
  lineItems: [{ id: "l1", description: "Diesel (litres)", accountCode: "1310", quantity: 400, unitPriceNgn: 1250, vatApplicable: true }],
  ...over,
});

const post = (rec: TransactionRecord, user = "u1") =>
  approvePurchaseOrderViaBff(ctx(user), JSON.stringify({ record: { ...rec, vatEnabled: true } }), new Date("2026-12-22T09:00:00Z"));

describe("approvePurchaseOrderViaBff", () => {
  beforeEach(() => {
    controls.limit = null;
    controls.audit = [];
  });

  it("issues an order for a member with no limit, and audits it", () => {
    const res = post(order());
    expect(res).toEqual({
      status: 200,
      body: { approvedBy: "Ngozi Eze", approvedById: "u1", approvedAt: "2026-12-22T09:00:00.000Z", selfApproved: true },
    });
    expect(controls.audit).toHaveLength(1);
    expect(controls.audit[0]).toMatchObject({ action: "APPROVE_PURCHASE_ORDER", entityId: "po-1", payload: { totalNgn: 537500 } });
  });

  it("sends an order above the member's limit for approval, without auditing an approval", () => {
    controls.limit = 500_000;
    const res = post(order());
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "APPROVAL_LIMIT_EXCEEDED" });
    expect((res.body as { message: string }).message).toContain("₦537,500.00");
    expect(controls.audit).toHaveLength(0);
  });

  it("lets a second member with a high enough limit approve a waiting order", () => {
    controls.limit = 1_000_000;
    const res = post(order({ status: "Pending", details: { raisedById: "u1" } }), "u2");
    expect(res).toMatchObject({ status: 200, body: { approvedById: "u2", selfApproved: false } });
  });

  it("refuses issued, cancelled, empty, supplier-less and non-PO records with plain messages", () => {
    expect(post(order({ status: "Open" })).status).toBe(422);
    expect(post(order({ status: "Voided" })).status).toBe(422);
    expect(post(order({ lineItems: [] })).body).toMatchObject({ message: "Add at least one line with a quantity and a price." });
    expect(post(order({ counterparty: " " })).body).toMatchObject({ message: "Pick the supplier this order is for." });
    expect(post(order({ typeId: "bills" })).status).toBe(422);
    expect(post(order({ dueDate: "2026-12-01" })).body).toMatchObject({ message: "The expected delivery date can't be before the order date." });
    expect(approvePurchaseOrderViaBff(ctx("u1"), "{").status).toBe(400);
  });
});
