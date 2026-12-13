import { NextRequest, NextResponse } from "next/server";
import {
  authorizeApiRequest,
  changeFiscalYearStatusViaBff,
  closeRightsViaBff,
  extractSessionToken,
  listCloseRequestsViaBff,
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
  return NextResponse.json(
    { items, closeRequests: listCloseRequestsViaBff(auth.ctx.workspaceId), rights: closeRightsViaBff(auth.ctx) },
    { status: 200 },
  );
}

/**
 * Year-end close: `{ "periodId": "...", "action": "request-close" | "cancel-request" | "close" | "reopen" }`.
 * Who may do which is checked in changeFiscalYearStatusViaBff (close rights, two-person control).
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = await changeFiscalYearStatusViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const GET = withPersistence(handleGET);
export const POST = withPersistence(handlePOST);
