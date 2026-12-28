import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { approveStaffTicketViaBff } from "@/lib/staff-ticket-bff";

export const dynamic = "force-dynamic";

/**
 * Approve a staff time / expense ticket: `{ "record": { ...the ticket } }`. 200 with the
 * approval stamp; 403 SELF_APPROVAL when the signed-in member submitted it; 422 when it isn't
 * a ticket waiting for approval.
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = approveStaffTicketViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
