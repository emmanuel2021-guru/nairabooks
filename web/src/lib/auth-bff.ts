import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import {
  certifyPeriodCamaInLocalLedger,
  closeFiscalYearInLocalLedger,
  fetchFiscalPeriods,
  reopenFiscalYearInLocalLedger,
  type FiscalYearChangeResult,
} from "@/lib/bff-client";
import type {
  ActorRole,
  AuditChainVerification,
  AuditEventRecord,
  AuthSessionPayload,
  AuthUserSummary,
  AuthWorkspaceSummary,
  CamaSec405CertificationRecord,
  ClosePermission,
  FiscalCloseRequest,
  MfaChallenge,
  MfaMethod,
  MfaStatus,
  Permission,
  SecurityWorkspaceInitialData,
  SegregationOfDutiesError,
  WorkspaceMemberRecord,
  WorkspaceMembershipSummary,
} from "@/types/auth";
import type { AuthSecurityError, CrossTenantAccessError, MutationError, ValidationError } from "@/types/ledger";
import { resolveAuthRuntimeConfig } from "@/lib/auth-config";
import { readDocument, writeDocument } from "@/lib/persistence";
import { appBaseUrl, isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { newTotpSecret, totpUri, verifyTotp } from "@/lib/totp";
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_MS,
  EMAIL_CODE_TTL_MS,
  PASSKEY_CHALLENGE_TTL_MS,
  emailCodeMatches,
  fromBase64Url,
  matchRecoveryCode,
  newEmailCode,
  newRecoveryCodes,
  relyingParty,
  toBase64Url,
} from "@/lib/mfa";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";

const AUTH_DOCUMENT_KEY = "auth";

export const PRIMARY_WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001";
export const SECONDARY_WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0002";
export const SESSION_COOKIE_NAME = "nb_session";
const DEMO_OWNER_USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001";
const DEMO_USER_IDS: ReadonlySet<string> = new Set([
  DEMO_OWNER_USER_ID,
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0002",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0003",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0004",
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0005",
]);
const GENESIS_HASH = "0".repeat(64);
const SENSITIVE_KEY_PATTERN = /password|secret|token|cookie|credential|hash/i;

export const ROLE_PERMISSIONS: Readonly<Record<ActorRole, readonly Permission[]>> = {
  OWNER_MANAGING_DIRECTOR: [
    "LEDGER_READ",
    "LEDGER_POST",
    "LEDGER_REVERSE",
    "LEDGER_PERIOD_CLOSE",
    "TAX_READ",
    "TAX_WRITE",
    "PACKS_READ",
    "PACKS_WRITE",
    "AUDIT_READ",
    "AUDIT_CAMA_CERTIFY",
    "MEMBERS_MANAGE",
  ],
  CHARTERED_ACCOUNTANT_CFO: [
    "LEDGER_READ",
    "LEDGER_POST",
    "LEDGER_REVERSE",
    "LEDGER_PERIOD_CLOSE",
    "TAX_READ",
    "TAX_WRITE",
    "PACKS_READ",
    "PACKS_WRITE",
    "AUDIT_READ",
    "AUDIT_CAMA_CERTIFY",
  ],
  BOOKKEEPER: [
    "LEDGER_READ",
    "LEDGER_POST",
    "TAX_READ",
    "TAX_WRITE",
    "PACKS_READ",
    "PACKS_WRITE",
  ],
  BRANCH_OUTLET_CASHIER: [
    "LEDGER_READ",
    "LEDGER_POST",
    "TAX_READ",
    "PACKS_READ",
    "PACKS_WRITE",
  ],
  EXTERNAL_AUDITOR_READONLY: [
    "LEDGER_READ",
    "TAX_READ",
    "PACKS_READ",
    "AUDIT_READ",
  ],
};

interface InternalUserRecord {
  id: string;
  email: string;
  fullName: string;
  passwordPhc: string;
  /** When the password was last reset (epoch seconds); sign-ins from before it stop working. */
  passwordChangedAt?: number;
  frcRegNumber: string | null;
  /** Authenticator-app secret (base32), once the user has set one up. */
  totpSecret?: string | null;
  /** SHA-256 hashes of unused recovery codes. */
  recoveryCodeHashes?: string[];
  passkeys?: StoredPasskey[];
}

interface StoredPasskey {
  /** Credential id (base64url). */
  id: string;
  /** COSE public key (base64url). */
  publicKey: string;
  counter: number;
  transports?: string[];
  name: string;
  createdAt: string;
}

/** Second-step factors kept for demo accounts, whose user rows are re-seeded on every boot. */
type DemoUserFactors = Pick<InternalUserRecord, "totpSecret" | "recoveryCodeHashes" | "passkeys">;

/** A second-step challenge waiting for an answer (memory only; lost on restart). */
interface PendingMfa {
  kind: "passkey-signin" | "passkey-register" | "email-code" | "totp-setup";
  /** Passkey challenge, e-mail code hash, or the new authenticator secret. */
  value: string;
  expiresAt: number;
  attempts: number;
  sentAt?: number;
}

interface InternalMembershipRecord {
  workspaceId: string;
  userId: string;
  role: ActorRole;
  isActive: boolean;
  /** Largest single payment this member may post; null / missing = no limit. */
  approvalLimitNgn?: number | null;
  /** Missing = the role's usual right (see defaultClosePermission). */
  closePermission?: ClosePermission;
  mfaRequired?: boolean;
  /** With mfaRequired: an e-mailed code is enough. */
  mfaAllowEmail?: boolean;
}

interface SignedTokenClaims {
  sub: string;
  ws: string;
  role: ActorRole;
  jti: string;
  iat: number;
  exp: number;
  /** When the person actually signed in (epoch seconds); kept when the session is renewed. */
  signedInAt?: number;
  /** Passed the second sign-in step. */
  mfa?: boolean;
}

export interface AuthorizedActorContext {
  userId: string;
  email: string;
  fullName: string;
  workspaceId: string;
  role: ActorRole;
  permissions: readonly Permission[];
  isAuthenticatedCookie: boolean;
}

interface LocalAuthState {
  /** Empty string when no usable secret is configured in production: sessions fail closed. */
  signingSecret: string;
  /** Cookie-less requests may act as the demo owner (local dev and tests only). */
  allowAnonymousDemoContext: boolean;
  workspaces: AuthWorkspaceSummary[];
  users: InternalUserRecord[];
  memberships: InternalMembershipRecord[];
  auditEvents: AuditEventRecord[];
  camaCertifications: CamaSec405CertificationRecord[];
  closeRequests: FiscalCloseRequest[];
  failedAttempts: Map<string, number[]>;
  /** Keyed by `${userId}:${kind}`. */
  pendingMfa: Map<string, PendingMfa>;
}

const globalAuthRef = globalThis as typeof globalThis & {
  __nairabooksAuthState?: LocalAuthState;
};

function hashPasswordScrypt(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `$scrypt$n=16384,r=8,p=1$${salt}$${derived}`;
}

function verifyPasswordScrypt(password: string, storedPhc: string): boolean {
  const parts = storedPhc.split("$");
  if (parts.length !== 5 || parts[1] !== "scrypt") {
    return false;
  }
  const salt = parts[3];
  const expectedHex = parts[4];
  if (!salt || !expectedHex) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = scryptSync(password, salt, expectedBuf.length, { N: 16384, r: 8, p: 1 });
  return expectedBuf.length === actualBuf.length && timingSafeEqual(expectedBuf, actualBuf);
}

function sanitizeAuditPayload(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditPayload(item));
  }
  if (value !== null && typeof value === "object") {
    const sortedKeys = Object.keys(value as Record<string, unknown>).sort();
    const out: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeAuditPayload((value as Record<string, unknown>)[k]);
      }
    }
    return out;
  }
  return value;
}

function computePayloadHash(payload: unknown): string {
  const sanitized = sanitizeAuditPayload(payload);
  return createHash("sha256").update(JSON.stringify(sanitized)).digest("hex");
}

function computeEventHash(parts: {
  previousHash: string;
  workspaceId: string;
  actorUserId: string;
  actorRole: ActorRole;
  action: string;
  entityType: string;
  entityId: string;
  payloadHash: string;
  occurredAt: string;
}): string {
  const material = [
    parts.previousHash,
    parts.workspaceId,
    parts.actorUserId,
    parts.actorRole,
    parts.action,
    parts.entityType,
    parts.entityId,
    parts.payloadHash,
    parts.occurredAt,
  ].join("|");
  return createHash("sha256").update(material).digest("hex");
}

function appendImmutableEvent(
  state: LocalAuthState,
  input: {
    workspaceId: string;
    actorUserId: string;
    actorRole: ActorRole;
    action: string;
    entityType: string;
    entityId: string;
    payload: unknown;
    occurredAt?: string;
  },
): AuditEventRecord {
  const wsEvents = state.auditEvents.filter((e) => e.workspaceId === input.workspaceId);
  const lastEvent = wsEvents[wsEvents.length - 1];
  const prevHash = lastEvent ? lastEvent.eventHash : GENESIS_HASH;
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const payloadHash = computePayloadHash(input.payload);
  const eventHash = computeEventHash({
    previousHash: prevHash,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    payloadHash,
    occurredAt,
  });
  const record: AuditEventRecord = Object.freeze({
    id: randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    payloadHash,
    previousHash: prevHash,
    eventHash,
    occurredAt,
  });
  state.auditEvents.push(record);
  // Seed events are written while the state is being built; later events are persisted.
  if (globalAuthRef.__nairabooksAuthState === state) {
    savePersistedAuthState(state);
  }
  return record;
}


interface PersistedAuthData {
  users: InternalUserRecord[];
  workspaces: AuthWorkspaceSummary[];
  memberships: InternalMembershipRecord[];
  auditEvents: AuditEventRecord[];
  camaCertifications: CamaSec405CertificationRecord[];
  closeRequests?: FiscalCloseRequest[];
  demoUserFactors?: Record<string, DemoUserFactors>;
}

function loadPersistedAuthState(baseline: LocalAuthState, demoEnabled: boolean): void {
  try {
    const data = readDocument<Partial<PersistedAuthData>>(AUTH_DOCUMENT_KEY);
    if (!data) {
      return;
    }
    if (Array.isArray(data.users)) {
      for (const u of data.users) {
        // Demo accounts always come from the current seed (or not at all), never from disk,
        // so a stale file cannot revive them or their old password hashes.
        if (DEMO_USER_IDS.has(u.id)) {
          continue;
        }
        const existingIdx = baseline.users.findIndex(
          (ex) => ex.id === u.id || ex.email.toLowerCase() === u.email.toLowerCase(),
        );
        if (existingIdx >= 0) {
          baseline.users[existingIdx] = u;
        } else {
          baseline.users.push(u);
        }
      }
    }
    if (Array.isArray(data.workspaces)) {
      for (const w of data.workspaces) {
        if (!baseline.workspaces.some((ex) => ex.id === w.id)) {
          baseline.workspaces.push(w);
        }
      }
    }
    if (Array.isArray(data.memberships)) {
      for (const m of data.memberships) {
        if (!demoEnabled && DEMO_USER_IDS.has(m.userId)) {
          continue;
        }
        const existingIdx = baseline.memberships.findIndex(
          (ex) => ex.workspaceId === m.workspaceId && ex.userId === m.userId,
        );
        if (existingIdx >= 0) {
          baseline.memberships[existingIdx] = m;
        } else {
          baseline.memberships.push(m);
        }
      }
    }
    if (Array.isArray(data.auditEvents)) {
      for (const e of data.auditEvents) {
        if (e.workspaceId !== PRIMARY_WORKSPACE_ID && !baseline.auditEvents.some((ex) => ex.id === e.id)) {
          baseline.auditEvents.push(e);
        }
      }
    }
    if (data.demoUserFactors && typeof data.demoUserFactors === "object") {
      for (const user of baseline.users) {
        const f = data.demoUserFactors[user.id];
        if (DEMO_USER_IDS.has(user.id) && f) {
          user.totpSecret = f.totpSecret ?? null;
          user.recoveryCodeHashes = Array.isArray(f.recoveryCodeHashes) ? f.recoveryCodeHashes : [];
          user.passkeys = Array.isArray(f.passkeys) ? f.passkeys : [];
        }
      }
    }
    if (Array.isArray(data.closeRequests)) {
      baseline.closeRequests = data.closeRequests.filter((r) => typeof r?.periodId === "string");
    }
    if (Array.isArray(data.camaCertifications)) {
      for (const c of data.camaCertifications) {
        if (c.workspaceId !== PRIMARY_WORKSPACE_ID && !baseline.camaCertifications.some((ex) => ex.id === c.id)) {
          baseline.camaCertifications.push(c);
        }
      }
    }
  } catch {
    // Non-fatal if parsing fails; preserve baseline
  }
}

