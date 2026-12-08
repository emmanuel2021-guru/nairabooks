import { NextRequest, NextResponse } from "next/server";
import {
  authorizeApiRequest,
  changeFiscalYearStatusViaBff,
  extractSessionToken,
} from "@/lib/auth-bff";
import { fetchFiscalPeriods } from "@/lib/bff-client";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

async function handleGET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const rawToken = extractSessionToken(request) ?? undefined;
  const items = await fetchFiscalPeriods(auth.ctx.workspaceId, rawToken);
  return NextResponse.json({ items }, { status: 200 });
}

/** Year-end close or reopen: `{ "periodId": "...", "action": "close" | "reopen" }`. */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_PERIOD_CLOSE");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = await changeFiscalYearStatusViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const GET = withPersistence(handleGET);
export const POST = withPersistence(handlePOST);
