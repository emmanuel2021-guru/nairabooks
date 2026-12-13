/**
 * Team users as real sign-ins: role, payment approval limit, close sign-off (two-person
 * control) and authenticator-app MFA, enforced by the server.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  ROLE_PERMISSIONS,
  assignWorkspaceMemberViaBff,
  changeFiscalYearStatusViaBff,
  listWorkspaceMembersViaBff,
  registerWorkspaceAccountViaBff,
  type AuthorizedActorContext,
} from "@/lib/auth-bff";
import { fetchFiscalPeriods } from "@/lib/bff-client";
import { base32Encode, totpCode, verifyTotp } from "@/lib/totp";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as transactionsPost } from "@/app/api/transactions/route";
import type { ActorRole } from "@/types/ledger";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-15T10:00:00Z"));
});
afterAll(() => vi.useRealTimers());

function register(): { workspaceId: string; userId: string } {
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Kemi Owner",
      email: `mc-${Math.random().toString(36).slice(2)}@co.ng`,
      password: "Owner#2027pass",
      workspaceName: "Kemi Foods Ltd",
      businessType: "RETAIL_ECOMMERCE",
      fiscalStartMonth: "January",
      fiscalYear: 2026,
    }),
  );
  expect(res.status).toBe(201);
  const body = res.body as { workspace: { id: string }; user: { id: string } };
  return { workspaceId: body.workspace.id, userId: body.user.id };
}

function ctx(workspaceId: string, userId: string, role: ActorRole = "OWNER_MANAGING_DIRECTOR", fullName = "Kemi Owner"): AuthorizedActorContext {
  return { userId, email: "x@co.ng", fullName, workspaceId, role, permissions: ROLE_PERMISSIONS[role], isAuthenticatedCookie: true };
}

function invite(owner: AuthorizedActorContext, body: Record<string, unknown>) {
  return assignWorkspaceMemberViaBff(owner, JSON.stringify({ fullName: "Team Member", ...body }));
}

async function login(email: string, password: string, extra: Record<string, unknown> = {}) {
  const res = await loginPost(
    new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, ...extra }),
    }),
  );
  return { res, body: (await res.json()) as Record<string, string> };
}

const cookieOf = (res: Response) => /nb_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![0];

describe("authenticator codes (RFC 6238)", () => {
  it("matches the RFC test vector and allows one step of drift", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(totpCode(secret, 59_000)).toBe("287082");
    expect(verifyTotp(secret, "287082", 59_000 + 30_000)).toBe(true);
    expect(verifyTotp(secret, "287082", 59_000 + 90_000)).toBe(false);
    expect(verifyTotp(secret, "abc", 59_000)).toBe(false);
  });
});

describe("member controls", () => {
  const { workspaceId, userId } = register();
  const owner = ctx(workspaceId, userId);

  it("saves limit, close right and MFA, and lists them", () => {
    const res = invite(owner, { email: "bk@co.ng", role: "BOOKKEEPER", approvalLimitNgn: 50000, closePermission: "PROPOSE", mfaRequired: true });
    expect(res.status).toBe(201);
    const listed = listWorkspaceMembersViaBff(workspaceId).find((m) => m.email === "bk@co.ng")!;
    expect(listed).toMatchObject({ approvalLimitNgn: 50000, closePermission: "PROPOSE", mfaRequired: true, mfaEnrolled: false });
    // Saving again updates (200) and doesn't re-invite.
    const again = invite(owner, { email: "bk@co.ng", role: "BOOKKEEPER", approvalLimitNgn: 60000 });
    expect(again.status).toBe(200);
    expect(again.notify).toBe(false);
  });

  it("refuses an auditor with approvals, a bookkeeper who signs off, and demoting the last owner", () => {
    expect(invite(owner, { email: "aud@co.ng", role: "EXTERNAL_AUDITOR_READONLY", approvalLimitNgn: 1 }).status).toBe(400);
    expect(invite(owner, { email: "bk2@co.ng", role: "BOOKKEEPER", closePermission: "ALLOWED" }).status).toBe(400);
    expect(invite(owner, { email: "bk3@co.ng", role: "BOOKKEEPER", approvalLimitNgn: -5 }).status).toBe(400);
    const ownerEmail = listWorkspaceMembersViaBff(workspaceId).find((m) => m.userId === userId)!.email;
    const demote = invite(owner, { email: ownerEmail, role: "CHARTERED_ACCOUNTANT_CFO" });
    expect(demote.status).toBe(400);
    expect(JSON.stringify(demote.body)).toMatch(/only active Owner/);
  });

  it("deactivating a member blocks their sign-in", async () => {
    const res = invite(owner, { email: "gone@co.ng", role: "BOOKKEEPER" });
    const password = (res.body as { temporaryPassword: string }).temporaryPassword;
    expect(invite(owner, { email: "gone@co.ng", role: "BOOKKEEPER", isActive: false }).status).toBe(200);
    expect((await login("gone@co.ng", password)).res.status).toBe(403);
  });
});

describe("payment approval limit", () => {
  const { workspaceId, userId } = register();
  const owner = ctx(workspaceId, userId);

  it("a payment above the limit can't be posted, a draft or a smaller one can", async () => {
    const res = invite(owner, { email: "cash@co.ng", role: "BRANCH_OUTLET_CASHIER", approvalLimitNgn: 100000 });
    const password = (res.body as { temporaryPassword: string }).temporaryPassword;
    const cookie = cookieOf((await login("cash@co.ng", password)).res);
    const post = (amountNgn: number, status = "Posted") =>
      transactionsPost(
        new NextRequest("http://localhost:3000/api/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: JSON.stringify({ typeId: "write-checks", reference: `CHK-${amountNgn}-${status}`, date: "2027-01-10", status, amountNgn, counterparty: "Supplier" }),
        }),
      );
    const over = await post(250000);
    expect(over.status).toBe(403);
    expect(((await over.json()) as { code: string; message: string }).message).toMatch(/above your ₦100,000.00 approval limit/);
    expect((await post(250000, "Draft")).status).not.toBe(403);
    expect((await post(90000)).status).not.toBe(403);
  });
});

describe("authenticator-app MFA at sign-in", () => {
  const { workspaceId, userId } = register();
  const owner = ctx(workspaceId, userId);

  it("sets up the app on first sign-in, then asks for a code every time", async () => {
    const res = invite(owner, { email: "mfa@co.ng", role: "BOOKKEEPER", mfaRequired: true });
    const password = (res.body as { temporaryPassword: string }).temporaryPassword;

    const first = await login("mfa@co.ng", password);
    expect(first.res.status).toBe(401);
    expect(first.body.code).toBe("MFA_SETUP_REQUIRED");
    const secret = first.body.setupSecret!;

    const wrong = await login("mfa@co.ng", password, { otp: "000000", mfaSetupSecret: secret });
    expect(wrong.body.code).toBe("INVALID_MFA_CODE");

    const setup = await login("mfa@co.ng", password, { otp: totpCode(secret), mfaSetupSecret: secret });
    expect(setup.res.status).toBe(200);

    const noCode = await login("mfa@co.ng", password);
    expect(noCode.body.code).toBe("MFA_REQUIRED");
    expect((await login("mfa@co.ng", password, { otp: totpCode(secret) })).res.status).toBe(200);
    expect(listWorkspaceMembersViaBff(workspaceId).find((m) => m.email === "mfa@co.ng")!.mfaEnrolled).toBe(true);
  });
});

describe("two-person year-end close", () => {
  const { workspaceId, userId } = register();
  const owner = ctx(workspaceId, userId);
  const cfoRes = invite(owner, { email: "cfo@co.ng", fullName: "Ada CFO", role: "CHARTERED_ACCOUNTANT_CFO", closePermission: "ALLOWED" });
  const cfo = ctx(workspaceId, (cfoRes.body as { userId: string }).userId, "CHARTERED_ACCOUNTANT_CFO", "Ada CFO");
  const call = (who: AuthorizedActorContext, periodId: string, action: string) =>
    changeFiscalYearStatusViaBff(who, JSON.stringify({ periodId, action }));

  it("one person asks, a different person approves", async () => {
    const fy = (await fetchFiscalPeriods(workspaceId)).find((p) => p.label === "FY2026")!;
    expect((await call(owner, fy.id, "close")).status).toBe(409); // nobody asked yet
    expect((await call(owner, fy.id, "request-close")).status).toBe(201);
    expect((await call(owner, fy.id, "close")).status).toBe(403); // can't approve own request
    const closed = await call(cfo, fy.id, "close");
    expect(closed.status).toBe(200);
    expect((await fetchFiscalPeriods(workspaceId)).find((p) => p.id === fy.id)!.status).not.toBe("OPEN");
  });

  it("a cashier can only view the close", async () => {
    const res = invite(owner, { email: "c2@co.ng", role: "BRANCH_OUTLET_CASHIER" });
    const cashier = ctx(workspaceId, (res.body as { userId: string }).userId, "BRANCH_OUTLET_CASHIER");
    const fy = (await fetchFiscalPeriods(workspaceId)).find((p) => p.status === "OPEN")!;
    expect((await call(cashier, fy.id, "request-close")).status).toBe(403);
  });
});
