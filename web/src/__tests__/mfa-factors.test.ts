// @vitest-environment node
/**
 * Second sign-in step: recovery codes, e-mailed codes, passkeys (with a software
 * authenticator), managing your own factors, and an admin reset for a lost phone.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  ROLE_PERMISSIONS,
  assignWorkspaceMemberViaBff,
  listWorkspaceMembersViaBff,
  manageOwnMfaViaBff,
  registerWorkspaceAccountViaBff,
  resetMemberMfaViaBff,
  type AuthorizedActorContext,
} from "@/lib/auth-bff";
import { listOutbox } from "@/lib/email";
import { matchRecoveryCode, newRecoveryCodes, normaliseRecoveryCode } from "@/lib/mfa";
import { totpCode } from "@/lib/totp";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as mfaPost } from "@/app/api/auth/mfa/route";
import type { ActorRole } from "@/types/ledger";

const ORIGIN = "http://localhost:3000";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-01T09:00:00Z"));
});
afterAll(() => vi.useRealTimers());

function register(): { workspaceId: string; userId: string } {
  const res = registerWorkspaceAccountViaBff(
    JSON.stringify({
      fullName: "Femi Owner",
      email: `mfa-${Math.random().toString(36).slice(2)}@co.ng`,
      password: "Owner#2027pass",
      workspaceName: "Femi Stores Ltd",
      businessType: "RETAIL_ECOMMERCE",
      fiscalStartMonth: "January",
      fiscalYear: 2026,
    }),
  );
  const body = res.body as { workspace: { id: string }; user: { id: string } };
  return { workspaceId: body.workspace.id, userId: body.user.id };
}

function ctx(workspaceId: string, userId: string, role: ActorRole = "OWNER_MANAGING_DIRECTOR"): AuthorizedActorContext {
  return { userId, email: "x@co.ng", fullName: "Femi Owner", workspaceId, role, permissions: ROLE_PERMISSIONS[role], isAuthenticatedCookie: true };
}

/** Adds a member and returns their e-mail, one-time password and user id. */
function member(owner: AuthorizedActorContext, extra: Record<string, unknown>) {
  const email = `m-${Math.random().toString(36).slice(2)}@co.ng`;
  const res = assignWorkspaceMemberViaBff(owner, JSON.stringify({ email, fullName: "Team Member", role: "BOOKKEEPER", ...extra }));
  const body = res.body as { temporaryPassword: string; userId: string };
  return { email, password: body.temporaryPassword, userId: body.userId };
}

