import { cookies } from "next/headers";
import { JournalRegister } from "@/components/JournalRegister";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import {
  fetchFiscalPeriods,
  fetchJournalVouchers,
} from "@/lib/bff-client";
import {
  getOptionalSessionFromToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth-bff";
import { requireSignIn } from "@/lib/require-sign-in";

export const dynamic = "force-dynamic";

export default async function JournalVouchersPage() {
  await requireSignIn();
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const activeSession = getOptionalSessionFromToken(token);
  const workspaceId = activeSession?.workspace?.id;

  const [periods, connection] = await Promise.all([
    fetchFiscalPeriods(workspaceId, token),
    fetchJournalVouchers(25, workspaceId, token),
  ]);

  return (
    <>
      <TopNavCapsule activeTab="books" />
      <main id="main-content">
        <JournalRegister
          periods={periods}
          initialVouchers={connection.edges}
        />
      </main>
    </>
  );
}
