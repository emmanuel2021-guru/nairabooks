"use client";

import { useEffect, useState } from "react";
import type { CompanyProfile } from "@/lib/company-profile";

/** The sample company, used in local development. */
export const SAMPLE_COMPANY_PROFILE: CompanyProfile = {
  legalName: "Lagos Trading & Hospitality Ltd",
  rcNumber: "RC 1482910",
  tinNumber: "",
  address: "Lagos State, Nigeria",
  senderName: "Lagos Trading & Hospitality Ltd",
  replyToEmail: "",
  signatories: [],
  bank: { bankName: "", accountName: "", accountNumber: "" },
};

/** Shown on the live site until the company's own details load, so no other name ever appears. */
const BLANK_COMPANY_PROFILE: CompanyProfile = {
  ...SAMPLE_COMPANY_PROFILE,
  legalName: "Your company",
  rcNumber: "",
  address: "",
  senderName: "",
};

const INITIAL_COMPANY_PROFILE =
  process.env.NODE_ENV === "production" ? BLANK_COMPANY_PROFILE : SAMPLE_COMPANY_PROFILE;

/**
 * Fetches the company's own details after mount (Admin → Company Information).
 * `enabled: false` skips the request (shared screens that only need it for some document types).
 */
export function useCompanyProfile(enabled = true): CompanyProfile {
  const [profile, setProfile] = useState<CompanyProfile>(INITIAL_COMPANY_PROFILE);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch("/api/company-profile", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<CompanyProfile>) : null))
      .then((body) => {
        if (!cancelled && body?.legalName) setProfile(body);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return profile;
}