function savePersistedAuthState(state: LocalAuthState): void {
  const data: PersistedAuthData = {
    // Demo accounts are re-seeded from config on every boot; never store their hashes.
    users: state.users.filter((u) => !DEMO_USER_IDS.has(u.id)),
    workspaces: state.workspaces,
    memberships: state.memberships,
    auditEvents: state.auditEvents.filter((e) => e.workspaceId !== PRIMARY_WORKSPACE_ID),
    camaCertifications: state.camaCertifications.filter((c) => c.workspaceId !== PRIMARY_WORKSPACE_ID),
    closeRequests: state.closeRequests,
    demoUserFactors: Object.fromEntries(
      state.users
        .filter((u) => DEMO_USER_IDS.has(u.id) && hasAnyFactor(u))
        .map((u) => [u.id, { totpSecret: u.totpSecret ?? null, recoveryCodeHashes: u.recoveryCodeHashes ?? [], passkeys: u.passkeys ?? [] }]),
    ),
  };
  writeDocument(AUTH_DOCUMENT_KEY, data);
}

export function resetLocalAuthStateForTesting(): void {
  delete globalAuthRef.__nairabooksAuthState;
}

export function getLocalAuthState(): LocalAuthState {
  if (globalAuthRef.__nairabooksAuthState) {
    // State kept across a dev reload may predate newer fields.
    globalAuthRef.__nairabooksAuthState.closeRequests ??= [];
    globalAuthRef.__nairabooksAuthState.pendingMfa ??= new Map();
    return globalAuthRef.__nairabooksAuthState;
  }

  const config = resolveAuthRuntimeConfig();
  // Demo accounts exist only when a demo password is available (always in dev/test,
  // opt-in via NAIRABOOKS_DEMO_PASSWORD in production).
  const demoPasswordPhc = config.demoPassword ? hashPasswordScrypt(config.demoPassword) : null;

  const state: LocalAuthState = {
    signingSecret: config.sessionSecret ?? "",
    allowAnonymousDemoContext: config.allowAnonymousDemoContext,
    workspaces: [
      {
        id: PRIMARY_WORKSPACE_ID,
        legalName: "Lagos Trading & Hospitality Ltd",
        rcNumber: "RC 1482910",
        baseCurrency: "NGN",
      },
      {
        id: SECONDARY_WORKSPACE_ID,
        legalName: "Abuja Clinic & Pharmacy Ltd",
        rcNumber: "RC 2094418",
        baseCurrency: "NGN",
      },
    ],
    users: demoPasswordPhc === null ? [] : [
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001",
        email: "owner@lagostrading.ng",
        fullName: "Adaeze Nwosu",
        passwordPhc: demoPasswordPhc,
        frcRegNumber: null,
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0002",
        email: "cfo@lagostrading.ng",
        fullName: "Tunde Bakare FCA",
        passwordPhc: demoPasswordPhc,
        frcRegNumber: "FRC/2026/000991",
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0003",
        email: "clerk@lagostrading.ng",
        fullName: "Amina Ibrahim",
        passwordPhc: demoPasswordPhc,
        frcRegNumber: null,
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0004",
        email: "cashier@lagostrading.ng",
        fullName: "Seyi Ogunleye",
        passwordPhc: demoPasswordPhc,
        frcRegNumber: null,
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0005",
        email: "auditor@icanaudit.ng",
        fullName: "Ngozi Eze FCA",
        passwordPhc: demoPasswordPhc,
        frcRegNumber: "FRC/2026/000412",
      },
    ],
    memberships: demoPasswordPhc === null ? [] : [
      {
        workspaceId: PRIMARY_WORKSPACE_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001",
        role: "OWNER_MANAGING_DIRECTOR",
        isActive: true,
      },
      {
        workspaceId: SECONDARY_WORKSPACE_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001",
        role: "OWNER_MANAGING_DIRECTOR",
        isActive: true,
      },
      {
        workspaceId: PRIMARY_WORKSPACE_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0002",
        role: "CHARTERED_ACCOUNTANT_CFO",
        isActive: true,
      },
      {
        workspaceId: PRIMARY_WORKSPACE_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0003",
        role: "BOOKKEEPER",
        isActive: true,
      },
      {
        workspaceId: PRIMARY_WORKSPACE_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0004",
        role: "BRANCH_OUTLET_CASHIER",
        isActive: true,
      },
      {
        workspaceId: PRIMARY_WORKSPACE_ID,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0005",
        role: "EXTERNAL_AUDITOR_READONLY",
        isActive: true,
      },
    ],
    auditEvents: [],
    camaCertifications: [],
    closeRequests: [],
    failedAttempts: new Map(),
    pendingMfa: new Map(),
  };

  if (demoPasswordPhc !== null) {
    appendImmutableEvent(state, {
      workspaceId: PRIMARY_WORKSPACE_ID,
      actorUserId: DEMO_OWNER_USER_ID,
      actorRole: "OWNER_MANAGING_DIRECTOR",
      action: "WORKSPACE_INITIALIZED",
      entityType: "Workspace",
      entityId: PRIMARY_WORKSPACE_ID,
      payload: { legalName: "Lagos Trading & Hospitality Ltd", compliance: "CAMA_2020_FRCN" },
      occurredAt: "2026-01-01T08:00:00.000Z",
    });
  }

  loadPersistedAuthState(state, demoPasswordPhc !== null);
  globalAuthRef.__nairabooksAuthState = state;
  return state;
}

