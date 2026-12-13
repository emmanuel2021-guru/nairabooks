import type { ActorRole, FiscalPeriod, SegregationOfDutiesError } from "./ledger";

export type { ActorRole, SegregationOfDutiesError };

export type Permission =
  | "LEDGER_READ"
  | "LEDGER_POST"
  | "LEDGER_REVERSE"
  | "LEDGER_PERIOD_CLOSE"
  | "TAX_READ"
  | "TAX_WRITE"
  | "PACKS_READ"
  | "PACKS_WRITE"
  | "AUDIT_READ"
  | "AUDIT_CAMA_CERTIFY"
  | "MEMBERS_MANAGE";

export interface AuthUserSummary {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: ActorRole;
  readonly designation: ActorRole;
  readonly frcRegNumber: string | null;
}

export interface AuthWorkspaceSummary {
  readonly id: string;
  readonly legalName: string;
  readonly rcNumber: string;
  readonly baseCurrency: "NGN";
  readonly businessType?: string;
  readonly customModules?: readonly string[];
  /** First month of the financial year, e.g. "January" (from sign-up). */
  readonly fiscalStartMonth?: string;
  /** Calendar year the company's first financial year starts in (from sign-up). */
  readonly fiscalYear?: number;
  /** Federal TIN typed at sign-up. */
  readonly tinNumber?: string;
  /** Business address typed at sign-up. */
  readonly address?: string;
  /** State of the business, e.g. "Lagos". */
  readonly state?: string;
}

export interface WorkspaceMembershipSummary {
  readonly id: string;
  readonly legalName: string;
  readonly rcNumber: string;
  readonly role: ActorRole;
}

export interface AuthSessionPayload {
  readonly authenticated: boolean;
  readonly user: AuthUserSummary | null;
  readonly workspace: AuthWorkspaceSummary | null;
  readonly availableWorkspaces: readonly WorkspaceMembershipSummary[];
  readonly permissions: readonly Permission[];
}

/** Period close rights: sign off (with a second person where there is one), propose only, or view. */
export type ClosePermission = "ALLOWED" | "PROPOSE" | "VIEW";

export interface WorkspaceMemberRecord {
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: ActorRole;
  readonly frcRegNumber: string | null;
  readonly isActive: boolean;
  /** Largest single payment this member may post; null = no limit. */
  readonly approvalLimitNgn?: number | null;
  readonly closePermission?: ClosePermission;
  /** Must pass a second sign-in step. */
  readonly mfaRequired?: boolean;
  /** With mfaRequired: an e-mailed code is enough (otherwise an authenticator app or passkey). */
  readonly mfaAllowEmail?: boolean;
  /** Has set up an authenticator app or a passkey. */
  readonly mfaEnrolled?: boolean;
}

/** A year-end close proposed by one member, waiting for a second member to approve it. */
export interface FiscalCloseRequest {
  readonly workspaceId: string;
  readonly periodId: string;
  readonly requestedByUserId: string;
  readonly requestedByName: string;
  readonly requestedAt: string;
}

/** A way to pass the second sign-in step. */
export type MfaMethod = "totp" | "passkey" | "email" | "recovery";

/**
 * Sign-in needs a second step. `methods` lists what this person can use; `setupSecret` /
 * `setupUri` are set when they must first set up an authenticator app (or a passkey).
 */
export interface MfaChallenge {
  readonly __typename: "MfaChallenge";
  readonly code: "MFA_REQUIRED" | "MFA_SETUP_REQUIRED" | "INVALID_MFA_CODE";
  readonly message: string;
  readonly methods: readonly MfaMethod[];
  readonly setupSecret?: string;
  readonly setupUri?: string;
}

/** A signed-in person's own second-step setup (Settings → Security). */
export interface MfaStatus {
  readonly email: string;
  readonly authenticatorApp: boolean;
  readonly passkeys: readonly { readonly id: string; readonly name: string; readonly createdAt: string }[];
  readonly recoveryCodesLeft: number;
  readonly required: boolean;
  readonly allowEmail: boolean;
}

export interface AuditEventRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly actorRole: ActorRole;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly payloadHash: string;
  readonly previousHash: string;
  readonly eventHash: string;
  readonly occurredAt: string;
}

export interface AuditChainVerification {
  readonly isValid: boolean;
  readonly verifiedCount: number;
  readonly latestEventHash: string | null;
  readonly brokenAtEventId: string | null;
}

export interface CamaSec405CertificationRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly periodId: string;
  readonly periodLabel: string;
  readonly financialStatementsHash: string;
  readonly preparedByUserId: string;
  readonly certifiedByUserId: string;
  readonly certifierDesignation: "OWNER_MANAGING_DIRECTOR" | "CHARTERED_ACCOUNTANT_CFO";
  readonly certifierFrcNumber: string;
  readonly professionalBodyNumber: string;
  readonly camaDeclarationAccepted: boolean;
  readonly certifiedAt: string;
}

export interface SecurityWorkspaceInitialData {
  readonly session: AuthSessionPayload;
  readonly members: readonly WorkspaceMemberRecord[];
  readonly periods: readonly FiscalPeriod[];
  readonly auditEvents: readonly AuditEventRecord[];
  readonly chainVerification: AuditChainVerification;
  readonly camaCertifications: readonly CamaSec405CertificationRecord[];
}
