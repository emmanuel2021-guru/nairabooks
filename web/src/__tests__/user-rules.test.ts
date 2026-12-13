import { describe, expect, it } from "vitest";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import {
  CLOSE_ALLOWED,
  CLOSE_PROPOSE,
  CLOSE_VIEW,
  ROLE_AUDITOR,
  ROLE_BOOKKEEPER,
  ROLE_CASHIER,
  ROLE_CFO,
  ROLE_OWNER,
  MFA_EMAIL,
  MFA_OFF,
  MFA_REQUIRED,
  normaliseMfaPolicy,
  memberPayload,
  roleDefaults,
  userAccessScope,
  userNote,
  userRole,
  validateUserRecord,
} from "@/components/admin/user-rules";

function user(id: string, role: string, email: string, isActive = true): AdminRecord {
  return {
    id,
    module: "users",
    name: `User ${id}`,
    code: `USR-${id}`,
    category: role,
    primaryMetricLabel: "Access Scope",
    primaryMetricValue: "",
    contactOrNote: email,
    isActive,
    details: { rbacRole: role, workEmail: email },
  };
}

const OWNER = user("1", ROLE_OWNER, "owner@co.ng");

function check(details: Record<string, string>, records: AdminRecord[] = [OWNER], id = "new", isActive = true) {
  return validateUserRecord(
    {
      id,
      isActive,
      details: {
        workEmail: "new@co.ng",
        rbacRole: ROLE_BOOKKEEPER,
        approvalLimit: "₦2,000,000",
        camaClosePermission: CLOSE_PROPOSE,
        ...details,
      },
    },
    records,
  );
}

describe("user rules", () => {
  it("accepts a well-formed bookkeeper", () => {
    expect(check({})).toEqual([]);
  });

  it("requires a work e-mail and rejects one another user has", () => {
    expect(check({ workEmail: "" })[0]).toMatch(/work e-mail/);
    expect(check({ workEmail: "OWNER@co.ng" })[0]).toMatch(/already used by User 1/);
  });

  it("requires the approval limit to be a non-negative amount", () => {
    expect(check({ approvalLimit: "lots" })[0]).toMatch(/must be an amount/);
    expect(check({ approvalLimit: "-5" })[0]).toMatch(/must be an amount/);
    expect(check({ approvalLimit: "₦0" })).toEqual([]);
    expect(check({ approvalLimit: "" })).toEqual([]); // blank = no limit
  });

  it("someone who signs off the close must use an authenticator app", () => {
    expect(check({ rbacRole: ROLE_CFO, camaClosePermission: CLOSE_ALLOWED, mfaPolicy: MFA_OFF })[0]).toMatch(/authenticator app or passkey/);
  });

  it("maps the form to the sign-in account", () => {
    expect(memberPayload(" Ada ", true, { workEmail: "Ada@Co.ng", rbacRole: ROLE_CASHIER, approvalLimit: "₦50,000", camaClosePermission: CLOSE_VIEW, mfaPolicy: MFA_OFF })).toEqual({
      email: "ada@co.ng", fullName: "Ada", role: "BRANCH_OUTLET_CASHIER", isActive: true,
      approvalLimitNgn: 50000, closePermission: "VIEW", mfaRequired: false, mfaAllowEmail: false,
    });
    expect(memberPayload("A", true, { approvalLimit: "", mfaPolicy: "Authenticator / Passkey Required" })).toMatchObject({ approvalLimitNgn: null, mfaRequired: true, mfaAllowEmail: false });
    expect(memberPayload("A", true, { mfaPolicy: MFA_EMAIL })).toMatchObject({ mfaRequired: true, mfaAllowEmail: true });
    expect(normaliseMfaPolicy("Authenticator app required")).toBe(MFA_REQUIRED);
    expect(normaliseMfaPolicy("Email OTP")).toBe(MFA_EMAIL);
    expect(normaliseMfaPolicy("Pending Setup")).toBe(MFA_OFF);
    // An e-mailed code is too weak for whoever signs off the close.
    expect(check({ rbacRole: ROLE_CFO, camaClosePermission: CLOSE_ALLOWED, mfaPolicy: MFA_EMAIL })[0]).toMatch(/passkey/);
  });

  it("keeps the external auditor independent: no approvals, view-only close", () => {
    const errs = check({ rbacRole: ROLE_AUDITOR, camaClosePermission: CLOSE_ALLOWED });
    expect(errs.some((e) => /auditor can't approve/.test(e))).toBe(true);
    expect(errs.some((e) => /View Only/.test(e))).toBe(true);
    expect(check({ rbacRole: ROLE_AUDITOR, approvalLimit: "₦0", camaClosePermission: CLOSE_VIEW })).toEqual([]);
  });

  it("lets only an owner or CFO sign off the close", () => {
    expect(check({ camaClosePermission: CLOSE_ALLOWED })[0]).toMatch(/Bookkeeper can't sign off/);
    expect(check({ rbacRole: ROLE_CASHIER, camaClosePermission: CLOSE_ALLOWED })[0]).toMatch(/Cashier/);
    expect(check({ rbacRole: ROLE_CFO, camaClosePermission: CLOSE_ALLOWED })).toEqual([]);
  });

  it("keeps at least one active owner", () => {
    const base = { workEmail: "owner@co.ng", rbacRole: ROLE_OWNER, camaClosePermission: CLOSE_ALLOWED };
    expect(check({ ...base, rbacRole: ROLE_CFO }, [OWNER], "1")[0]).toMatch(/only active Owner/);
    expect(check(base, [OWNER], "1", false)[0]).toMatch(/only active Owner/);
    const second = user("2", ROLE_OWNER, "md2@co.ng");
    expect(check(base, [OWNER, second], "1", false)).toEqual([]);
  });

  it("a new role brings its usual close permission, and none for the auditor", () => {
    expect(roleDefaults(ROLE_CFO).camaClosePermission).toBe(CLOSE_ALLOWED);
    expect(roleDefaults(ROLE_CASHIER).camaClosePermission).toBe(CLOSE_VIEW);
    expect(roleDefaults(ROLE_AUDITOR)).toMatchObject({ camaClosePermission: CLOSE_VIEW, approvalLimit: "₦0.00" });
  });

  it("reads older records' roles from their category and shows scope and note", () => {
    expect(userRole({}, "Chartered CFO")).toBe(ROLE_CFO);
    expect(userRole({}, "Owner / MD")).toBe(ROLE_OWNER);
    expect(userAccessScope({ rbacRole: ROLE_AUDITOR })).toBe("Read-only");
    expect(userNote({ workEmail: "a@b.ng", mfaPolicy: "Pending Setup" })).toBe("a@b.ng · Pending Setup");
  });
});