function signToken(claims: SignedTokenClaims, secret: string): string {
  if (!secret) {
    throw new Error("Session signing secret is not configured.");
  }
  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const sigB64 = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

/** Stay signed in for this long after last using the app. */
const SESSION_IDLE_SECONDS = 14 * 24 * 60 * 60;
/** Sign in again at least this often, however active the session is. */
const SESSION_MAX_SECONDS = 90 * 24 * 60 * 60;
/** Renew at most once an hour, so ordinary page loads don't each set a cookie. */
const SESSION_RENEW_AFTER_SECONDS = 60 * 60;

const signInTime = (claims: SignedTokenClaims): number => claims.signedInAt ?? claims.iat;

/** Sign a session token and its cookie. `signedInAt` is passed on when renewing or switching company. */
function issueSession(
  state: LocalAuthState,
  session: Pick<SignedTokenClaims, "sub" | "ws" | "role" | "mfa" | "signedInAt">,
): string {
  const now = Math.floor(Date.now() / 1000);
  const signedInAt = session.signedInAt ?? now;
  const exp = Math.min(now + SESSION_IDLE_SECONDS, signedInAt + SESSION_MAX_SECONDS);
  const token = signToken(
    {
      sub: session.sub,
      ws: session.ws,
      role: session.role,
      jti: randomUUID(),
      iat: now,
      exp,
      signedInAt,
      ...(session.mfa ? { mfa: true } : {}),
    },
    state.signingSecret,
  );
  return formatSessionCookieHeader(token, exp - now);
}

/** Valid claims for a session that is still current (not from before a password reset). */
function verifySession(token: string, state: LocalAuthState): SignedTokenClaims | null {
  const claims = verifyToken(token, state.signingSecret);
  if (!claims) return null;
  const changedAt = state.users.find((u) => u.id === claims.sub)?.passwordChangedAt ?? 0;
  return signInTime(claims) >= changedAt ? claims : null;
}

function verifyToken(token: string, secret: string): SignedTokenClaims | null {
  if (!secret) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const payloadB64 = parts[0];
  const sigB64 = parts[1];
  if (!payloadB64 || !sigB64) {
    return null;
  }
  const expectedSig = createHmac("sha256", secret).update(payloadB64).digest("base64url");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  const actualBuf = Buffer.from(sigB64, "utf8");
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as SignedTokenClaims;
    if (typeof parsed.exp !== "number" || Date.now() >= parsed.exp * 1000) {
      return null;
    }
    if (!parsed.sub || !parsed.ws || !ROLE_PERMISSIONS[parsed.role]) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractSessionToken(request: NextRequest | Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  if ("cookies" in request && typeof request.cookies?.get === "function") {
    const fromNext = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (fromNext) {
      return fromNext;
    }
  }
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) {
    return null;
  }
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${SESSION_COOKIE_NAME}=`)) {
      return decodeURIComponent(trimmed.slice(SESSION_COOKIE_NAME.length + 1));
    }
  }
  return null;
}

export function formatSessionCookieHeader(token: string, maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
}

export function formatClearSessionCookieHeader(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

function buildSessionPayload(
  state: LocalAuthState,
  user: InternalUserRecord,
  workspace: AuthWorkspaceSummary,
  role: ActorRole,
): AuthSessionPayload {
  const availableWorkspaces: WorkspaceMembershipSummary[] = state.memberships
    .filter((m) => m.userId === user.id && m.isActive)
    .map((m) => {
      const ws = state.workspaces.find((w) => w.id === m.workspaceId);
      return ws
        ? {
            id: ws.id,
            legalName: ws.legalName,
            rcNumber: ws.rcNumber,
            role: m.role,
          }
        : null;
    })
    .filter((item): item is WorkspaceMembershipSummary => item !== null);

  const userSummary: AuthUserSummary = {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role,
    designation: role,
    frcRegNumber: user.frcRegNumber,
  };

  return {
    authenticated: true,
    user: userSummary,
    workspace,
    availableWorkspaces,
    permissions: ROLE_PERMISSIONS[role],
  };
}

function authError(
  __typename: AuthSecurityError["__typename"],
  code: string,
  message: string,
): AuthSecurityError {
  return { __typename, code, message };
}

function validationErr(message: string, field: string | null = null): ValidationError {
  return { __typename: "ValidationError", code: "VALIDATION_ERROR", message, field };
}

/** Returned instead of a session when production has no usable NAIRABOOKS_SESSION_SECRET. */
function sessionSecretUnavailable(): { status: 503; body: AuthSecurityError } {
  return {
    status: 503,
    body: authError(
      "AuthenticationError",
      "SESSION_SECRET_NOT_CONFIGURED",
      "Sign-in is unavailable: the server session secret is not configured.",
    ),
  };
}

/** The seeded demo owner, used for cookie-less requests in local dev and tests only. */
function anonymousDemoOwner(state: LocalAuthState): InternalUserRecord | null {
  if (!state.allowAnonymousDemoContext) {
    return null;
  }
  return state.users.find((u) => u.id === DEMO_OWNER_USER_ID) ?? null;
}

export async function authorizeApiRequest(
  request?: NextRequest | Request,
  requiredPermission?: Permission,
): Promise<
  | { ok: true; ctx: AuthorizedActorContext }
  | { ok: false; status: number; body: AuthSecurityError | CrossTenantAccessError }
> {
  const state = getLocalAuthState();
  const rawToken = request ? extractSessionToken(request) : null;

  if (rawToken) {
    const claims = verifySession(rawToken, state);
    if (!claims) {
      return {
        ok: false,
        status: 401,
        body: authError(
          "AuthenticationError",
          "AUTHENTICATION_ERROR",
          "Invalid or expired session token.",
        ),
      };
    }

    const headerWorkspace = request?.headers.get("x-workspace-id")?.trim();
    if (headerWorkspace && headerWorkspace !== claims.ws) {
      return {
        ok: false,
        status: 403,
        body: {
          __typename: "CrossTenantAccessError",
          code: "CROSS_TENANT_ACCESS_DENIED",
          message:
            "SEC-REQ-01: X-Workspace-Id header cannot override authenticated session workspace.",
        },
      };
    }

    const membership = state.memberships.find(
      (m) => m.userId === claims.sub && m.workspaceId === claims.ws && m.isActive,
    );
    const user = state.users.find((u) => u.id === claims.sub);
    if (!membership || !user) {
      return {
        ok: false,
        status: 401,
        body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Account session is no longer active."),
      };
    }

    if (membership.mfaRequired && !claims.mfa) {
      return {
        ok: false,
        status: 401,
        body: authError(
          "AuthenticationError",
          "MFA_REQUIRED",
          "Your company now requires a second sign-in step. Sign out and sign in again with your code or passkey.",
        ),
      };
    }

    const permissions = ROLE_PERMISSIONS[membership.role];
    if (requiredPermission && !permissions.includes(requiredPermission)) {
      return {
        ok: false,
        status: 403,
        body: authError(
          "AuthorizationError",
          "AUTHORIZATION_ERROR",
          `Role '${membership.role}' lacks permission '${requiredPermission}'.`,
        ),
      };
    }

    return {
      ok: true,
      ctx: {
        userId: user.id,
        email: user.email,
        fullName: user.fullName,
        workspaceId: membership.workspaceId,
        role: membership.role,
        permissions,
        isAuthenticatedCookie: true,
      },
    };
  }

  // Unauthenticated request: fail-closed when strict auth is requested or cookie header missing on protected auth endpoints
  if (request?.headers.get("x-require-auth") === "1") {
    return {
      ok: false,
      status: 401,
      body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Authentication cookie required."),
    };
  }

  // Backward-compatible local demo context for existing Slices 1-6 BFF workflow calls.
  // Local dev and tests only: production always requires a session cookie.
  const defaultOwner = anonymousDemoOwner(state);
  if (!defaultOwner) {
    return {
      ok: false,
      status: 401,
      body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Authentication cookie required."),
    };
  }
  const defaultRole: ActorRole = "OWNER_MANAGING_DIRECTOR";
  const permissions = ROLE_PERMISSIONS[defaultRole];
  if (requiredPermission && !permissions.includes(requiredPermission)) {
    return {
      ok: false,
      status: 403,
      body: authError("AuthorizationError", "AUTHORIZATION_ERROR", "Permission denied."),
    };
  }

  return {
    ok: true,
    ctx: {
      userId: defaultOwner.id,
      email: defaultOwner.email,
      fullName: defaultOwner.fullName,
      workspaceId: PRIMARY_WORKSPACE_ID,
      role: defaultRole,
      permissions,
      isAuthenticatedCookie: false,
    },
  };
}

function hasStrongFactor(user: InternalUserRecord): boolean {
  return Boolean(user.totpSecret) || (user.passkeys?.length ?? 0) > 0;
}

function hasAnyFactor(user: InternalUserRecord): boolean {
  return hasStrongFactor(user) || (user.recoveryCodeHashes?.length ?? 0) > 0;
}

function pendingKey(userId: string, kind: PendingMfa["kind"]): string {
  return `${userId}:${kind}`;
}

function takePending(state: LocalAuthState, userId: string, kind: PendingMfa["kind"]): PendingMfa | null {
  const key = pendingKey(userId, kind);
  const pending = state.pendingMfa.get(key);
  if (!pending) return null;
  if (pending.expiresAt < Date.now()) {
    state.pendingMfa.delete(key);
    return null;
  }
  return pending;
}

/** What this person can use for the second step at sign-in. */
function signInMethods(user: InternalUserRecord, membership: InternalMembershipRecord): MfaMethod[] {
  const methods: MfaMethod[] = [];
  if (user.totpSecret) methods.push("totp");
  if ((user.passkeys?.length ?? 0) > 0) methods.push("passkey");
  if (membership.mfaRequired && membership.mfaAllowEmail && isEmailDeliveryAvailable()) methods.push("email");
  if ((user.recoveryCodeHashes?.length ?? 0) > 0) methods.push("recovery");
  return methods;
}

function mfaChallenge(
  code: MfaChallenge["code"],
  message: string,
  methods: MfaMethod[],
  setup?: { secret: string; email: string },
): { status: 401; body: MfaChallenge } {
  return {
    status: 401,
    body: {
      __typename: "MfaChallenge",
      code,
      message,
      methods,
      ...(setup ? { setupSecret: setup.secret, setupUri: totpUri(setup.secret, setup.email) } : {}),
    },
  };
}

/** Gives a user ten fresh recovery codes (replacing any old ones) and returns them once. */
function issueRecoveryCodes(user: InternalUserRecord): string[] {
  const { codes, hashes } = newRecoveryCodes();
  user.recoveryCodeHashes = hashes;
  return codes;
}

function storedPasskeyCredential(p: StoredPasskey) {
  return { id: p.id, publicKey: fromBase64Url(p.publicKey), counter: p.counter, transports: p.transports };
}

type SecondStepResult =
  | { status: 401; body: MfaChallenge }
  | { verified: boolean; recoveryCodes?: string[]; method?: MfaMethod };

/**
 * The second sign-in step. People who have set up an authenticator app or passkey are always
 * asked for it; people whose company requires a step but who have none set one up here (or,
 * when the company allows it, get a code by e-mail).
 */
async function checkSecondStep(
  state: LocalAuthState,
  user: InternalUserRecord,
  membership: InternalMembershipRecord,
  obj: Record<string, unknown>,
  origin: string,
): Promise<SecondStepResult> {
  const required = membership.mfaRequired === true;
  const methods = signInMethods(user, membership);
  const otp = typeof obj.otp === "string" ? obj.otp.replace(/\s/g, "") : "";
  const recoveryCode = typeof obj.recoveryCode === "string" ? obj.recoveryCode.trim() : "";
  const emailCode = typeof obj.emailCode === "string" ? obj.emailCode.replace(/\s/g, "") : "";
  const passkey = obj.passkey && typeof obj.passkey === "object" ? (obj.passkey as AuthenticationResponseJSON) : null;
  const passkeyRegistration =
    obj.passkeyRegistration && typeof obj.passkeyRegistration === "object"
      ? (obj.passkeyRegistration as RegistrationResponseJSON)
      : null;
  const wrong = (message: string, setup?: { secret: string; email: string }) =>
    mfaChallenge("INVALID_MFA_CODE", message, methods, setup);

  if (!hasStrongFactor(user) && !required) return { verified: false };

  // Answers that work for anyone who has the matching factor.
  if (otp && user.totpSecret) {
    return verifyTotp(user.totpSecret, otp)
      ? { verified: true, method: "totp" }
      : wrong("That code is wrong or has expired. Enter the current 6-digit code.");
  }
  if (recoveryCode && (user.recoveryCodeHashes?.length ?? 0) > 0) {
    const idx = matchRecoveryCode(recoveryCode, user.recoveryCodeHashes!);
    if (idx < 0) return wrong("That recovery code is wrong or was already used.");
    user.recoveryCodeHashes!.splice(idx, 1);
    savePersistedAuthState(state);
    return { verified: true, method: "recovery" };
  }
  if (passkey && (user.passkeys?.length ?? 0) > 0) {
    const pending = takePending(state, user.id, "passkey-signin");
    const stored = user.passkeys!.find((p) => p.id === passkey.id);
    if (!pending || !stored) return wrong("That passkey isn't registered to this account, or the request expired. Try again.");
    state.pendingMfa.delete(pendingKey(user.id, "passkey-signin"));
    try {
      const rp = relyingParty(origin);
      const result = await verifyAuthenticationResponse({
        response: passkey,
        expectedChallenge: pending.value,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        credential: storedPasskeyCredential(stored),
        requireUserVerification: false,
      });
      if (!result.verified) return wrong("The passkey check failed. Try again.");
      stored.counter = result.authenticationInfo.newCounter;
      savePersistedAuthState(state);
      return { verified: true, method: "passkey" };
    } catch {
      return wrong("The passkey check failed. Try again.");
    }
  }
  if (emailCode && methods.includes("email")) {
    const pending = takePending(state, user.id, "email-code");
    if (!pending) return wrong("That code has expired. Ask for a new one.");
    pending.attempts += 1;
    if (!emailCodeMatches(user.id, emailCode, pending.value)) {
      if (pending.attempts >= EMAIL_CODE_MAX_ATTEMPTS) state.pendingMfa.delete(pendingKey(user.id, "email-code"));
      return wrong("That e-mailed code is wrong. Check the latest e-mail and try again.");
    }
    state.pendingMfa.delete(pendingKey(user.id, "email-code"));
    return { verified: true, method: "email" };
  }

  if (hasStrongFactor(user)) {
    return mfaChallenge("MFA_REQUIRED", "Confirm it's you: enter your authenticator code or use your passkey.", methods);
  }

  // Required but nothing set up yet: set up an authenticator app or a passkey now.
  const setupSecret = typeof obj.mfaSetupSecret === "string" ? obj.mfaSetupSecret.trim() : "";
  if (setupSecret && otp) {
    let ok = false;
    try {
      ok = verifyTotp(setupSecret, otp);
    } catch {
      ok = false;
    }
    if (!ok) {
      return wrong("That code doesn't match. Check the key in your app and enter the current 6-digit code.", {
        secret: setupSecret,
        email: user.email,
      });
    }
    user.totpSecret = setupSecret;
    const recoveryCodes = issueRecoveryCodes(user);
    savePersistedAuthState(state);
    return { verified: true, recoveryCodes, method: "totp" };
  }
  if (passkeyRegistration) {
    const added = await addPasskey(state, user, passkeyRegistration, origin, "Passkey");
    if (!added.ok) return wrong(added.message);
    const recoveryCodes = issueRecoveryCodes(user);
    savePersistedAuthState(state);
    return { verified: true, recoveryCodes, method: "passkey" };
  }
  if (methods.includes("email")) {
    return mfaChallenge(
      "MFA_REQUIRED",
      "Your company requires a second step. Get a code by e-mail (you can add an authenticator app or passkey in Settings → Security later).",
      methods,
    );
  }
  return mfaChallenge(
    "MFA_SETUP_REQUIRED",
    "Your company requires a second sign-in step. Scan the QR code with an authenticator app (or type the key) and enter the 6-digit code it shows, or use a passkey instead.",
    [],
    { secret: newTotpSecret(), email: user.email },
  );
}

async function addPasskey(
  state: LocalAuthState,
  user: InternalUserRecord,
  response: RegistrationResponseJSON,
  origin: string,
  name: string,
): Promise<{ ok: true; passkey: StoredPasskey } | { ok: false; message: string }> {
  const pending = takePending(state, user.id, "passkey-register");
  if (!pending) return { ok: false, message: "The passkey request expired. Try again." };
  state.pendingMfa.delete(pendingKey(user.id, "passkey-register"));
  try {
    const rp = relyingParty(origin);
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: pending.value,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: false,
    });
    if (!result.verified) return { ok: false, message: "The passkey couldn't be verified. Try again." };
    const cred = result.registrationInfo.credential;
    if ((user.passkeys ?? []).some((p) => p.id === cred.id)) {
      return { ok: false, message: "That passkey is already registered." };
    }
    const passkey: StoredPasskey = {
      id: cred.id,
      publicKey: toBase64Url(cred.publicKey),
      counter: cred.counter,
      ...(cred.transports ? { transports: [...cred.transports] } : {}),
      name: name.trim().slice(0, 60) || "Passkey",
      createdAt: new Date().toISOString(),
    };
    user.passkeys = [...(user.passkeys ?? []), passkey];
    return { ok: true, passkey };
  } catch (err) {
    return { ok: false, message: `The passkey couldn't be verified: ${err instanceof Error ? err.message : "unknown error"}.` };
  }
}

type PasswordStepResult =
  | { ok: true; state: LocalAuthState; user: InternalUserRecord; membership: InternalMembershipRecord }
  | { ok: false; status: number; body: AuthSecurityError | ValidationError };

function recordFailure(state: LocalAuthState, email: string): void {
  const now = Date.now();
  const recent = (state.failedAttempts.get(email) ?? []).filter((ts) => now - ts < 60_000);
  recent.push(now);
  state.failedAttempts.set(email, recent);
}

