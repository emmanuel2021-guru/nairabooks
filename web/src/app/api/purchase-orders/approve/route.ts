import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { approvePurchaseOrderViaBff } from "@/lib/purchase-order-approval-bff";

export const dynamic = "force-dynamic";

/**
 * Issue (or approve) a purchase order: `{ "record": { ...the order } }`. 200 with the approval
 * stamp when the order is within the signed-in member's approval limit; 403
 * APPROVAL_LIMIT_EXCEEDED when it needs someone with a higher limit.
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = approvePurchaseOrderViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
