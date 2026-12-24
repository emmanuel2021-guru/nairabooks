import { describe, expect, it } from "vitest";
import {
  createInitialCompanySettings,
  type AdminRecord,
  type CompanySettingsBundle,
} from "@/components/admin/admin-maintain-data";
import {
  companySetupChecklist,
  deactivationBlocker,
  ledgerBalanceByCode,
  normalizeCompanySection,
  setupCompletePct,
  validateCompanySection,
} from "@/components/admin/company-settings-rules";

const base = (over: Partial<CompanySettingsBundle> = {}): CompanySettingsBundle => ({
  ...createInitialCompanySettings("Lagos Trading & Hospitality Ltd", "RC 1482910"),
  ...over,
});

const acc = (over: Partial<AdminRecord>): AdminRecord => ({
  id: "a",
  module: "accounts",
  name: "Account",
  code: "1110",
  category: "Assets — Current",
  primaryMetricLabel: "Current Balance",
  primaryMetricValue: "₦0.00",
  contactOrNote: "",
  isActive: true,
  accountLevel: "INDIVIDUAL",
  ...over,
});

describe("Company Information validation", () => {
  it("requires a legal name and a CAC-format RC number", () => {
    const e = validateCompanySection("company", base({ legalName: " ", rcNumber: "12345" }));
    expect(e.legalName).toBeTruthy();
    expect(e.rcNumber).toMatch(/CAC format/);
  });

  it("rejects a malformed TIN and accepts the legacy and 10–13 digit formats", () => {
    expect(validateCompanySection("company", base({ tinNumber: "ABC-xyz" })).tinNumber).toBeTruthy();
    expect(validateCompanySection("company", base({ tinNumber: "18492031-0001" })).tinNumber).toBeUndefined();
    expect(validateCompanySection("company", base({ tinNumber: "1849203100" })).tinNumber).toBeUndefined();
  });

  it("needs a 10-digit NUBAN and complete bank details once any bank field is filled", () => {
    const bad = validateCompanySection("company", base({ bankAccountNumber: "12ab5" }));
    expect(bad.bankAccountNumber).toMatch(/10 digits/);
    expect(bad.bankName).toBeTruthy();
    const partial = validateCompanySection("company", base({ bankName: "Zenith Bank" }));
    expect(partial.bankAccountNumber).toBeTruthy();
    const ok = validateCompanySection(
      "company",
      base({ bankName: "Zenith Bank", bankAccountName: "Lagos Trading", bankAccountNumber: "1012345678" }),
    );
    expect(ok).toEqual({});
  });

  it("normalises the RC prefix and strips spaces from the NUBAN", () => {
    const n = normalizeCompanySection("company", base({ rcNumber: "rc1482910", bankAccountNumber: "101 234 5678" }));
    expect(n.rcNumber).toBe("RC 1482910");
    expect(n.bankAccountNumber).toBe("1012345678");
    expect(n).not.toHaveProperty("senderName");
  });
});

describe("Email and default validation", () => {
  it("requires a sender name and a valid reply-to", () => {
    const e = validateCompanySection("email", base({ senderName: "", replyToEmail: "notanemail" }));
    expect(e.senderName).toBeTruthy();
    expect(e.replyToEmail).toBeTruthy();
  });

  it("only accepts listed payment terms and VAT treatments", () => {
    const e = validateCompanySection("defaults", base({ defaultTerms: "Net -30 banana", defaultVatRule: "99% VAT" }));
    expect(e.defaultTerms).toBeTruthy();
    expect(e.defaultVatRule).toBeTruthy();
    expect(validateCompanySection("defaults", base())).toEqual({});
  });
});

describe("Setup completeness", () => {
  it("counts the company details invoices and filings need, not record counts", () => {
    const items = companySetupChecklist(base(), [acc({})]);
    const pct = setupCompletePct(items);
    expect(pct).toBeLessThan(100);
    expect(items.find((i) => i.label === "Federal TIN")?.done).toBe(false);
    const full = companySetupChecklist(
      base({
        tinNumber: "18492031-0001",
        cityState: "Victoria Island, Lagos",
        signatoryOneName: "Ada Obi",
        bankName: "Zenith Bank",
        bankAccountName: "Lagos Trading",
        bankAccountNumber: "1012345678",
        replyToEmail: "accounts@example.ng",
      }),
      [acc({})],
    );
    expect(setupCompletePct(full)).toBe(100);
  });
});

describe("Making records inactive", () => {
  const noLedger = new Map<string, number>();

  it("blocks an account that still has a balance", () => {
    const zenith = acc({ name: "Zenith Bank Operating Account", primaryMetricValue: "₦31,420,000" });
    expect(deactivationBlocker(zenith, [zenith], noLedger)).toMatch(/balance of ₦31,420,000/);
  });

  it("blocks an account whose posted movements don't net to zero", () => {
    const a = acc({});
    const ledger = ledgerBalanceByCode([{ code: "1110", debit: 500, credit: 200 }]);
    expect(deactivationBlocker(a, [a], ledger)).toMatch(/still has a balance/);
    expect(deactivationBlocker(a, [a], ledgerBalanceByCode([{ code: "1110", debit: 500, credit: 500 }]))).toBeNull();
  });

  it("blocks a group with active accounts under it, but not one whose children are paused", () => {
    const group = acc({ id: "g", code: "1100", name: "Cash", accountLevel: "GROUP", primaryMetricValue: "₦48,250,000" });
    const child = acc({ parentGroupCode: "1100" });
    expect(deactivationBlocker(group, [group, child], noLedger)).toMatch(/1 active account/);
    expect(deactivationBlocker(group, [group, { ...child, isActive: false }], noLedger)).toBeNull();
  });

  it("blocks customers with an open balance and stock still on hand; restoring is always allowed", () => {
    const cus = acc({ module: "customers", name: "Eko", primaryMetricLabel: "Balance", primaryMetricValue: "₦1,450,000 DR" });
    expect(deactivationBlocker(cus, [cus], noLedger)).toMatch(/open balance/);
    const sku = acc({ module: "inventory", name: "Inverter", primaryMetricLabel: "In Stock", primaryMetricValue: "24 units" });
    expect(deactivationBlocker(sku, [sku], noLedger)).toMatch(/still in stock/);
    expect(deactivationBlocker({ ...cus, isActive: false }, [cus], noLedger)).toBeNull();
  });

  it("allows an account at zero", () => {
    const petty = acc({ code: "1105", primaryMetricValue: "₦0.00" });
    expect(deactivationBlocker(petty, [petty], noLedger)).toBeNull();
  });
});

describe("Default Information: late-payment charges", () => {
  it("checks the finance-charge policy with the other defaults, and saves it with them", () => {
    const e = validateCompanySection("defaults", base({ lateFeeRatePct: "15", lateFeeGraceDays: "-1" }));
    expect(e.lateFeeRatePct).toMatch(/0 to 10%/);
    expect(e.lateFeeGraceDays).toMatch(/whole days/);
    expect(validateCompanySection("defaults", base({ lateFeeRatePct: "2.5", lateFeeGraceDays: "14" }))).toEqual({});
    const saved = normalizeCompanySection("defaults", base({ lateFeeRatePct: " 3 ", lateFeeBasis: "Flat fee per invoice", lateFeeFlatNgn: "5000" }));
    expect(saved).toMatchObject({ lateFeeRatePct: "3", lateFeeBasis: "Flat fee per invoice", lateFeeFlatNgn: "5000" });
  });
});