/** E-mail + password check shared by sign-in and the pre-sign-in second-step requests. */
function checkPasswordStep(obj: Record<string, unknown>): PasswordStepResult {
  const email = typeof obj.email === "string" ? obj.email.trim().toLowerCase() : "";
  const password = typeof obj.password === "string" ? obj.password : "";
  const requestedWs = typeof obj.workspaceId === "string" ? obj.workspaceId.trim() : null;
  if (!email || !password) {
    return { ok: false, status: 400, body: validationErr("Email and password are required.", "email") };
  }

  const state = getLocalAuthState();
  const now = Date.now();
  const recentFailures = (state.failedAttempts.get(email) ?? []).filter((ts) => now - ts < 60_000);
  if (recentFailures.length >= 5) {
    state.failedAttempts.set(email, recentFailures);
    return {
      ok: false,
      status: 429,
      body: authError(
        "RateLimitExceededError",
        "RATE_LIMIT_EXCEEDED",
        "Too many failed sign-in attempts. Please wait 60 seconds and retry.",
      ),
    };
  }

  const user = state.users.find((u) => u.email.toLowerCase() === email);
  if (!user || !verifyPasswordScrypt(password, user.passwordPhc)) {
    recordFailure(state, email);
    return {
      ok: false,
      status: 401,
      body: authError("AuthenticationError", "INVALID_CREDENTIALS", "Invalid email or password."),
    };
  }

  const membership = state.memberships.find(
    (m) => m.userId === user.id && m.isActive && (requestedWs ? m.workspaceId === requestedWs : true),
  );
  if (!membership) {
    return {
      ok: false,
      status: 403,
      body: authError("AuthorizationError", "AUTHORIZATION_ERROR", "No active workspace membership found."),
    };
  }
  return { ok: true, state, user, membership };
}

function parseJsonObject(rawJsonText: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(rawJsonText);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function loginWithCredentialsViaBff(
  rawJsonText: string,
  origin = "http://localhost:3000",
): Promise<{
  status: number;
  body: (AuthSessionPayload & { recoveryCodes?: string[] }) | AuthSecurityError | ValidationError | MfaChallenge;
  setCookie?: string;
}> {
  if (!getLocalAuthState().signingSecret) {
    return sessionSecretUnavailable();
  }
  const obj = parseJsonObject(rawJsonText);
  if (!obj) {
    return { status: 400, body: validationErr("Request body must be a JSON object.", "body") };
  }
  const checked = checkPasswordStep(obj);
  if (!checked.ok) return { status: checked.status, body: checked.body };
  const { state, user, membership } = checked;
  const email = user.email.toLowerCase();

  // Failed codes count toward the same limit as failed passwords, so codes can't be guessed.
  const mfa = await checkSecondStep(state, user, membership, obj, origin);
  if ("status" in mfa) {
    if (mfa.body.code === "INVALID_MFA_CODE") recordFailure(state, email);
    return mfa;
  }
  state.failedAttempts.delete(email);

  const workspace = state.workspaces.find((w) => w.id === membership.workspaceId)!;
  const setCookie = issueSession(state, {
    sub: user.id,
    ws: workspace.id,
    role: membership.role,
    mfa: mfa.verified,
  });

  appendImmutableEvent(state, {
    workspaceId: workspace.id,
    actorUserId: user.id,
    actorRole: membership.role,
    action: "AUTH_LOGIN_SUCCESS",
    entityType: "Session",
    entityId: user.id,
    payload: { email: user.email, role: membership.role, ...(mfa.method ? { secondStep: mfa.method } : {}) },
  });

  return {
    status: 200,
    body: {
      ...buildSessionPayload(state, user, workspace, membership.role),
      ...(mfa.recoveryCodes ? { recoveryCodes: mfa.recoveryCodes } : {}),
    },
    setCookie,
  };
}

/**
 * Second-step requests made after the password is entered but before sign-in completes:
 * passkey options (to sign in or to set one up) and e-mailed codes. Each re-checks the password.
 */
export async function startSignInSecondStepViaBff(
  rawJsonText: string,
  origin: string,
): Promise<{
  status: number;
  body:
    | { options: PublicKeyCredentialRequestOptionsJSON | PublicKeyCredentialCreationOptionsJSON }
    | { sent: true; message: string }
    | AuthSecurityError
    | ValidationError;
}> {
  const obj = parseJsonObject(rawJsonText);
  if (!obj) return { status: 400, body: validationErr("Request body must be a JSON object.", "body") };
  const checked = checkPasswordStep(obj);
  if (!checked.ok) return { status: checked.status, body: checked.body };
  const { state, user, membership } = checked;
  const action = typeof obj.action === "string" ? obj.action : "";

  if (action === "passkey-signin") {
    if (!user.passkeys?.length) {
      return { status: 400, body: validationErr("This account has no passkey. Use your code instead.", "action") };
    }
    const options = await generateAuthenticationOptions({
      rpID: relyingParty(origin).rpID,
      allowCredentials: user.passkeys.map((p) => ({ id: p.id, ...(p.transports ? { transports: p.transports } : {}) })),
      userVerification: "preferred",
    });
    state.pendingMfa.set(pendingKey(user.id, "passkey-signin"), {
      kind: "passkey-signin",
      value: options.challenge,
      expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
      attempts: 0,
    });
    return { status: 200, body: { options } };
  }

  if (action === "passkey-setup") {
    if (hasStrongFactor(user) || !membership.mfaRequired) {
      return {
        status: 403,
        body: authError("AuthorizationError", "AUTHORIZATION_ERROR", "Add passkeys from Settings → Security after you sign in."),
      };
    }
    return { status: 200, body: { options: await passkeyRegistrationOptions(state, user, origin) } };
  }

  if (action === "email-code") {
    if (!signInMethods(user, membership).includes("email")) {
      return {
        status: 403,
        body: authError(
          "AuthorizationError",
          "AUTHORIZATION_ERROR",
          "E-mailed codes aren't allowed for this account. Use your authenticator app or passkey.",
        ),
      };
    }
    const previous = takePending(state, user.id, "email-code");
    if (previous?.sentAt && Date.now() - previous.sentAt < EMAIL_CODE_RESEND_MS) {
      return {
        status: 429,
        body: authError("RateLimitExceededError", "RATE_LIMIT_EXCEEDED", "A code was just sent. Wait 30 seconds before asking for another."),
      };
    }
    const { code, hash } = newEmailCode(user.id);
    const sent = await sendEmail({
      to: user.email,
      subject: `Your NairaBooks sign-in code: ${code}`,
      text: `Your NairaBooks sign-in code is ${code}. It expires in 10 minutes. If you didn't try to sign in, change your password.`,
      html: simpleEmailHtml({
        heading: "Your sign-in code",
        paragraphs: [
          `Your NairaBooks sign-in code is ${code}.`,
          "It expires in 10 minutes. If you didn't try to sign in, change your password.",
        ],
      }),
    });
    if (!sent.ok) {
      return { status: 502, body: authError("AuthenticationError", "EMAIL_FAILED", `The code couldn't be e-mailed: ${sent.error}`) };
    }
    state.pendingMfa.set(pendingKey(user.id, "email-code"), {
      kind: "email-code",
      value: hash,
      expiresAt: Date.now() + EMAIL_CODE_TTL_MS,
      attempts: 0,
      sentAt: Date.now(),
    });
    return { status: 200, body: { sent: true, message: `We e-mailed a 6-digit code to ${user.email}. It expires in 10 minutes.` } };
  }

  return { status: 400, body: validationErr("action must be passkey-signin, passkey-setup or email-code.", "action") };
}

async function passkeyRegistrationOptions(
  state: LocalAuthState,
  user: InternalUserRecord,
  origin: string,
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const rp = relyingParty(origin);
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: user.email,
    userDisplayName: user.fullName,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: (user.passkeys ?? []).map((p) => ({ id: p.id, ...(p.transports ? { transports: p.transports } : {}) })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
  });
  state.pendingMfa.set(pendingKey(user.id, "passkey-register"), {
    kind: "passkey-register",
    value: options.challenge,
    expiresAt: Date.now() + PASSKEY_CHALLENGE_TTL_MS,
    attempts: 0,
  });
  return options;
}

type MfaManageResult = {
  status: number;
  body: Record<string, unknown> | AuthSecurityError | ValidationError;
};

function mfaStatusOf(state: LocalAuthState, user: InternalUserRecord, workspaceId: string): MfaStatus {
  const membership = state.memberships.find((m) => m.userId === user.id && m.workspaceId === workspaceId);
  return {
    email: user.email,
    authenticatorApp: Boolean(user.totpSecret),
    passkeys: (user.passkeys ?? []).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt })),
    recoveryCodesLeft: user.recoveryCodeHashes?.length ?? 0,
    required: membership?.mfaRequired === true,
    allowEmail: membership?.mfaAllowEmail === true,
  };
}

/** Whether a membership of this user still needs a strong factor (so the last one can't be removed). */
function needsStrongFactor(state: LocalAuthState, userId: string): boolean {
  return state.memberships.some((m) => m.userId === userId && m.isActive && m.mfaRequired && !m.mfaAllowEmail);
}

/**
 * A signed-in person managing their own second step (Settings → Security). Removing a
 * factor or replacing recovery codes needs the current password.
 */
