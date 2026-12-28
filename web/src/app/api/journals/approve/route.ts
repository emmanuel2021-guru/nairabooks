import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { approveJournalViaBff } from "@/lib/journal-bff";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

/**
 * Approve a General Journal: `{ "record": { ...the journal } }`. 200 with the approval stamp;
 * 403 SELF_APPROVAL when the signed-in member submitted it, or APPROVAL_LIMIT_EXCEEDED; 422 when
 * it can't be posted yet.
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = await approveJournalViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
