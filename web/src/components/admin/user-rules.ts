/**
 * Team users: what each role may do, and the internal-control checks a user record must pass
 * (segregation of duties, auditor independence, a valid approval limit, one owner kept active).
 */
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { formatNaira, parseStrictNaira } from "@/components/admin/party-rules";
import type { ActorRole } from "@/types/ledger";
import type { ClosePermission } from "@/types/auth";

export const ROLE_OWNER = "Owner / MD";
export const ROLE_CFO = "CFO / Controller";
export const ROLE_BOOKKEEPER = "Bookkeeper";
export const ROLE_CASHIER = "Cashier";
export const ROLE_AUDITOR = "External Auditor (Read-Only)";
export const USER_ROLES = [ROLE_OWNER, ROLE_CFO, ROLE_BOOKKEEPER, ROLE_CASHIER, ROLE_AUDITOR] as const;

export const CLOSE_ALLOWED = "Allowed (Two-Person Control)";
export const CLOSE_PROPOSE = "Propose Only";
export const CLOSE_VIEW = "View Only";

const ROLE_SCOPE: Record<string, string> = {
  [ROLE_OWNER]: "Full workspace",
  [ROLE_CFO]: "Post, approve & close",
  [ROLE_BOOKKEEPER]: "Vouchers & reconciliation",
  [ROLE_CASHIER]: "Receipts & payments",
  [ROLE_AUDITOR]: "Read-only",
};

const ROLE_CLOSE: Record<string, string> = {
  [ROLE_OWNER]: CLOSE_ALLOWED,
  [ROLE_CFO]: CLOSE_ALLOWED,
  [ROLE_BOOKKEEPER]: CLOSE_PROPOSE,
  [ROLE_CASHIER]: CLOSE_VIEW,
  [ROLE_AUDITOR]: CLOSE_VIEW,
};

/** Blank = no limit (null); otherwise the amount. Not an amount → 0 (validation reports it). */
export function approvalLimitOf(details: Readonly<Record<string, string>>): number | null {
  const text = details.approvalLimit?.trim() ?? "";
  if (!text) return null;
  return parseStrictNaira(text) ?? 0;
}

export const MFA_REQUIRED = "Authenticator app or passkey required";
export const MFA_EMAIL = "E-mailed code or stronger required";
export const MFA_OFF = "Not required";
export const MFA_POLICIES = [MFA_REQUIRED, MFA_EMAIL, MFA_OFF] as const;

/** Any policy other than "Not required" asks for a second step (older wording included). */
export function mfaRequired(policy: string | undefined): boolean {
  const p = (policy ?? MFA_REQUIRED).trim();
  return p !== MFA_OFF && p !== "Pending Setup";
}

/** Whether an e-mailed code is enough (the weaker option). */
export function mfaAllowsEmail(policy: string | undefined): boolean {
  return (policy ?? "").trim() === MFA_EMAIL;
}

/** One of the current options, mapping older wording ("Authenticator app required", "Passkey…"). */
export function normaliseMfaPolicy(policy: string | undefined): string {
  if (!mfaRequired(policy)) return MFA_OFF;
  return mfaAllowsEmail(policy) || /e-?mail/i.test(policy ?? "") && !/passkey|authenticator/i.test(policy ?? "")
    ? MFA_EMAIL
    : MFA_REQUIRED;
}

const ACTOR_ROLE: Record<string, ActorRole> = {
  [ROLE_OWNER]: "OWNER_MANAGING_DIRECTOR",
  [ROLE_CFO]: "CHARTERED_ACCOUNTANT_CFO",
  [ROLE_BOOKKEEPER]: "BOOKKEEPER",
  [ROLE_CASHIER]: "BRANCH_OUTLET_CASHIER",
  [ROLE_AUDITOR]: "EXTERNAL_AUDITOR_READONLY",
};
const CLOSE_CODE: Record<string, ClosePermission> = {
  [CLOSE_ALLOWED]: "ALLOWED",
  [CLOSE_PROPOSE]: "PROPOSE",
  [CLOSE_VIEW]: "VIEW",
};

