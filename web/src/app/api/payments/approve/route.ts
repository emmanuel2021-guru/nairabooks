import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { approveSupplierPaymentViaBff } from "@/lib/supplier-payment-bff";

export const dynamic = "force-dynamic";

/**
 * Approve a supplier payment: `{ "record": { ...the payment } }`. 200 with the approval stamp
 * when what leaves the bank is within the signed-in member's approval limit; 403
 * APPROVAL_LIMIT_EXCEEDED when it needs someone with a higher limit.
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = approveSupplierPaymentViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