export async function manageOwnMfaViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  origin: string,
): Promise<MfaManageResult> {
  const state = getLocalAuthState();
  const user = state.users.find((u) => u.id === ctx.userId);
  if (!user) return { status: 401, body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Sign in first.") };
  const obj = parseJsonObject(rawJsonText) ?? {};
  const action = typeof obj.action === "string" ? obj.action : "status";
  const status = () => mfaStatusOf(state, user, ctx.workspaceId);
  const audit = (event: string, payload: Record<string, unknown> = {}) =>
    appendImmutableEvent(state, {
      workspaceId: ctx.workspaceId,
      actorUserId: user.id,
      actorRole: ctx.role,
      action: event,
      entityType: "UserSecurity",
      entityId: user.id,
      payload: { email: user.email, ...payload },
    });
  const passwordOk = () => typeof obj.password === "string" && verifyPasswordScrypt(obj.password, user.passwordPhc);
  const wrongPassword = (): MfaManageResult => {
    recordFailure(state, user.email.toLowerCase());
    return { status: 403, body: authError("AuthorizationError", "INVALID_CREDENTIALS", "Your current password is wrong.") };
  };
  // Recovery codes come with the first factor; adding another keeps the existing codes.
  const firstFactorCodes = () =>
    hasStrongFactor(user) && !user.recoveryCodeHashes?.length ? issueRecoveryCodes(user) : undefined;

  switch (action) {
    case "status":
      return { status: 200, body: { ...status() } };

    case "totp-start": {
      if (user.totpSecret) {
        return { status: 409, body: validationErr("An authenticator app is already set up. Remove it first to switch phones.", "action") };
      }
      const secret = newTotpSecret();
      state.pendingMfa.set(pendingKey(user.id, "totp-setup"), {
        kind: "totp-setup",
        value: secret,
        expiresAt: Date.now() + 15 * 60_000,
        attempts: 0,
      });
      return { status: 200, body: { setupSecret: secret, setupUri: totpUri(secret, user.email) } };
    }

    case "totp-confirm": {
      const pending = takePending(state, user.id, "totp-setup");
      const code = typeof obj.otp === "string" ? obj.otp.replace(/\s/g, "") : "";
      if (!pending) return { status: 400, body: validationErr("The setup expired. Start again.", "otp") };
      if (!verifyTotp(pending.value, code)) {
        return { status: 400, body: validationErr("That code doesn't match. Enter the current 6-digit code from the app.", "otp") };
      }
      state.pendingMfa.delete(pendingKey(user.id, "totp-setup"));
      user.totpSecret = pending.value;
      const recoveryCodes = firstFactorCodes();
      audit("MFA_AUTHENTICATOR_ADDED");
      savePersistedAuthState(state);
      return { status: 200, body: { ...status(), ...(recoveryCodes ? { recoveryCodes } : {}) } };
    }

    case "passkey-start":
      return { status: 200, body: { options: await passkeyRegistrationOptions(state, user, origin) } };

    case "passkey-finish": {
      const response = obj.response && typeof obj.response === "object" ? (obj.response as RegistrationResponseJSON) : null;
      if (!response) return { status: 400, body: validationErr("Passkey response is missing.", "response") };
      const added = await addPasskey(state, user, response, origin, typeof obj.name === "string" ? obj.name : "Passkey");
      if (!added.ok) return { status: 400, body: validationErr(added.message, "response") };
      const recoveryCodes = firstFactorCodes();
      audit("MFA_PASSKEY_ADDED", { passkeyName: added.passkey.name });
      savePersistedAuthState(state);
      return { status: 200, body: { ...status(), ...(recoveryCodes ? { recoveryCodes } : {}) } };
    }

    case "remove-totp":
    case "remove-passkey": {
      if (!passwordOk()) return wrongPassword();
      const passkeyId = typeof obj.passkeyId === "string" ? obj.passkeyId : "";
      if (action === "remove-passkey" && !(user.passkeys ?? []).some((p) => p.id === passkeyId)) {
        return { status: 404, body: validationErr("No such passkey.", "passkeyId") };
      }
      const remainingStrong =
        (action === "remove-totp" ? 0 : user.totpSecret ? 1 : 0) +
        (user.passkeys ?? []).filter((p) => action === "remove-totp" || p.id !== passkeyId).length;
      if (remainingStrong === 0 && needsStrongFactor(state, user.id)) {
        return {
          status: 409,
          body: validationErr(
            "Your company requires an authenticator app or passkey. Add another one before removing this one.",
            "action",
          ),
        };
      }
      if (action === "remove-totp") user.totpSecret = null;
      else user.passkeys = (user.passkeys ?? []).filter((p) => p.id !== passkeyId);
      if (!hasStrongFactor(user)) user.recoveryCodeHashes = [];
      audit(action === "remove-totp" ? "MFA_AUTHENTICATOR_REMOVED" : "MFA_PASSKEY_REMOVED");
      savePersistedAuthState(state);
      return { status: 200, body: { ...status() } };
    }

    case "recovery-regenerate": {
      if (!passwordOk()) return wrongPassword();
      if (!hasStrongFactor(user)) {
        return { status: 409, body: validationErr("Set up an authenticator app or passkey first.", "action") };
      }
      const recoveryCodes = issueRecoveryCodes(user);
      audit("MFA_RECOVERY_CODES_REPLACED");
      savePersistedAuthState(state);
      return { status: 200, body: { ...status(), recoveryCodes } };
    }

    default:
      return { status: 400, body: validationErr("Unknown action.", "action") };
  }
}

/**
 * Lost phone or security key: someone who manages members clears another member's
 * authenticator app, passkeys and recovery codes. They set it up again at next sign-in.
 */
export function resetMemberMfaViaBff(ctx: AuthorizedActorContext, rawJsonText: string): MfaManageResult {
  const state = getLocalAuthState();
  const obj = parseJsonObject(rawJsonText) ?? {};
  const email = typeof obj.email === "string" ? obj.email.trim().toLowerCase() : "";
  const user = state.users.find((u) => u.email.toLowerCase() === email);
  const membership = user && state.memberships.find((m) => m.userId === user.id && m.workspaceId === ctx.workspaceId);
  if (!user || !membership) {
    return { status: 404, body: validationErr("No member with that e-mail in this company.", "email") };
  }
  if (user.id === ctx.userId) {
    return {
      status: 403,
      body: authError(
        "AuthorizationError",
        "AUTHORIZATION_ERROR",
        "You can't reset your own sign-in security. Ask another Owner, or use a recovery code.",
      ),
    };
  }
  const had = { authenticatorApp: Boolean(user.totpSecret), passkeys: user.passkeys?.length ?? 0 };
  user.totpSecret = null;
  user.passkeys = [];
  user.recoveryCodeHashes = [];
  for (const kind of ["passkey-signin", "passkey-register", "email-code", "totp-setup"] as const) {
    state.pendingMfa.delete(pendingKey(user.id, kind));
  }
  appendImmutableEvent(state, {
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "MFA_RESET_BY_ADMIN",
    entityType: "UserSecurity",
    entityId: user.id,
    payload: { email: user.email, ...had },
  });
  savePersistedAuthState(state);
  return { status: 200, body: { email: user.email, reset: true } };
}

export function getSessionFromRequestViaBff(request: NextRequest | Request): {
  status: number;
  body: AuthSessionPayload | AuthSecurityError;
  /** Renewed cookie: every page asks for the session, so using the app keeps people signed in. */
  setCookie?: string;
} {
  const state = getLocalAuthState();
  const rawToken = extractSessionToken(request);
  if (!rawToken) {
    // Allow initial UI hydration with demo Owner view ONLY when no tampered cookie is supplied and strict flag not set
    if (request.headers.get("x-require-auth") === "1") {
      return {
        status: 401,
        body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "No active session."),
      };
    }
    const defaultUser = anonymousDemoOwner(state);
    const defaultWs = state.workspaces.find((w) => w.id === PRIMARY_WORKSPACE_ID);
    if (!defaultUser || !defaultWs) {
      return {
        status: 401,
        body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "No active session."),
      };
    }
    return {
      status: 200,
      body: buildSessionPayload(state, defaultUser, defaultWs, "OWNER_MANAGING_DIRECTOR"),
    };
  }

  const claims = verifySession(rawToken, state);
  if (!claims) {
    return {
      status: 401,
      body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Invalid or expired session cookie."),
    };
  }

  const user = state.users.find((u) => u.id === claims.sub);
  const membership = state.memberships.find(
    (m) => m.userId === claims.sub && m.workspaceId === claims.ws && m.isActive,
  );
  const workspace = state.workspaces.find((w) => w.id === claims.ws);
  if (!user || !membership || !workspace) {
    return {
      status: 401,
      body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Session membership inactive."),
    };
  }
  if (membership.mfaRequired && !claims.mfa) {
    return {
      status: 401,
      body: authError("AuthenticationError", "MFA_REQUIRED", "Sign in again with your code or passkey."),
    };
  }

  const now = Math.floor(Date.now() / 1000);
  const renewable =
    now - claims.iat >= SESSION_RENEW_AFTER_SECONDS && request.headers.get("authorization") === null;
  return {
    status: 200,
    body: buildSessionPayload(state, user, workspace, membership.role),
    ...(renewable
      ? {
          setCookie: issueSession(state, {
            sub: user.id,
            ws: workspace.id,
            role: membership.role,
            mfa: claims.mfa,
            signedInAt: signInTime(claims),
          }),
        }
      : {}),
  };
}

export function switchWorkspaceViaBff(
  request: NextRequest | Request,
  rawJsonText: string,
): {
  status: number;
  body: AuthSessionPayload | AuthSecurityError | ValidationError;
  setCookie?: string;
} {
  const state = getLocalAuthState();
  const rawToken = extractSessionToken(request);
  if (!rawToken) {
    return {
      status: 401,
      body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Sign in required to switch workspaces."),
    };
  }
  const claims = verifySession(rawToken, state);
  if (!claims) {
    return {
      status: 401,
      body: authError("AuthenticationError", "AUTHENTICATION_ERROR", "Invalid or expired session."),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON payload.", "body") };
  }
  const workspaceId =
    parsed !== null && typeof parsed === "object" && "workspaceId" in parsed
      ? String((parsed as { workspaceId: unknown }).workspaceId ?? "").trim()
      : "";
  if (!workspaceId) {
    return { status: 400, body: validationErr("workspaceId is required.", "workspaceId") };
  }

  const targetMembership = state.memberships.find(
    (m) => m.userId === claims.sub && m.workspaceId === workspaceId && m.isActive,
  );
  const targetWorkspace = state.workspaces.find((w) => w.id === workspaceId);
  const user = state.users.find((u) => u.id === claims.sub);
  if (!targetMembership || !targetWorkspace || !user) {
    return {
      status: 403,
      body: authError(
        "AuthorizationError",
        "AUTHORIZATION_ERROR",
        "User does not hold an active membership in target workspace.",
      ),
    };
  }

  if (targetMembership.mfaRequired && !claims.mfa) {
    return {
      status: 403,
      body: authError(
        "AuthorizationError",
        "MFA_REQUIRED",
        `${targetWorkspace.legalName} requires a second sign-in step. Sign out, then sign in to it with your code or passkey.`,
      ),
    };
  }

  const setCookie = issueSession(state, {
    sub: user.id,
    ws: targetWorkspace.id,
    role: targetMembership.role,
    mfa: claims.mfa,
    signedInAt: signInTime(claims),
  });

  appendImmutableEvent(state, {
    workspaceId: targetWorkspace.id,
    actorUserId: user.id,
    actorRole: targetMembership.role,
    action: "AUTH_WORKSPACE_SWITCHED",
    entityType: "Workspace",
    entityId: targetWorkspace.id,
    payload: { previousWorkspaceId: claims.ws, nextWorkspaceId: targetWorkspace.id },
  });

  return {
    status: 200,
    body: buildSessionPayload(state, user, targetWorkspace, targetMembership.role),
    setCookie,
  };
}

/** The close right a role has when none was set: Owner / CFO sign off, Bookkeeper proposes. */
export function defaultClosePermission(role: ActorRole): ClosePermission {
  if (role === "OWNER_MANAGING_DIRECTOR" || role === "CHARTERED_ACCOUNTANT_CFO") return "ALLOWED";
  if (role === "BOOKKEEPER") return "PROPOSE";
  return "VIEW";
}

function closePermissionOf(m: InternalMembershipRecord): ClosePermission {
  // Only roles that may close can hold the right, whatever was stored.
  if (!ROLE_PERMISSIONS[m.role].includes("LEDGER_PERIOD_CLOSE") && m.closePermission === "ALLOWED") return "PROPOSE";
  if (m.role === "EXTERNAL_AUDITOR_READONLY") return "VIEW";
  return m.closePermission ?? defaultClosePermission(m.role);
}

/** A member's payment approval limit and close right (anonymous demo owner: no limit, may close). */
export function memberControls(
  workspaceId: string,
  userId: string,
): { approvalLimitNgn: number | null; closePermission: ClosePermission } {
  const m = getLocalAuthState().memberships.find((x) => x.workspaceId === workspaceId && x.userId === userId);
  if (!m) return { approvalLimitNgn: null, closePermission: "ALLOWED" };
  return { approvalLimitNgn: m.approvalLimitNgn ?? null, closePermission: closePermissionOf(m) };
}

function toMemberRecord(state: LocalAuthState, m: InternalMembershipRecord): WorkspaceMemberRecord | null {
  const user = state.users.find((u) => u.id === m.userId);
  if (!user) return null;
  return {
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    role: m.role,
    frcRegNumber: user.frcRegNumber,
    isActive: m.isActive,
    approvalLimitNgn: m.approvalLimitNgn ?? null,
    closePermission: closePermissionOf(m),
    mfaRequired: m.mfaRequired === true,
    mfaAllowEmail: m.mfaAllowEmail === true,
    mfaEnrolled: hasStrongFactor(user),
  };
}

export function listWorkspaceMembersViaBff(workspaceId: string): WorkspaceMemberRecord[] {
  const state = getLocalAuthState();
  return state.memberships
    .filter((m) => m.workspaceId === workspaceId)
    .map((m) => toMemberRecord(state, m))
    .filter((m): m is WorkspaceMemberRecord => m !== null);
}

const CLOSE_PERMISSIONS: readonly ClosePermission[] = ["ALLOWED", "PROPOSE", "VIEW"];

export function assignWorkspaceMemberViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
): {
  status: number;
  body:
    | (WorkspaceMemberRecord & { readonly temporaryPassword?: string })
    | ValidationError
    | AuthSecurityError;
  /** True when the person gained access (new, reactivated or a new role): worth an e-mail. */
  notify?: boolean;
} {
  if (!ctx.permissions.includes("MEMBERS_MANAGE")) {
    return {
      status: 403,
      body: authError(
        "AuthorizationError",
        "AUTHORIZATION_ERROR",
        "Only Workspace Owners can invite or change member roles.",
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON payload.", "body") };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { status: 400, body: validationErr("Request body must be a JSON object.", "body") };
  }

  const obj = parsed as Record<string, unknown>;
  const email = typeof obj.email === "string" ? obj.email.trim().toLowerCase() : "";
  const fullName = typeof obj.fullName === "string" ? obj.fullName.trim() : "";
  const role = typeof obj.role === "string" ? (obj.role as ActorRole) : null;
  const frcRegNumber =
    typeof obj.frcRegNumber === "string" && obj.frcRegNumber.trim()
      ? obj.frcRegNumber.trim()
      : null;
  const isActive = obj.isActive === undefined ? true : obj.isActive === true;
  const hasLimit = "approvalLimitNgn" in obj;
  const limit = obj.approvalLimitNgn;
  const closePermission = typeof obj.closePermission === "string" ? (obj.closePermission as ClosePermission) : undefined;
  const mfaRequired = typeof obj.mfaRequired === "boolean" ? obj.mfaRequired : undefined;
  const mfaAllowEmail = typeof obj.mfaAllowEmail === "boolean" ? obj.mfaAllowEmail : undefined;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: 400, body: validationErr("Valid member email is required.", "email") };
  }
  if (!fullName) {
    return { status: 400, body: validationErr("Member full name is required.", "fullName") };
  }
  if (!role || !ROLE_PERMISSIONS[role]) {
    return { status: 400, body: validationErr("Valid RBAC ActorRole is required.", "role") };
  }
  if (hasLimit && limit !== null && (typeof limit !== "number" || !Number.isFinite(limit) || limit < 0)) {
    return { status: 400, body: validationErr("Approval limit must be an amount of ₦0 or more, or null for no limit.", "approvalLimitNgn") };
  }
  if (closePermission !== undefined && !CLOSE_PERMISSIONS.includes(closePermission)) {
    return { status: 400, body: validationErr("closePermission must be ALLOWED, PROPOSE or VIEW.", "closePermission") };
  }
  // Auditor independence and segregation of duties (same rules as the Team User page).
  if (role === "EXTERNAL_AUDITOR_READONLY" && ((typeof limit === "number" && limit > 0) || (closePermission && closePermission !== "VIEW"))) {
    return { status: 400, body: validationErr("An external auditor can't approve payments or sign off a close.", "role") };
  }
  if (closePermission === "ALLOWED" && !ROLE_PERMISSIONS[role].includes("LEDGER_PERIOD_CLOSE")) {
    return { status: 400, body: validationErr("Only an Owner / MD or CFO can sign off a period close.", "closePermission") };
  }

  const state = getLocalAuthState();
  let user = state.users.find((u) => u.email.toLowerCase() === email);
  const existingMembership = user
    ? state.memberships.find((m) => m.workspaceId === ctx.workspaceId && m.userId === user!.id)
    : undefined;

  // Someone must always be able to run the company and manage its members.
  const staysOwner = isActive && role === "OWNER_MANAGING_DIRECTOR";
  const wasActiveOwner = existingMembership?.isActive && existingMembership.role === "OWNER_MANAGING_DIRECTOR";
  const otherActiveOwner = state.memberships.some(
    (m) => m.workspaceId === ctx.workspaceId && m.isActive && m.role === "OWNER_MANAGING_DIRECTOR" && m !== existingMembership,
  );
  if (wasActiveOwner && !staysOwner && !otherActiveOwner) {
    return {
      status: 400,
      body: validationErr("This is the only active Owner / MD: add another owner before changing this person's role or status.", "role"),
    };
  }
  if (existingMembership && user?.id === ctx.userId && !isActive) {
    return { status: 400, body: validationErr("You can't deactivate your own access.", "isActive") };
  }
  if (!user && !isActive) {
    return { status: 400, body: validationErr("There is no member with that e-mail to deactivate.", "email") };
  }

  // New members get a random one-time password, shown once to the inviter to hand over privately.
  let temporaryPassword: string | undefined;
  if (!user) {
    temporaryPassword = randomBytes(12).toString("base64url");
    user = {
      id: randomUUID(),
      email,
      fullName,
      passwordPhc: hashPasswordScrypt(temporaryPassword),
      frcRegNumber,
    };
    state.users.push(user);
  } else if (frcRegNumber) {
    user.frcRegNumber = frcRegNumber;
  }

  const notify = !existingMembership || (isActive && (!existingMembership.isActive || existingMembership.role !== role));
  let membership = existingMembership;
  if (membership) {
    membership.role = role;
    membership.isActive = isActive;
  } else {
    membership = { workspaceId: ctx.workspaceId, userId: user.id, role, isActive };
    state.memberships.push(membership);
  }
  if (hasLimit) membership.approvalLimitNgn = typeof limit === "number" ? limit : null;
  if (closePermission !== undefined) membership.closePermission = closePermission;
  if (mfaRequired !== undefined) membership.mfaRequired = mfaRequired;
  if (mfaAllowEmail !== undefined) membership.mfaAllowEmail = mfaAllowEmail;

  appendImmutableEvent(state, {
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: isActive ? "WORKSPACE_MEMBER_ASSIGNED" : "WORKSPACE_MEMBER_DEACTIVATED",
    entityType: "WorkspaceMember",
    entityId: user.id,
    payload: {
      email: user.email,
      assignedRole: role,
      approvalLimitNgn: membership.approvalLimitNgn ?? null,
      closePermission: closePermissionOf(membership),
      mfaRequired: membership.mfaRequired === true,
      mfaAllowEmail: membership.mfaAllowEmail === true,
    },
  });

  savePersistedAuthState(state);

  return {
    status: existingMembership ? 200 : 201,
    body: {
      ...toMemberRecord(state, membership)!,
      ...(temporaryPassword ? { temporaryPassword } : {}),
    },
    notify,
  };
}