/** What the sign-in account gets when this Team User is saved (POST /api/auth/members). */
export function memberPayload(name: string, isActive: boolean, details: Readonly<Record<string, string>>) {
  const role = userRole(details);
  return {
    email: details.workEmail?.trim().toLowerCase() ?? "",
    fullName: name.trim(),
    role: ACTOR_ROLE[role] ?? "BOOKKEEPER",
    isActive,
    approvalLimitNgn: approvalLimitOf(details),
    closePermission: CLOSE_CODE[details.camaClosePermission?.trim() ?? ""] ?? "VIEW",
    mfaRequired: mfaRequired(details.mfaPolicy),
    mfaAllowEmail: mfaAllowsEmail(normaliseMfaPolicy(details.mfaPolicy)),
  };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The saved role, or the role read from an older record's category ("Chartered CFO"). */
export function userRole(details: Readonly<Record<string, string>>, category = ""): string {
  const saved = details.rbacRole?.trim();
  if (saved) return saved;
  const c = category.toLowerCase();
  if (/audit/.test(c)) return ROLE_AUDITOR;
  if (/cfo|controller|finance/.test(c)) return ROLE_CFO;
  if (/owner|\bmd\b|director/.test(c)) return ROLE_OWNER;
  if (/cash/.test(c)) return ROLE_CASHIER;
  return ROLE_BOOKKEEPER;
}

/** What the role can reach, shown as the user's Access Scope. */
export function userAccessScope(details: Readonly<Record<string, string>>): string {
  return ROLE_SCOPE[userRole(details)] ?? "Not set";
}

/** Settings a new role brings with it: its usual close permission, and no approvals for the auditor. */
export function roleDefaults(role: string): Record<string, string> {
  return {
    rbacRole: role,
    ...(ROLE_CLOSE[role] ? { camaClosePermission: ROLE_CLOSE[role]! } : {}),
    ...(role === ROLE_AUDITOR ? { approvalLimit: formatNaira(0) } : {}),
  };
}

/** List line: work e-mail and MFA policy. */
export function userNote(details: Readonly<Record<string, string>>): string {
  return [details.workEmail?.trim(), details.mfaPolicy?.trim()].filter(Boolean).join(" · ");
}

export interface UserFormCheck {
  readonly id: string;
  readonly isActive: boolean;
  readonly details: Readonly<Record<string, string>>;
}

/** Problems that stop the user being saved, in plain words. Empty when it can be saved. */
export function validateUserRecord(form: UserFormCheck, records: readonly AdminRecord[]): string[] {
  const errors: string[] = [];
  const d = form.details;
  const role = userRole(d);
  const others = records.filter((r) => r.module === "users" && r.id !== form.id);

  const email = d.workEmail?.trim() ?? "";
  if (!email) errors.push("Enter the teammate's work e-mail: it is how they sign in.");
  else if (EMAIL.test(email)) {
    const taken = others.find(
      (r) => (r.details?.workEmail ?? r.contactOrNote.split("·")[0] ?? "").trim().toLowerCase() === email.toLowerCase(),
    );
    if (taken) errors.push(`${email} is already used by ${taken.name} (${taken.code}).`);
  }

  if (!(USER_ROLES as readonly string[]).includes(role)) errors.push("Pick an RBAC role.");

  const limitText = d.approvalLimit?.trim() ?? "";
  const limit = limitText ? parseStrictNaira(limitText) : null;
  if (limitText && (limit === null || limit < 0)) {
    errors.push("Payment approval limit must be an amount, e.g. ₦2,000,000. Enter ₦0 for no approval rights, or leave it blank for no limit.");
  }

  const close = d.camaClosePermission?.trim() ?? "";
  if (role === ROLE_AUDITOR) {
    // Auditor independence: an external auditor must not approve or close the books they audit.
    if (limit === null || limit > 0) errors.push("An external auditor can't approve payments: set the limit to ₦0.");
    if (close && close !== CLOSE_VIEW) errors.push("An external auditor can only view the period close: set it to View Only.");
  } else if (close === CLOSE_ALLOWED && role !== ROLE_OWNER && role !== ROLE_CFO) {
    // Segregation of duties: whoever records or handles cash doesn't sign off the close.
    errors.push(`A ${role} can't sign off the period close: set it to Propose Only or View Only.`);
  } else if (close === CLOSE_ALLOWED && normaliseMfaPolicy(d.mfaPolicy) !== MFA_REQUIRED) {
    errors.push("Someone who signs off the period close must use an authenticator app or passkey: set MFA to \"Authenticator app or passkey required\".");
  }

  // Someone must always be able to run the workspace and sign off the year.
  const activeOwnerLeft = others.some((r) => r.isActive && userRole(r.details ?? {}, r.category) === ROLE_OWNER);
  const wasOwner = records.some(
    (r) => r.module === "users" && r.id === form.id && r.isActive && userRole(r.details ?? {}, r.category) === ROLE_OWNER,
  );
  if (wasOwner && !activeOwnerLeft && (!form.isActive || role !== ROLE_OWNER)) {
    errors.push("This is the only active Owner / MD: add another owner before changing this user's role or status.");
  }
  return errors;
}
