import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

/** The signed-in company's own name, RC, TIN, address and signatories. */
async function handleGET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  return NextResponse.json(getCompanyProfile(auth.ctx.workspaceId));
}

export const GET = withPersistence(handleGET);