async function post(handler: (r: NextRequest) => Promise<Response>, path: string, body: Record<string, unknown>) {
  const res = await handler(
    new NextRequest(`${ORIGIN}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const login = (email: string, password: string, extra: Record<string, unknown> = {}) =>
  post(loginPost, "/api/auth/login", { email, password, ...extra });
const preSignIn = (email: string, password: string, action: string) => post(mfaPost, "/api/auth/mfa", { email, password, action });

// --- A tiny software passkey (ES256, "none" attestation) -------------------------------

function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") {
    const b = Buffer.from(value, "utf8");
    return Buffer.concat([head(3, b.length), b]);
  }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), Buffer.from(value)]);
  const entries = value instanceof Map ? [...value.entries()] : Object.entries(value as object);
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}
const b64u = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

class SoftPasskey {
  readonly id = randomBytes(16);
  private readonly keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  private counter = 0;

  register(options: { challenge: string; rp: { id: string } }) {
    const jwk = (this.keys.publicKey as KeyObject).export({ format: "jwk" });
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]]));
    const len = Buffer.from([this.id.length >> 8, this.id.length & 255]);
    const authData = Buffer.concat([sha256(options.rp.id), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, this.id, cose]);
    const clientData = JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: ORIGIN });
    return {
      id: b64u(this.id),
      rawId: b64u(this.id),
      type: "public-key",
      response: { clientDataJSON: b64u(clientData), attestationObject: b64u(cbor({ fmt: "none", attStmt: {}, authData })), transports: ["internal"] },
      clientExtensionResults: {},
    };
  }

  authenticate(options: { challenge: string; rpId: string }, origin = ORIGIN) {
    this.counter += 1;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const authData = Buffer.concat([sha256(options.rpId), Buffer.from([0x05]), count]);
    const clientData = JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin });
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientData)]), this.keys.privateKey);
    return {
      id: b64u(this.id),
      rawId: b64u(this.id),
      type: "public-key",
      response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(signature) },
      clientExtensionResults: {},
    };
  }
}

// ---------------------------------------------------------------------------------------

describe("recovery codes", () => {
  it("are ten one-time codes, matched without regard to case or dashes", () => {
    const { codes, hashes } = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(matchRecoveryCode(codes[3]!.toLowerCase().replace("-", " "), hashes)).toBe(3);
    expect(matchRecoveryCode("AAAA-AAAA", hashes)).toBe(-1);
    expect(normaliseRecoveryCode("ab-cd ef")).toBe("ABCDEF");
  });

  it("come with the first authenticator setup and each signs in once", async () => {
    const { workspaceId, userId } = register();
    const m = member(ctx(workspaceId, userId), { mfaRequired: true });
    const first = await login(m.email, m.password);
    const secret = String(first.body.setupSecret);
    expect(first.body.setupUri).toMatch(/^otpauth:\/\/totp\//); // drawn as a QR code on the page
    const setup = await login(m.email, m.password, { otp: totpCode(secret), mfaSetupSecret: secret });
    expect(setup.status).toBe(200);
    const codes = setup.body.recoveryCodes as string[];
    expect(codes).toHaveLength(10);

    const asked = await login(m.email, m.password);
    expect(asked.body.methods).toEqual(["totp", "recovery"]);
    expect((await login(m.email, m.password, { recoveryCode: codes[0] })).status).toBe(200);
    expect((await login(m.email, m.password, { recoveryCode: codes[0] })).body.code).toBe("INVALID_MFA_CODE");
    expect((await login(m.email, m.password, { recoveryCode: codes[1] })).status).toBe(200);
  });
});

describe("e-mailed sign-in codes", () => {
  it("work only where the company allows them, once, within the time limit", async () => {
    const { workspaceId, userId } = register();
    const owner = ctx(workspaceId, userId);
    const m = member(owner, { mfaRequired: true, mfaAllowEmail: true });

    const asked = await login(m.email, m.password);
    expect(asked.status).toBe(401);
    expect(asked.body.code).toBe("MFA_REQUIRED");
    expect(asked.body.methods).toEqual(["email"]);

    expect((await preSignIn(m.email, "wrong-password", "email-code")).status).toBe(401);
    const sent = await preSignIn(m.email, m.password, "email-code");
    expect(sent.status).toBe(200);
    expect((await preSignIn(m.email, m.password, "email-code")).status).toBe(429); // 30-second resend wait
    const code = /code: (\d{6})/.exec(listOutbox().find((e) => e.to === m.email)!.subject)![1]!;

    expect((await login(m.email, m.password, { emailCode: code === "000000" ? "111111" : "000000" })).body.code).toBe("INVALID_MFA_CODE");
    expect((await login(m.email, m.password, { emailCode: code })).status).toBe(200);
    expect((await login(m.email, m.password, { emailCode: code })).body.code).toBe("INVALID_MFA_CODE"); // used up

    const strict = member(owner, { mfaRequired: true });
    expect((await preSignIn(strict.email, strict.password, "email-code")).status).toBe(403);
  });
});

describe("passkeys", () => {
  it("can be set up at first sign-in and then used instead of a code", async () => {
    const { workspaceId, userId } = register();
    const m = member(ctx(workspaceId, userId), { mfaRequired: true });
    const key = new SoftPasskey();

    const setupOptions = await preSignIn(m.email, m.password, "passkey-setup");
    expect(setupOptions.status).toBe(200);
    const created = await login(m.email, m.password, {
      passkeyRegistration: key.register(setupOptions.body.options as { challenge: string; rp: { id: string } }),
    });
    expect(created.status).toBe(200);
    expect(created.body.recoveryCodes).toHaveLength(10);
    expect((await preSignIn(m.email, m.password, "passkey-setup")).status).toBe(403); // already has one

    const asked = await login(m.email, m.password);
    expect(asked.body.methods).toEqual(["passkey", "recovery"]);

    const opts = (await preSignIn(m.email, m.password, "passkey-signin")).body.options as { challenge: string; rpId: string };
    expect((await login(m.email, m.password, { passkey: key.authenticate(opts) })).status).toBe(200);

    // A replayed answer, another site's answer, or another device's key is refused.
    const again = (await preSignIn(m.email, m.password, "passkey-signin")).body.options as { challenge: string; rpId: string };
    expect((await login(m.email, m.password, { passkey: key.authenticate(again, "https://evil.example") })).body.code).toBe("INVALID_MFA_CODE");
    const stale = key.authenticate(opts);
    expect((await login(m.email, m.password, { passkey: stale })).body.code).toBe("INVALID_MFA_CODE");
    const other = new SoftPasskey();
    const third = (await preSignIn(m.email, m.password, "passkey-signin")).body.options as { challenge: string; rpId: string };
    expect((await login(m.email, m.password, { passkey: other.authenticate(third) })).body.code).toBe("INVALID_MFA_CODE");
    expect(listWorkspaceMembersViaBff(workspaceId).find((x) => x.email === m.email)!.mfaEnrolled).toBe(true);
  });
});

describe("managing your own second step", () => {
  it("adds an app with recovery codes, guards removal with the password, and asks for it at every sign-in", async () => {
    const { workspaceId, userId } = register();
    const owner = ctx(workspaceId, userId);
    const m = member(owner, {});
    const me = ctx(workspaceId, m.userId, "BOOKKEEPER");
    const call = (body: Record<string, unknown>) => manageOwnMfaViaBff(me, JSON.stringify(body), ORIGIN);

    expect((await login(m.email, m.password)).status).toBe(200); // nothing set up, not required

    const start = await call({ action: "totp-start" });
    const secret = String((start.body as { setupSecret: string }).setupSecret);
    expect((await call({ action: "totp-confirm", otp: "000000" })).status).toBe(400);
    const confirmed = await call({ action: "totp-confirm", otp: totpCode(secret) });
    expect((confirmed.body as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(10);

    // Turned on voluntarily: still asked for at every sign-in.
    expect((await login(m.email, m.password)).body.code).toBe("MFA_REQUIRED");

    const regen = await call({ action: "recovery-regenerate", password: m.password });
    expect((regen.body as { recoveryCodesLeft: number }).recoveryCodesLeft).toBe(10);
    expect((await call({ action: "remove-totp", password: "nope" })).status).toBe(403);

    // Once the company requires it, the last factor can't be removed.
    assignWorkspaceMemberViaBff(owner, JSON.stringify({ email: m.email, fullName: "Team Member", role: "BOOKKEEPER", mfaRequired: true }));
    expect((await call({ action: "remove-totp", password: m.password })).status).toBe(409);
    assignWorkspaceMemberViaBff(owner, JSON.stringify({ email: m.email, fullName: "Team Member", role: "BOOKKEEPER", mfaRequired: false }));
    const removed = await call({ action: "remove-totp", password: m.password });
    expect(removed.status).toBe(200);
    expect(removed.body).toMatchObject({ authenticatorApp: false, recoveryCodesLeft: 0 });
    expect((await login(m.email, m.password)).status).toBe(200);
  });
});

describe("lost phone: reset by someone who manages members", () => {
  it("clears the factors so the member sets up again, and is logged", async () => {
    const { workspaceId, userId } = register();
    const owner = ctx(workspaceId, userId);
    const m = member(owner, { mfaRequired: true });
    const first = await login(m.email, m.password);
    const secret = String(first.body.setupSecret);
    await login(m.email, m.password, { otp: totpCode(secret), mfaSetupSecret: secret });
    expect((await login(m.email, m.password)).body.code).toBe("MFA_REQUIRED");

    expect(resetMemberMfaViaBff(owner, JSON.stringify({ email: "nobody@co.ng" })).status).toBe(404);
    expect(resetMemberMfaViaBff(ctx(workspaceId, m.userId, "BOOKKEEPER"), JSON.stringify({ email: m.email })).status).toBe(403); // not self
    expect(resetMemberMfaViaBff(owner, JSON.stringify({ email: m.email })).status).toBe(200);

    const after = await login(m.email, m.password, { otp: totpCode(secret) });
    expect(after.body.code).toBe("MFA_SETUP_REQUIRED"); // old phone no longer works
  });
});