const ROLE_LABELS: Readonly<Record<ActorRole, string>> = {
  OWNER_MANAGING_DIRECTOR: "Owner / Managing Director",
  CHARTERED_ACCOUNTANT_CFO: "Accountant / CFO",
  BOOKKEEPER: "Bookkeeper",
  BRANCH_OUTLET_CASHIER: "Cashier",
  EXTERNAL_AUDITOR_READONLY: "External Auditor (read only)",
};

/**
 * Invite or re-assign a member and email them. A new person gets a link to choose their own
 * password (valid 7 days) instead of a one-time password. When email cannot be sent, the
 * one-time password is returned for the owner to pass on privately, as before.
 */
export async function inviteWorkspaceMemberViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  requestOrigin?: string,
): Promise<ReturnType<typeof assignWorkspaceMemberViaBff> & { emailSent?: boolean; emailError?: string }> {
  const result = assignWorkspaceMemberViaBff(ctx, rawJsonText);
  if (result.status >= 300 || !("userId" in result.body) || !result.notify) return result;
  if (!isEmailDeliveryAvailable()) return { ...result, emailSent: false };

  const member = result.body;
  const state = getLocalAuthState();
  const company = state.workspaces.find((w) => w.id === ctx.workspaceId)?.legalName ?? "your company";
  const base = appBaseUrl(requestOrigin);
  const role = ROLE_LABELS[member.role] ?? member.role;
  const isNewUser = Boolean(member.temporaryPassword);
  const link = isNewUser
    ? `${base}/reset-password?invite=1&token=${encodeURIComponent(issuePasswordToken(member.userId, "invite"))}`
    : `${base}/login`;
  const sent = await sendEmail({
    to: member.email,
    subject: `${ctx.fullName} added you to ${company} on NairaBooks`,
    replyTo: ctx.email,
    text: isNewUser
      ? `Hello ${member.fullName},

${ctx.fullName} has invited you to ${company} on NairaBooks as ${role}.

Choose your password within 7 days to get started:

${link}

You will then sign in with ${member.email}.`
      : `Hello ${member.fullName},

${ctx.fullName} has given you access to ${company} on NairaBooks as ${role}.

Sign in with your usual password and switch to ${company} in Settings:

${link}`,
    html: simpleEmailHtml({
      heading: `You're invited to ${company}`,
      paragraphs: [
        `Hello ${member.fullName},`,
        isNewUser
          ? `${ctx.fullName} has invited you to ${company} on NairaBooks as ${role}. Choose your password within 7 days to get started. You will sign in with ${member.email}.`
          : `${ctx.fullName} has given you access to ${company} on NairaBooks as ${role}. Sign in with your usual password and switch to ${company} in Settings.`,
      ],
      button: { label: isNewUser ? "Choose your password" : "Sign in", url: link },
    }),
  });
  if (!sent.ok) return { ...result, emailSent: false, emailError: sent.error };

  // The emailed link replaces the one-time password; it is never shown to the inviter.
  const { temporaryPassword: _hidden, ...withoutPassword } = member;
  return { status: result.status, body: withoutPassword, emailSent: true };
}

export function recordAuditTrailForMutation(input: {
  workspaceId: string;
  actorUserId: string;
  actorRole: ActorRole;
  action: string;
  entityType: string;
  entityId: string;
  payload: unknown;
}): AuditEventRecord {
  return appendImmutableEvent(getLocalAuthState(), input);
}

export function listAuditEventsViaBff(workspaceId: string, first = 50): AuditEventRecord[] {
  const safeLimit = Math.max(1, Math.min(200, first));
  return getLocalAuthState()
    .auditEvents.filter((e) => e.workspaceId === workspaceId)
    .slice(-safeLimit)
    .reverse();
}

export function verifyAuditChainViaBff(workspaceId: string): AuditChainVerification {
  const events = getLocalAuthState().auditEvents.filter((e) => e.workspaceId === workspaceId);
  let expectedPrev = GENESIS_HASH;
  for (const evt of events) {
    if (evt.previousHash !== expectedPrev) {
      return {
        isValid: false,
        verifiedCount: 0,
        latestEventHash: evt.eventHash,
        brokenAtEventId: evt.id,
      };
    }
    const recomputed = computeEventHash({
      previousHash: evt.previousHash,
      workspaceId: evt.workspaceId,
      actorUserId: evt.actorUserId,
      actorRole: evt.actorRole,
      action: evt.action,
      entityType: evt.entityType,
      entityId: evt.entityId,
      payloadHash: evt.payloadHash,
      occurredAt: evt.occurredAt,
    });
    if (recomputed !== evt.eventHash) {
      return {
        isValid: false,
        verifiedCount: 0,
        latestEventHash: evt.eventHash,
        brokenAtEventId: evt.id,
      };
    }
    expectedPrev = evt.eventHash;
  }
  const tailEvent = events[events.length - 1];
  return {
    isValid: true,
    verifiedCount: events.length,
    latestEventHash: tailEvent ? tailEvent.eventHash : null,
    brokenAtEventId: null,
  };
}

export function listCamaCertificationsViaBff(
  workspaceId: string,
): CamaSec405CertificationRecord[] {
  return getLocalAuthState().camaCertifications.filter(
    (c) => c.workspaceId === workspaceId,
  );
}

