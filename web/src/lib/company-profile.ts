/**
 * A company's own details for printed documents and outgoing email (server only): what was
 * typed at sign-up, overridden by anything saved in Admin → Company Information.
 */
import { readDocument } from "@/lib/persistence";

export interface CompanySignatory {
  readonly name: string;
  readonly title: string;
}

export interface CompanyProfile {
  readonly legalName: string;
  readonly rcNumber: string;
  /** Empty when the company has not entered one. */
  readonly tinNumber: string;
  /** Empty when the company has not entered one. */
  readonly address: string;
  readonly senderName: string;
  readonly replyToEmail: string;
  /** Up to two people who sign statements; names may be empty. */
  readonly signatories: readonly CompanySignatory[];
  /** Where customers pay; printed on invoices. Empty fields mean not entered. */
  readonly bank: CompanyBankDetails;
}

export interface CompanyBankDetails {
  readonly bankName: string;
  readonly accountName: string;
  readonly accountNumber: string;
}

const NO_BANK: CompanyBankDetails = { bankName: "", accountName: "", accountNumber: "" };

interface StoredWorkspace {
  readonly id: string;
  readonly legalName?: string;
  readonly rcNumber?: string;
  readonly tinNumber?: string;
  readonly address?: string;
  readonly state?: string;
}

interface StoredAuth {
  readonly workspaces?: readonly StoredWorkspace[];
  readonly users?: ReadonlyArray<{ id: string; fullName?: string; email?: string }>;
  readonly memberships?: ReadonlyArray<{ workspaceId: string; userId: string; role: string; isActive?: boolean }>;
}

/** The fields of the Admin company settings this profile reads. */
interface StoredCompanySettings {
  readonly legalName?: string;
  readonly rcNumber?: string;
  readonly tinNumber?: string;
  readonly cityState?: string;
  readonly senderName?: string;
  readonly replyToEmail?: string;
  readonly signatoryOneName?: string;
  readonly signatoryOneTitle?: string;
  readonly signatoryTwoName?: string;
  readonly signatoryTwoTitle?: string;
  readonly bankName?: string;
  readonly bankAccountName?: string;
  readonly bankAccountNumber?: string;
}

const DEFAULT_TITLE_ONE = "Managing Director";
const DEFAULT_TITLE_TWO = "Head of Accounts";

/** Placeholder values earlier versions pre-filled; never print them as the company's own. */
const LEGACY_PLACEHOLDERS = new Set([
  "18492031-0001",
  "Victoria Island, Lagos State",
  "accounts@lagostrading.ng",
]);

function pick(...values: ReadonlyArray<string | undefined>): string {
  for (const v of values) {
    const t = v?.trim();
    if (t && !LEGACY_PLACEHOLDERS.has(t)) return t;
  }
  return "";
}

/** Defaults from sign-up: the owner signs first, as Managing Director. */
export function companyDefaultsFromSignup(workspaceId: string): CompanyProfile {
  const auth = readDocument<StoredAuth>("auth");
  const ws = auth?.workspaces?.find((w) => w.id === workspaceId);
  const ownerId = auth?.memberships?.find(
    (m) => m.workspaceId === workspaceId && m.role === "OWNER_MANAGING_DIRECTOR" && m.isActive !== false,
  )?.userId;
  const owner = auth?.users?.find((u) => u.id === ownerId);
  const legalName = ws?.legalName?.trim() || "Your company";
  const address = [ws?.address?.trim(), ws?.state?.trim() ? `${ws.state.trim()} State, Nigeria` : ""]
    .filter(Boolean)
    .join(", ");
  return {
    legalName,
    rcNumber: ws?.rcNumber?.trim() || "",
    tinNumber: ws?.tinNumber?.trim() || "",
    address,
    senderName: `${legalName} Accounts`,
    replyToEmail: owner?.email?.trim() || "",
    signatories: [
      { name: owner?.fullName?.trim() || "", title: DEFAULT_TITLE_ONE },
      { name: "", title: DEFAULT_TITLE_TWO },
    ],
    bank: NO_BANK,
  };
}

export function getCompanyProfile(workspaceId: string): CompanyProfile {
  const base = companyDefaultsFromSignup(workspaceId);
  const saved = readDocument<StoredCompanySettings>(`records:company-settings:${workspaceId}`);
  if (!saved || typeof saved !== "object") return base;
  return {
    legalName: pick(saved.legalName, base.legalName),
    rcNumber: pick(saved.rcNumber, base.rcNumber),
    tinNumber: pick(saved.tinNumber, base.tinNumber),
    address: pick(saved.cityState, base.address),
    senderName: pick(saved.senderName, base.senderName),
    replyToEmail: pick(saved.replyToEmail, base.replyToEmail),
    signatories: [
      {
        name: saved.signatoryOneName !== undefined ? saved.signatoryOneName.trim() : base.signatories[0]!.name,
        title: pick(saved.signatoryOneTitle, DEFAULT_TITLE_ONE),
      },
      {
        name: saved.signatoryTwoName !== undefined ? saved.signatoryTwoName.trim() : base.signatories[1]!.name,
        title: pick(saved.signatoryTwoTitle, DEFAULT_TITLE_TWO),
      },
    ],
    bank: {
      bankName: pick(saved.bankName),
      accountName: pick(saved.bankAccountName),
      accountNumber: pick(saved.bankAccountNumber),
    },
  };
}
