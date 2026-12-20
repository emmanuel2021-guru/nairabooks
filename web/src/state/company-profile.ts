"use client";

import { useEffect, useState } from "react";
import type { CompanyProfile } from "@/lib/company-profile";

/** What the sample company shows until (or unless) the signed-in company's details load. */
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

/**
 * Fetches the company's own details after mount (Admin → Company Information).
 * `enabled: false` skips the request (shared screens that only need it for some document types).
 */
export function useCompanyProfile(enabled = true): CompanyProfile {
  const [profile, setProfile] = useState<CompanyProfile>(SAMPLE_COMPANY_PROFILE);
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