export async function certifyCamaSec405ViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
): Promise<{
  status: number;
  body:
    | { period: Awaited<ReturnType<typeof certifyPeriodCamaInLocalLedger>>["period"]; certification: CamaSec405CertificationRecord }
    | SegregationOfDutiesError
    | AuthSecurityError
    | ValidationError;
}> {
  if (!ctx.permissions.includes("AUDIT_CAMA_CERTIFY")) {
    return {
      status: 403,
      body: authError(
        "AuthorizationError",
        "AUTHORIZATION_ERROR",
        `Role '${ctx.role}' cannot execute CAMA 2020 Section 405 statutory certification.`,
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON payload.", "body") };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { status: 400, body: validationErr("Request body must be a JSON object.", "body") };
  }

  const obj = parsed as Record<string, unknown>;
  const periodId = typeof obj.periodId === "string" ? obj.periodId.trim() : "";
  const preparedByUserId =
    typeof obj.preparedByUserId === "string" ? obj.preparedByUserId.trim() : "";
  const certifierFrcNumber =
    typeof obj.certifierFrcNumber === "string" ? obj.certifierFrcNumber.trim() : "";
  const certifierDesignationRaw =
    typeof obj.certifierDesignation === "string" ? obj.certifierDesignation.trim() : "";
  const professionalBodyNumber =
    typeof obj.professionalBodyNumber === "string" ? obj.professionalBodyNumber.trim() : "";
  const accepted = obj.camaDeclarationAccepted === true;

  if (!periodId) {
    return { status: 400, body: validationErr("periodId is required.", "periodId") };
  }
  if (!preparedByUserId) {
    return {
      status: 400,
      body: validationErr("preparedByUserId is required for Segregation of Duties.", "preparedByUserId"),
    };
  }
  if (!certifierFrcNumber.startsWith("FRC/")) {
    return {
      status: 400,
      body: validationErr(
        "Valid Financial Reporting Council registration number (e.g. FRC/2026/000991) is required.",
        "certifierFrcNumber",
      ),
    };
  }
  if (
    certifierDesignationRaw !== "OWNER_MANAGING_DIRECTOR" &&
    certifierDesignationRaw !== "CHARTERED_ACCOUNTANT_CFO"
  ) {
    return {
      status: 400,
      body: validationErr(
        "certifierDesignation must be OWNER_MANAGING_DIRECTOR or CHARTERED_ACCOUNTANT_CFO.",
        "certifierDesignation",
      ),
    };
  }
  if (!professionalBodyNumber) {
    return {
      status: 400,
      body: validationErr("ICAN/ANAN membership number is required.", "professionalBodyNumber"),
    };
  }
  if (!accepted) {
    return {
      status: 400,
      body: validationErr(
        "CAMA 2020 Section 405 statutory truth-and-fairness declaration must be accepted.",
        "camaDeclarationAccepted",
      ),
    };
  }

  if (preparedByUserId === ctx.userId) {
    return {
      status: 403,
      body: {
        __typename: "SegregationOfDutiesError",
        code: "SEGREGATION_OF_DUTIES_VIOLATION",
        message:
          "Segregation of Duties violated: the preparer of the period financial statements cannot self-certify under CAMA Sec 405.",
        requiredRole: "CHARTERED_ACCOUNTANT_CFO",
      },
    };
  }

  try {
    const label = `${certifierDesignationRaw} (${certifierFrcNumber})`;
    const { period, snapshotHash } = await certifyPeriodCamaInLocalLedger(
      periodId,
      label,
      ctx.workspaceId,
    );
    const certRecord: CamaSec405CertificationRecord = Object.freeze({
      id: randomUUID(),
      workspaceId: ctx.workspaceId,
      periodId: period.id,
      periodLabel: period.label,
      financialStatementsHash: snapshotHash,
      preparedByUserId,
      certifiedByUserId: ctx.userId,
      certifierDesignation: certifierDesignationRaw,
      certifierFrcNumber,
      professionalBodyNumber,
      camaDeclarationAccepted: true,
      certifiedAt: new Date().toISOString(),
    });

    const state = getLocalAuthState();
    state.camaCertifications.push(certRecord);

    appendImmutableEvent(state, {
      workspaceId: ctx.workspaceId,
      actorUserId: ctx.userId,
      actorRole: ctx.role,
      action: "CAMA_SEC405_CERTIFICATION",
      entityType: "FiscalPeriod",
      entityId: period.id,
      payload: {
        periodLabel: period.label,
        financialStatementsHash: snapshotHash,
        preparedByUserId,
        certifiedByUserId: ctx.userId,
        certifierFrcNumber,
      },
    });

    return {
      status: 201,
      body: {
        period,
        certification: certRecord,
      },
    };
  } catch (err) {
    return {
      status: 400,
      body: validationErr(
        err instanceof Error ? err.message : "Failed to certify fiscal period.",
        "periodId",
      ),
    };
  }
}

export function listCloseRequestsViaBff(workspaceId: string): FiscalCloseRequest[] {
  return getLocalAuthState().closeRequests.filter((r) => r.workspaceId === workspaceId);
}

/**
 * Two-person control applies when someone other than the actor could take part in the close
 * (an active member who may sign off or propose it). A sole owner closes alone, and the audit
 * trail records that no second person was available.
 */
function secondPersonAvailable(state: LocalAuthState, workspaceId: string, actorUserId: string): boolean {
  return state.memberships.some(
    (m) => m.workspaceId === workspaceId && m.isActive && m.userId !== actorUserId && closePermissionOf(m) !== "VIEW",
  );
}

/** What this member may do with a year-end close, for the Financial years card. */
export function closeRightsViaBff(ctx: AuthorizedActorContext): {
  closePermission: ClosePermission;
  twoPersonRequired: boolean;
  userId: string;
} {
  const state = getLocalAuthState();
  return {
    closePermission: memberControls(ctx.workspaceId, ctx.userId).closePermission,
    twoPersonRequired: secondPersonAvailable(state, ctx.workspaceId, ctx.userId),
    userId: ctx.userId,
  };
}

/**
 * Year-end close or reopen of a fiscal year, written to the audit trail.
 * Body: `{ "periodId": string, "action": "request-close" | "cancel-request" | "close" | "reopen" }`.
 * A member who may propose asks for the close; a different member who may sign off approves it
 * with "close". Reopening needs the sign-off right.
 */
export async function changeFiscalYearStatusViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
): Promise<{
  status: number;
  body: FiscalYearChangeResult | AuthSecurityError | ValidationError | MutationError | SegregationOfDutiesError | { request: FiscalCloseRequest | null };
}> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON payload.", "body") };
  }
  const obj = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const periodId = typeof obj.periodId === "string" ? obj.periodId : "";
  const action = obj.action;
  if (!periodId) return { status: 400, body: validationErr("periodId is required.", "periodId") };
  if (action !== "close" && action !== "reopen" && action !== "request-close" && action !== "cancel-request") {
    return { status: 400, body: validationErr("action must be 'request-close', 'cancel-request', 'close' or 'reopen'.", "action") };
  }

  const state = getLocalAuthState();
  const right = memberControls(ctx.workspaceId, ctx.userId).closePermission;
  const pending = state.closeRequests.find((r) => r.workspaceId === ctx.workspaceId && r.periodId === periodId);

  if (action === "request-close" || action === "cancel-request") {
    if (right === "VIEW") {
      return { status: 403, body: authError("AuthorizationError", "AUTHORIZATION_ERROR", "Your role can only view the year-end close.") };
    }
    if (action === "cancel-request") {
      if (!pending) return { status: 200, body: { request: null } };
      if (pending.requestedByUserId !== ctx.userId && right !== "ALLOWED") {
        return { status: 403, body: authError("AuthorizationError", "AUTHORIZATION_ERROR", "Only the person who asked, or someone who signs off the close, can withdraw the request.") };
      }
      state.closeRequests = state.closeRequests.filter((r) => r !== pending);
      appendImmutableEvent(state, {
        workspaceId: ctx.workspaceId, actorUserId: ctx.userId, actorRole: ctx.role,
        action: "FISCAL_YEAR_CLOSE_REQUEST_WITHDRAWN", entityType: "FiscalPeriod", entityId: periodId,
        payload: { requestedByUserId: pending.requestedByUserId },
      });
      savePersistedAuthState(state);
      return { status: 200, body: { request: null } };
    }
    if (pending) return { status: 200, body: { request: pending } };
    const period = (await fetchFiscalPeriods(ctx.workspaceId)).find((p) => p.id === periodId);
    if (!period || period.status !== "OPEN") {
      return { status: 400, body: validationErr("Only an open financial year can be put forward for closing.", "periodId") };
    }
    const request: FiscalCloseRequest = {
      workspaceId: ctx.workspaceId,
      periodId,
      requestedByUserId: ctx.userId,
      requestedByName: ctx.fullName,
      requestedAt: new Date().toISOString(),
    };
    state.closeRequests.push(request);
    appendImmutableEvent(state, {
      workspaceId: ctx.workspaceId, actorUserId: ctx.userId, actorRole: ctx.role,
      action: "FISCAL_YEAR_CLOSE_REQUESTED", entityType: "FiscalPeriod", entityId: periodId,
      payload: { periodLabel: period.label },
    });
    savePersistedAuthState(state);
    return { status: 201, body: { request } };
  }

  if (!ctx.permissions.includes("LEDGER_PERIOD_CLOSE") || right !== "ALLOWED") {
    return {
      status: 403,
      body: authError(
        "AuthorizationError",
        "AUTHORIZATION_ERROR",
        "Only an Owner or CFO with close sign-off can close or reopen a financial year.",
      ),
    };
  }

  let secondApproverOf: string | null = null;
  if (action === "close") {
    const needsSecond = secondPersonAvailable(state, ctx.workspaceId, ctx.userId);
    if (needsSecond) {
      if (!pending) {
        return {
          status: 409,
          body: validationErr(
            "Two-person control: someone else must first ask for this year to be closed (Request close), then you approve it.",
            "periodId",
          ),
        };
      }
      if (pending.requestedByUserId === ctx.userId) {
        return {
          status: 403,
          body: {
            __typename: "SegregationOfDutiesError",
            code: "SEGREGATION_OF_DUTIES_VIOLATION",
            message: "You asked for this close, so a different person must approve it.",
            requiredRole: "CHARTERED_ACCOUNTANT_CFO",
          },
        };
      }
      secondApproverOf = pending.requestedByUserId;
    } else if (pending && pending.requestedByUserId !== ctx.userId) {
      secondApproverOf = pending.requestedByUserId;
    }
  }

  const result =
    action === "close"
      ? await closeFiscalYearInLocalLedger(periodId, ctx.workspaceId)
      : await reopenFiscalYearInLocalLedger(periodId, ctx.workspaceId);
  if (result.status !== 200 || !("period" in result.body)) {
    return result;
  }
  if (action === "close") {
    state.closeRequests = state.closeRequests.filter((r) => !(r.workspaceId === ctx.workspaceId && r.periodId === periodId));
  }
  appendImmutableEvent(state, {
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: action === "close" ? "FISCAL_YEAR_CLOSED" : "FISCAL_YEAR_REOPENED",
    entityType: "FiscalPeriod",
    entityId: result.body.period.id,
    payload: {
      periodLabel: result.body.period.label,
      netProfitNgn: result.body.netProfitNgn,
      nextPeriodLabel: result.body.nextPeriod?.label ?? null,
      ...(action === "close" ? { requestedByUserId: secondApproverOf, twoPersonControl: secondApproverOf !== null } : {}),
    },
  });
  savePersistedAuthState(state);
  return result;
}

/** Anonymous (demo) security dashboard data; `null` when there is no demo context to show. */
export async function fetchSecurityWorkspaceInitialData(): Promise<SecurityWorkspaceInitialData | null> {
  const state = getLocalAuthState();
  const owner = anonymousDemoOwner(state);
  const primaryWs = state.workspaces.find((w) => w.id === PRIMARY_WORKSPACE_ID);
  if (!owner || !primaryWs) {
    return null;
  }
  const periods = await fetchFiscalPeriods();
  return {
    session: buildSessionPayload(state, owner, primaryWs, "OWNER_MANAGING_DIRECTOR"),
    members: listWorkspaceMembersViaBff(PRIMARY_WORKSPACE_ID),
    periods,
    auditEvents: listAuditEventsViaBff(PRIMARY_WORKSPACE_ID, 50),
    chainVerification: verifyAuditChainViaBff(PRIMARY_WORKSPACE_ID),
    camaCertifications: listCamaCertificationsViaBff(PRIMARY_WORKSPACE_ID),
  };
}

export function getOptionalSessionFromToken(rawToken?: string): AuthSessionPayload | null {
  if (!rawToken) {
    return null;
  }
  const state = getLocalAuthState();
  const claims = verifySession(rawToken, state);
  if (!claims) {
    return null;
  }
  const user = state.users.find((u) => u.id === claims.sub);
  const membership = state.memberships.find(
    (m) => m.userId === claims.sub && m.workspaceId === claims.ws && m.isActive,
  );
  const workspace = state.workspaces.find((w) => w.id === claims.ws);
  if (!user || !membership || !workspace) {
    return null;
  }
  return buildSessionPayload(state, user, workspace, membership.role);
}

