/**
 * Email delivery (dev outbox), password reset and invites by emailed link, payment reminders,
 * each company's own details for printed documents, customers/vendors linked by record ID,
 * and party opening balances in the ledger.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  completePasswordResetViaBff,
  getLocalAuthState,
  inviteWorkspaceMemberViaBff,
  loginWithCredentialsViaBff,
  registerWorkspaceAccountViaBff,
  requestPasswordResetViaBff,
  resetLocalAuthStateForTesting,
  ROLE_PERMISSIONS,
  type AuthorizedActorContext,
} from "@/lib/auth-bff";
import { listOutbox, resolveEmailConfig, sendEmail, simpleEmailHtml } from "@/lib/email";
import { sendPaymentReminderViaBff } from "@/lib/reminders-bff";
import { companyDefaultsFromSignup, getCompanyProfile } from "@/lib/company-profile";
import { writeRecordCollection } from "@/lib/records-bff";
import { getWorkspaceLedgerForReporting } from "@/lib/bff-client";
import { renamePartyInTransactions, isTransactionForParty } from "@/components/transactions/party-links";
import { withLivePartyBalances } from "@/components/admin/party-balances";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const uid = () => Math.random().toString(36).slice(2);

function register(extra: Record<string, unknown> = {}) {
  const email = `owner-${uid()}@co.ng`;
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Ada Owner",
      email,
      password: "Owner#2026pass",
      workspaceName: "Ada Stores Ltd",
      rcNumber: "RC 445566",
      businessType: "RETAIL_ECOMMERCE",
      ...extra,
    }),
  );
  expect(res.status).toBe(201);
  const body = res.body as { workspace: { id: string }; user: { id: string; fullName: string } };
  return { email, workspaceId: body.workspace.id, userId: body.user.id };
}

function ownerCtx(workspaceId: string, userId: string, email: string): AuthorizedActorContext {
  return {
    userId,
    email,
    fullName: "Ada Owner",
    workspaceId,
    role: "OWNER_MANAGING_DIRECTOR",
    permissions: ROLE_PERMISSIONS.OWNER_MANAGING_DIRECTOR,
    isAuthenticatedCookie: true,
  };
}

const latestMailTo = (to: string) => listOutbox().find((m) => m.to === to);
const tokenIn = (text = "") => decodeURIComponent(/token=([^&\s"]+)/.exec(text)?.[1] ?? "");

describe("email delivery", () => {
  it("uses Resend when configured, the dev outbox otherwise, and nothing in production without a key", () => {
    expect(resolveEmailConfig({ RESEND_API_KEY: "re_x", NAIRABOOKS_EMAIL_FROM: "a@b.ng" }).provider).toBe("resend");
    expect(resolveEmailConfig({ NODE_ENV: "development" }).provider).toBe("outbox");
    expect(resolveEmailConfig({ NODE_ENV: "production" }).provider).toBe("none");
  });

  it("writes outgoing mail to the dev outbox, newest first", async () => {
    const to = `outbox-${uid()}@co.ng`;
    const sent = await sendEmail({ to, subject: "Hello", text: "Body" });
    expect(sent).toMatchObject({ ok: true, provider: "outbox" });
    expect(listOutbox()[0]).toMatchObject({ to, subject: "Hello" });
  });

  it("escapes what goes into the HTML email", () => {
    const html = simpleEmailHtml({ heading: "<b>x</b>", paragraphs: ["a & b"] });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("a &amp; b");
  });
});

describe("password reset by emailed link", () => {
  it("sends a one-time link that sets the new password and cannot be reused", async () => {
    const { email } = register();
    const res = await requestPasswordResetViaBff(JSON.stringify({ email }), "http://localhost:3000");
    expect(res.status).toBe(200);
    const mail = latestMailTo(email);
    expect(mail?.text).toContain("http://localhost:3000/reset-password?token=");
    const token = tokenIn(mail?.text);

    expect(completePasswordResetViaBff(JSON.stringify({ token, password: "Brand#New2026" })).status).toBe(200);
    expect((await loginWithCredentialsViaBff(JSON.stringify({ email, password: "Brand#New2026" }))).status).toBe(200);
    expect((await loginWithCredentialsViaBff(JSON.stringify({ email, password: "Owner#2026pass" }))).status).toBe(401);
    // Used once: a second use is refused.
    expect(completePasswordResetViaBff(JSON.stringify({ token, password: "Another#2026x" })).status).toBe(400);
  });

  it("gives the same answer for an unknown email and sends nothing", async () => {
    const to = `nobody-${uid()}@co.ng`;
    const res = await requestPasswordResetViaBff(JSON.stringify({ email: to }));
    expect(res.status).toBe(200);
    expect(latestMailTo(to)).toBeUndefined();
  });

  it("refuses a link after one hour", async () => {
    const { email } = register();
    await requestPasswordResetViaBff(JSON.stringify({ email }));
    const token = tokenIn(latestMailTo(email)?.text);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect(completePasswordResetViaBff(JSON.stringify({ token, password: "Late#Reset2026" })).status).toBe(400);
  });

  it("rejects a made-up token and a short password", () => {
    expect(completePasswordResetViaBff(JSON.stringify({ token: "nope", password: "Long#Enough1" })).status).toBe(400);
    expect(completePasswordResetViaBff(JSON.stringify({ token: "nope", password: "short" })).status).toBe(400);
  });
});

describe("invites by email", () => {
  it("emails a new member a link to set their own password, with no password shown", async () => {
    const { email, workspaceId, userId } = register();
    const invitee = `invitee-${uid()}@co.ng`;
    const res = await inviteWorkspaceMemberViaBff(
      ownerCtx(workspaceId, userId, email),
      JSON.stringify({ email: invitee, fullName: "Bola Clerk", role: "BOOKKEEPER" }),
      "http://localhost:3000",
    );
    expect(res.status).toBe(201);
    const body = res.body as { temporaryPassword?: string };
    expect(res.emailSent).toBe(true);
    expect(body.temporaryPassword).toBeUndefined();
    const mail = latestMailTo(invitee);
    expect(mail?.text).toContain("invite=1");
    const token = tokenIn(mail?.text);
    expect(completePasswordResetViaBff(JSON.stringify({ token, password: "Bola#Set2026" })).status).toBe(200);
    expect((await loginWithCredentialsViaBff(JSON.stringify({ email: invitee, password: "Bola#Set2026" }))).status).toBe(200);
    const state = getLocalAuthState();
    expect(
      state.auditEvents.some((e) => e.action === "INVITE_PASSWORD_SET" && e.workspaceId === workspaceId),
    ).toBe(true);
  });

  it("falls back to a one-time password when the server cannot send email", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NAIRABOOKS_SESSION_SECRET", "s".repeat(48));
    vi.stubEnv("RESEND_API_KEY", "");
    resetLocalAuthStateForTesting();
    const { email, workspaceId, userId } = register();
    const res = await inviteWorkspaceMemberViaBff(
      ownerCtx(workspaceId, userId, email),
      JSON.stringify({ email: `prod-invitee-${uid()}@co.ng`, fullName: "Prod Clerk", role: "BOOKKEEPER" }),
    );
    expect(res.status).toBe(201);
    const body = res.body as { temporaryPassword?: string };
    expect(res.emailSent).toBe(false);
    expect(body.temporaryPassword).toBeTruthy();
  });
});

describe("company details for printed documents", () => {
  it("starts from the sign-up details with no made-up TIN or address", () => {
    const { workspaceId } = register({ tinNumber: "12345678-0001", address: "4 Allen Avenue, Ikeja", businessState: "Lagos" });
    const profile = companyDefaultsFromSignup(workspaceId);
    expect(profile).toMatchObject({ legalName: "Ada Stores Ltd", rcNumber: "RC 445566", tinNumber: "12345678-0001" });
    expect(profile.address).toContain("4 Allen Avenue, Ikeja");
    expect(profile.signatories[0]).toEqual({ name: "Ada Owner", title: "Managing Director" });
  });

  it("uses what was saved in Admin → Company Information, ignoring old placeholder values", async () => {
    const { workspaceId } = register();
    await writeRecordCollection(
      "company-settings",
      workspaceId,
      JSON.stringify({
        legalName: "Ada Stores Nigeria Ltd",
        rcNumber: "RC 445566",
        tinNumber: "18492031-0001", // the old placeholder every company used to get
        cityState: "12 Marina, Lagos Island",
        signatoryOneName: "Ada Obi",
        signatoryOneTitle: "Managing Director",
        signatoryTwoName: "Tayo Ade",
        signatoryTwoTitle: "Head of Accounts",
      }),
    );
    const profile = getCompanyProfile(workspaceId);
    expect(profile.legalName).toBe("Ada Stores Nigeria Ltd");
    expect(profile.tinNumber).toBe("");
    expect(profile.address).toBe("12 Marina, Lagos Island");
    expect(profile.signatories).toEqual([
      { name: "Ada Obi", title: "Managing Director" },
      { name: "Tayo Ade", title: "Head of Accounts" },
    ]);
  });
});

describe("payment reminders", () => {
  const invoice = {
    id: "inv-r1",
    typeId: "sales-invoicing",
    reference: "INV-R1",
    counterparty: "Chika Foods",
    counterpartyId: "cust-chika",
    date: "2026-10-01",
    dueDate: "2026-10-15",
    status: "Posted",
    amountNgn: 50_000,
    whtAmountNgn: 0,
    lineItems: [{ quantity: 1, unitPriceNgn: 50_000, vatApplicable: false }],
  };
  const customer = (email?: string) => ({
    id: "cust-chika",
    module: "customers",
    name: "Chika Foods",
    code: "C-1",
    category: "Retail",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 DR",
    contactOrNote: "",
    isActive: true,
    details: email ? { email } : {},
  });
  const now = new Date("2026-11-20T09:00:00Z");

  it("needs the customer's billing email, then sends once per 24 hours and logs it", async () => {
    const { email, workspaceId, userId } = register();
    const ctx = ownerCtx(workspaceId, userId, email);
    await writeRecordCollection("transactions", workspaceId, JSON.stringify([invoice]));
    await writeRecordCollection("admin-records", workspaceId, JSON.stringify([customer()]));

    const noEmail = await sendPaymentReminderViaBff(ctx, JSON.stringify({ transactionId: "inv-r1" }), now);
    expect(noEmail.status).toBe(422);

    const billing = `billing-${uid()}@chika.ng`;
    await writeRecordCollection("admin-records", workspaceId, JSON.stringify([customer(billing)]));
    const sent = await sendPaymentReminderViaBff(ctx, JSON.stringify({ transactionId: "inv-r1" }), now);
    expect(sent.status).toBe(200);
    const mail = latestMailTo(billing);
    expect(mail?.subject).toContain("INV-R1");
    expect(mail?.text).toContain("Ada Stores Ltd");
    expect(mail?.text).toContain("₦50,000.00");

    const again = await sendPaymentReminderViaBff(ctx, JSON.stringify({ transactionId: "inv-r1" }), now);
    expect(again.status).toBe(429);
    const later = new Date(now.getTime() + 25 * 60 * 60 * 1000);
    expect((await sendPaymentReminderViaBff(ctx, JSON.stringify({ transactionId: "inv-r1" }), later)).status).toBe(200);

    expect(
      getLocalAuthState().auditEvents.some(
        (e) => e.action === "PAYMENT_REMINDER_SENT" && e.workspaceId === workspaceId,
      ),
    ).toBe(true);
  });

  it("refuses an invoice that is not overdue", async () => {
    const { email, workspaceId, userId } = register();
    await writeRecordCollection("transactions", workspaceId, JSON.stringify([{ ...invoice, dueDate: "2026-12-31" }]));
    const res = await sendPaymentReminderViaBff(
      ownerCtx(workspaceId, userId, email),
      JSON.stringify({ transactionId: "inv-r1" }),
      now,
    );
    expect(res.status).toBe(404);
  });
});

describe("customers and vendors linked by record ID", () => {
  const rec = (name: string, extra: Partial<AdminRecord> = {}): AdminRecord => ({
    id: "cust-1",
    module: "customers",
    name,
    code: "C-1",
    category: "Retail",
    primaryMetricLabel: "Balance",
    primaryMetricValue: "₦0.00 DR",
    contactOrNote: "",
    isActive: true,
    ...extra,
  });
  const tx = (id: string, counterparty: string, extra: Partial<TransactionRecord> = {}): TransactionRecord => ({
    id,
    typeId: "sales-invoicing",
    reference: id,
    counterparty,
    date: "2026-03-01",
    status: "Posted",
    amountNgn: 10_000,
    vatAmountNgn: 0,
    whtRatePct: 0,
    whtAmountNgn: 0,
    paymentMethod: "",
    bankOrGlAccount: "",
    memo: "",
    lineItems: [],
    ...extra,
  });

  it("carries a rename onto past transactions, linked or older name-only ones", () => {
    const list = [
      tx("a", "Chika Foods", { counterpartyId: "cust-1" }),
      tx("b", "chika foods"), // saved before IDs existed
      tx("c", "Chika Foods", { typeId: "bills" }), // a vendor with the same name: not this customer
      tx("d", "Other Ltd"),
    ];
    const renamed = renamePartyInTransactions(list, rec("Chika Foods"), rec("Chika Foods & Sons"))!;
    expect(renamed.map((t) => [t.counterparty, t.counterpartyId])).toEqual([
      ["Chika Foods & Sons", "cust-1"],
      ["Chika Foods & Sons", "cust-1"],
      ["Chika Foods", undefined],
      ["Other Ltd", undefined],
    ]);
    expect(renamePartyInTransactions(list, rec("Chika Foods"), rec("Chika Foods"))).toBeNull();
  });

  it("keeps the balance when the record is renamed, because transactions match by ID", () => {
    const linked = [tx("a", "Old Name", { counterpartyId: "cust-1" })];
    expect(isTransactionForParty(linked[0]!, rec("New Name"))).toBe(true);
    const [shown] = withLivePartyBalances([rec("New Name")], linked);
    expect(shown!.primaryMetricValue).toBe("₦10,000.00 DR");
  });
});

describe("party opening balances in the ledger", () => {
  const party = (module: "customers" | "vendors", id: string, name: string, value: string) => ({
    id,
    module,
    name,
    code: id,
    category: "Standard",
    primaryMetricLabel: "Balance",
    primaryMetricValue: value,
    contactOrNote: "",
    isActive: true,
  });

  function openingLines(workspaceId: string) {
    const { vouchers } = getWorkspaceLedgerForReporting(workspaceId);
    const live = vouchers.filter((v) => v.sourceModule === "OPENING_BALANCES" && !v.reversedByVoucherId);
    expect(live.length).toBeLessThanOrEqual(1);
    return live[0]?.lines ?? [];
  }
  const total = (lines: ReturnType<typeof openingLines>, code: string, side: "debit" | "credit") =>
    lines.filter((l) => l.accountCode === code).reduce((s, l) => s + Number(l[side].amount), 0);

  it("posts what customers owe to Receivables and what is owed to vendors to Payables", async () => {
    const { workspaceId } = register();
    const res = await writeRecordCollection(
      "admin-records",
      workspaceId,
      JSON.stringify([
        party("customers", "c1", "Chika Foods", "₦40,000.00 DR"),
        party("customers", "c2", "Musa Stores", "₦10,000.00 DR"),
        party("vendors", "v1", "Dangote Supplies", "₦25,000.00 CR"),
      ]),
    );
    expect(res.status).toBe(200);
    const lines = openingLines(workspaceId);
    expect(total(lines, "1210", "debit")).toBe(50_000);
    expect(total(lines, "2110", "credit")).toBe(25_000);
    expect(total(lines, "3900", "credit")).toBe(25_000);
    expect(lines.find((l) => l.memo === "Opening balance - Chika Foods")).toBeDefined();
  });

  it("does not count twice when Receivables already has a typed opening balance", async () => {
    const { workspaceId } = register();
    await writeRecordCollection(
      "admin-records",
      workspaceId,
      JSON.stringify([
        {
          id: "acct-1210",
          module: "accounts",
          name: "Trade Accounts Receivable",
          code: "1210",
          category: "Assets",
          ifrsElement: "Assets",
          accountLevel: "POSTING",
          primaryMetricLabel: "Balance",
          primaryMetricValue: "₦50,000.00 DR",
          contactOrNote: "",
          isActive: true,
        },
        party("customers", "c1", "Chika Foods", "₦40,000.00 DR"),
      ]),
    );
    const lines = openingLines(workspaceId);
    expect(total(lines, "1210", "debit")).toBe(50_000);
  });
});
