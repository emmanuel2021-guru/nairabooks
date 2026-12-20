import { cookies } from "next/headers";
import { FrcnReportsDashboard } from "@/components/FrcnReportsDashboard";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import { fetchFiscalPeriods, fetchFrcnPackage } from "@/lib/bff-client";
import {
  getOptionalSessionFromToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { requireSignIn } from "@/lib/require-sign-in";

export const dynamic = "force-dynamic";

export default async function FrcnReportsPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ report?: string | string[] }>;
}) {
  await requireSignIn();
  const { report } = await searchParams;
  const defaultReportId = typeof report === "string" ? report : null;
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const activeSession = getOptionalSessionFromToken(token);
  const workspaceId = activeSession?.workspace?.id;
  const workspaceName =
    activeSession?.workspace?.legalName ?? "Lagos Trading & Hospitality Ltd";
  const workspaceRc = activeSession?.workspace?.rcNumber ?? "RC 1482910";

  // The signed-in company's own letterhead, TIN and signatories; the sample company keeps its sample values.
  const company = workspaceId ? getCompanyProfile(workspaceId) : undefined;

  const periods = await fetchFiscalPeriods(workspaceId, token);
  const today = new Date().toISOString().slice(0, 10);
  const openOrLatest =
    periods.find((p) => p.startDate <= today && today <= p.endDate) ??
    periods.find((p) => p.status === "OPEN") ??
    periods.at(-1);
  if (!openOrLatest) {
    throw new Error("No fiscal periods configured for workspace.");
  }
  const rep = await fetchFrcnPackage(openOrLatest.id, workspaceId, token);
  if (rep.status !== 200 || !("trialBalance" in rep.body)) {
    throw new Error("Could not load FRCN statement package.");
  }

  return (
    <>
      <TopNavCapsule activeTab="reports" />
      <main id="main-content">
        <FrcnReportsDashboard
          periods={periods}
          initialPackage={rep.body}
          defaultReportId={defaultReportId}
          workspaceName={workspaceName}
          workspaceRc={workspaceRc}
          company={company}
        />
      </main>
    </>
  );
}
