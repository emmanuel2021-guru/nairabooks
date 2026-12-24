import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { approveRequisitionViaBff } from "@/lib/requisition-approval-bff";

export const dynamic = "force-dynamic";

/** Approve a purchase request batch waiting for approval: `{ "record": { ...the batch } }`. */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = approveRequisitionViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
