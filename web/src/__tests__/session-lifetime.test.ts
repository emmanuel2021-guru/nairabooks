// @vitest-environment node
/** People stay signed in while they use the app, and old sessions end when they should. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/auth/session/route";
import {
  authorizeApiRequest,
  completePasswordResetViaBff,
  loginWithCredentialsViaBff,
  registerWorkspaceAccountViaBff,
  requestPasswordResetViaBff,
  resetLocalAuthStateForTesting,
} from "@/lib/auth-bff";
import { listOutbox } from "@/lib/email";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const START = Date.parse("2026-12-21T09:00:00Z");
const PASSWORD = "Stay#Signed2026";
let email = "";
let cookie = "";

const request = (value = cookie) =>
  new NextRequest("http://localhost/api/auth/session", { headers: { cookie: value, "x-require-auth": "1" } });

/** Open a page as a browser would: send the cookie and keep a renewed one. */
async function openPage(): Promise<{ status: number; renewed: boolean }> {
  const res = await GET(request());
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0]!;
  return { status: res.status, renewed: set !== null };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  resetLocalAuthStateForTesting();
  email = `stay-${Math.random().toString(36).slice(2)}@company.ng`;
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({ fullName: "Ada Obi", email, password: PASSWORD, workspaceName: "Stay Ltd", rcNumber: "RC 717171" }),
  );
  expect(res.status).toBe(201);
  expect(res.setCookie).toContain(`Max-Age=${14 * 24 * 60 * 60}`);
  cookie = res.setCookie!.split(";")[0]!;
});

afterEach(() => {
  vi.useRealTimers();
  resetLocalAuthStateForTesting();
});

describe("session lifetime", () => {
  it("is still signed in after 15 minutes, without resetting the cookie on every page", async () => {
    vi.setSystemTime(START + 20 * 60 * 1000);
    expect(await openPage()).toEqual({ status: 200, renewed: false });
  });

  it("keeps someone who uses the app regularly signed in past 14 days", async () => {
    for (let day = 1; day <= 40; day += 1) {
      vi.setSystemTime(START + day * DAY);
      expect(await openPage()).toEqual({ status: 200, renewed: true });
    }
  });

  it("signs out after 14 days without use", async () => {
    vi.setSystemTime(START + 14 * DAY + HOUR);
    expect((await openPage()).status).toBe(401);
  });

  it("asks for a fresh sign-in after 90 days even when used daily", async () => {
    for (let day = 1; day < 90; day += 1) {
      vi.setSystemTime(START + day * DAY);
      expect((await openPage()).status).toBe(200);
    }
    vi.setSystemTime(START + 90 * DAY + HOUR);
    expect((await openPage()).status).toBe(401);
  });

  it("a password reset signs out earlier sessions, renewed ones included, and the new password works", async () => {
    vi.setSystemTime(START + 2 * HOUR);
    expect((await openPage()).renewed).toBe(true);
    await requestPasswordResetViaBff(JSON.stringify({ email }), "http://localhost");
    const token = decodeURIComponent(listOutbox().find((m) => m.to === email)!.text.match(/token=([^\s&]+)/)![1]!);
    vi.setSystemTime(START + 2 * HOUR + 60_000);
    expect(completePasswordResetViaBff(JSON.stringify({ token, password: "Brand#New2026" })).status).toBe(200);
    expect((await authorizeApiRequest(request(), "LEDGER_READ")).ok).toBe(false);
    expect((await openPage()).status).toBe(401);

    const login = await loginWithCredentialsViaBff(JSON.stringify({ email, password: "Brand#New2026" }));
    expect(login.status).toBe(200);
    cookie = login.setCookie!.split(";")[0]!;
    expect((await openPage()).status).toBe(200);
  });

  it("does not renew a tampered cookie", async () => {
    vi.setSystemTime(START + 2 * HOUR);
    const res = await GET(request(`${cookie}x`));
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