export function registerWorkspaceAccountViaBff(rawJsonText: string): {
  status: number;
  body: AuthSessionPayload | ValidationError | AuthSecurityError;
  setCookie?: string;
} {
  if (!getLocalAuthState().signingSecret) {
    return sessionSecretUnavailable();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON registration payload.", "body") };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { status: 400, body: validationErr("Request body must be a JSON object.", "body") };
  }

  const obj = parsed as Record<string, unknown>;
  const fullName = typeof obj.fullName === "string" ? obj.fullName.trim() : "";
  const email = typeof obj.email === "string" ? obj.email.trim().toLowerCase() : "";
  const password = typeof obj.password === "string" ? obj.password : "";
  const workspaceName =
    typeof obj.workspaceName === "string" ? obj.workspaceName.trim() : "";
  const rcNumber =
    typeof obj.rcNumber === "string" && obj.rcNumber.trim()
      ? obj.rcNumber.trim()
      : "RC PENDING";
  const businessType =
    typeof obj.businessType === "string" && obj.businessType.trim()
      ? obj.businessType.trim()
      : "RETAIL_ECOMMERCE";
  const legalStructure =
    typeof obj.legalStructure === "string" && obj.legalStructure.trim()
      ? obj.legalStructure.trim()
      : "LIMITED_COMPANY";
  const tinNumber =
    typeof obj.tinNumber === "string" && obj.tinNumber.trim()
      ? obj.tinNumber.trim()
      : null;
  const businessState =
    typeof obj.state === "string" && obj.state.trim() ? obj.state.trim() : "Lagos";
  const address =
    typeof obj.address === "string" && obj.address.trim() ? obj.address.trim() : null;
  const setupMethod =
    typeof obj.setupMethod === "string" && obj.setupMethod.trim()
      ? obj.setupMethod.trim()
      : "INDUSTRY_TEMPLATE";
  const customModules = Array.isArray(obj.customModules)
    ? obj.customModules.filter((m): m is string => typeof m === "string" && m.trim().length > 0)
    : [];
  const accountingMethod =
    obj.accountingMethod === "CASH" ? "CASH" : "ACCRUAL";
  const postingMethod =
    obj.postingMethod === "BATCH" ? "BATCH" : "REAL_TIME";
  const periodStructure =
    obj.periodStructure === "QUARTERLY_13" ? "QUARTERLY_13" : "MONTHLY_12";
  const fiscalStartMonth =
    typeof obj.fiscalStartMonth === "string" && obj.fiscalStartMonth.trim()
      ? obj.fiscalStartMonth.trim()
      : "January";
  const fiscalYear =
    typeof obj.fiscalYear === "number" && Number.isInteger(obj.fiscalYear)
      ? obj.fiscalYear
      : 2026;
  const turnoverBand =
    typeof obj.turnoverBand === "string" && obj.turnoverBand.trim()
      ? obj.turnoverBand.trim()
      : "UNDER_100M";

  if (!fullName || fullName.length < 2) {
    return { status: 400, body: validationErr("Your full name is required.", "fullName") };
  }
  if (!email.includes("@")) {
    return { status: 400, body: validationErr("A valid work email address is required.", "email") };
  }
  if (password.length < 8) {
    return {
      status: 400,
      body: validationErr("Password must be at least 8 characters long.", "password"),
    };
  }
  if (!workspaceName || workspaceName.length < 2) {
    return {
      status: 400,
      body: validationErr("Business legal name is required.", "workspaceName"),
    };
  }

  const state = getLocalAuthState();
  // One login can own several companies: an existing account adds this company when the
  // password proves it is theirs (failures count towards the sign-in rate limit).
  const existingUser = state.users.find((u) => u.email.toLowerCase() === email);
  if (existingUser) {
    const now = Date.now();
    const recentFailures = (state.failedAttempts.get(email) ?? []).filter((ts) => now - ts < 60_000);
    if (recentFailures.length >= 5) {
      state.failedAttempts.set(email, recentFailures);
      return {
        status: 429,
        body: authError(
          "RateLimitExceededError",
          "RATE_LIMIT_EXCEEDED",
          "Too many failed attempts. Please wait 60 seconds and retry.",
        ),
      };
    }
    if (!verifyPasswordScrypt(password, existingUser.passwordPhc)) {
      recentFailures.push(now);
      state.failedAttempts.set(email, recentFailures);
      return {
        status: 409,
        body: validationErr(
          "An account with this email already exists. Enter that account's password to add this company to it, or sign in instead.",
          "email",
        ),
      };
    }
    state.failedAttempts.delete(email);
  }

  const workspaceId = randomUUID();
  const newUser: InternalUserRecord = existingUser ?? {
    id: randomUUID(),
    email,
    fullName,
    passwordPhc: hashPasswordScrypt(password),
    frcRegNumber: null,
  };
  const userId = newUser.id;
  const newWorkspace: AuthWorkspaceSummary = {
    id: workspaceId,
    legalName: workspaceName,
    rcNumber,
    baseCurrency: "NGN",
    businessType,
    customModules,
    fiscalStartMonth,
    fiscalYear,
    ...(tinNumber ? { tinNumber } : {}),
    ...(address ? { address } : {}),
    ...(businessState ? { state: businessState } : {}),
  };

  if (!existingUser) state.users.push(newUser);
  state.workspaces.push(newWorkspace);
  state.memberships.push({
    workspaceId,
    userId,
    role: "OWNER_MANAGING_DIRECTOR",
    isActive: true,
  });

  savePersistedAuthState(state);

  appendImmutableEvent(state, {
    workspaceId,
    actorUserId: userId,
    actorRole: "OWNER_MANAGING_DIRECTOR",
    action: "WORKSPACE_REGISTERED",
    entityType: "Workspace",
    entityId: workspaceId,
    payload: {
      legalName: workspaceName,
      rcNumber,
      tinNumber,
      legalStructure,
      state: businessState,
      address,
      businessType,
      setupMethod,
      customModules,
      accountingMethod,
      postingMethod,
      periodStructure,
      fiscalStartMonth,
      fiscalYear,
      turnoverBand,
      ownerEmail: email,
    },
  });

  appendImmutableEvent(state, {
    workspaceId,
    actorUserId: userId,
    actorRole: "OWNER_MANAGING_DIRECTOR",
    action: "AUTH_LOGIN_SUCCESS",
    entityType: "Session",
    entityId: userId,
    payload: { email, role: "OWNER_MANAGING_DIRECTOR" },
  });

  return {
    status: 201,
    body: buildSessionPayload(state, newUser, newWorkspace, "OWNER_MANAGING_DIRECTOR"),
    setCookie: issueSession(state, { sub: userId, ws: workspaceId, role: "OWNER_MANAGING_DIRECTOR" }),
  };
}


// ---------------------------------------------------------------------------------------
// Password reset and invite links (one-time tokens sent by email)
// ---------------------------------------------------------------------------------------

const PASSWORD_TOKENS_KEY = "auth-password-tokens";
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const RESET_REQUESTS_PER_HOUR = 3;

interface PasswordTokenRecord {
  readonly tokenHash: string;
  readonly userId: string;
  readonly purpose: "reset" | "invite";
  readonly createdAt: string;
  readonly expiresAt: string;
  usedAt: string | null;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function loadPasswordTokens(): PasswordTokenRecord[] {
  const now = Date.now();
  // Drop tokens that expired more than a day ago.
  return (readDocument<PasswordTokenRecord[]>(PASSWORD_TOKENS_KEY) ?? []).filter(
    (t) => Date.parse(t.expiresAt) > now - 24 * 60 * 60 * 1000,
  );
}

/**
 * A new one-time link token for the user; earlier unused tokens of the same purpose stop
 * working. Only the token's hash is stored.
 */
function issuePasswordToken(userId: string, purpose: "reset" | "invite"): string {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const ttl = purpose === "invite" ? INVITE_TOKEN_TTL_MS : RESET_TOKEN_TTL_MS;
  const tokens = loadPasswordTokens().map((t) =>
    t.userId === userId && t.purpose === purpose && !t.usedAt ? { ...t, usedAt: now.toISOString() } : t,
  );
  tokens.push({
    tokenHash: hashToken(token),
    userId,
    purpose,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
    usedAt: null,
  });
  writeDocument(PASSWORD_TOKENS_KEY, tokens);
  return token;
}

const RESET_REQUESTED_MESSAGE =
  "If an account exists for that email, we have sent a link to reset the password. It works for one hour.";

/**
 * Step 1 of a password reset: email a one-time link. The reply is the same whether or not
 * the address has an account, so it cannot be used to find out who has one.
 */
export async function requestPasswordResetViaBff(
  rawJsonText: string,
  requestOrigin?: string,
): Promise<{ status: number; body: { success: boolean; message: string } | ValidationError }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON reset payload.", "body") };
  }
  const obj = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const email = typeof obj.email === "string" ? obj.email.trim().toLowerCase() : "";
  if (!email || !email.includes("@")) {
    return { status: 400, body: validationErr("Enter the email address you sign in with.", "email") };
  }
  if (!isEmailDeliveryAvailable()) {
    return {
      status: 503,
      body: {
        success: false,
        message: "Password reset by email is not set up on this server yet. Ask your company owner for help.",
      },
    };
  }

  const state = getLocalAuthState();
  const user = state.users.find((u) => u.email.toLowerCase() === email);
  if (user && !DEMO_USER_IDS.has(user.id)) {
    const hourAgo = Date.now() - 60 * 60 * 1000;
    const recent = loadPasswordTokens().filter(
      (t) => t.userId === user.id && t.purpose === "reset" && Date.parse(t.createdAt) > hourAgo,
    ).length;
    if (recent < RESET_REQUESTS_PER_HOUR) {
      const token = issuePasswordToken(user.id, "reset");
      const link = `${appBaseUrl(requestOrigin)}/reset-password?token=${encodeURIComponent(token)}`;
      const sent = await sendEmail({
        to: user.email,
        subject: "Reset your NairaBooks password",
        text: `Hello ${user.fullName},\n\nSomeone asked to reset the password for your NairaBooks account. To choose a new password, open this link within one hour:\n\n${link}\n\nIf you did not ask for this, you can ignore this email; your password stays the same.`,
        html: simpleEmailHtml({
          heading: "Reset your NairaBooks password",
          paragraphs: [
            `Hello ${user.fullName},`,
            "Someone asked to reset the password for your NairaBooks account. Choose a new password within one hour using the button below.",
          ],
          button: { label: "Choose a new password", url: link },
          footer: "If you did not ask for this, you can ignore this email; your password stays the same.",
        }),
      });
      if (!sent.ok) {
        return { status: 502, body: { success: false, message: `We could not send the email: ${sent.error}` } };
      }
    }
  }
  return { status: 200, body: { success: true, message: RESET_REQUESTED_MESSAGE } };
}

/** Step 2 (also used by invite links): set a new password with a valid one-time token. */
export function completePasswordResetViaBff(rawJsonText: string): {
  status: number;
  body: { success: boolean; message: string; email?: string } | ValidationError;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { status: 400, body: validationErr("Malformed JSON reset payload.", "body") };
  }
  const obj = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const token = typeof obj.token === "string" ? obj.token.trim() : "";
  const password = typeof obj.password === "string" ? obj.password : "";
  if (!token) return { status: 400, body: validationErr("This reset link is incomplete.", "token") };
  if (password.length < 8) {
    return { status: 400, body: validationErr("Password must be at least 8 characters long.", "password") };
  }

  const tokens = loadPasswordTokens();
  const hash = hashToken(token);
  const record = tokens.find((t) => t.tokenHash === hash);
  if (!record || record.usedAt || Date.parse(record.expiresAt) <= Date.now()) {
    return {
      status: 400,
      body: validationErr("This link has expired or was already used. Ask for a new one.", "token"),
    };
  }
  const state = getLocalAuthState();
  const user = state.users.find((u) => u.id === record.userId);
  if (!user) {
    return { status: 400, body: validationErr("This link has expired or was already used. Ask for a new one.", "token") };
  }

  user.passwordPhc = hashPasswordScrypt(password);
  user.passwordChangedAt = Math.floor(Date.now() / 1000); // signs out every device using the old password
  record.usedAt = new Date().toISOString();
  writeDocument(PASSWORD_TOKENS_KEY, tokens);
  state.failedAttempts.delete(user.email.toLowerCase());
  for (const m of state.memberships.filter((mm) => mm.userId === user.id && mm.isActive)) {
    appendImmutableEvent(state, {
      workspaceId: m.workspaceId,
      actorUserId: user.id,
      actorRole: m.role,
      action: record.purpose === "invite" ? "INVITE_PASSWORD_SET" : "PASSWORD_RESET",
      entityType: "User",
      entityId: user.id,
      payload: { email: user.email },
    });
  }
  savePersistedAuthState(state);
  return {
    status: 200,
    body: {
      success: true,
      message: record.purpose === "invite" ? "Your password is set. You can sign in now." : "Your password has been changed. You can sign in now.",
      email: user.email,
    },
  };
}
