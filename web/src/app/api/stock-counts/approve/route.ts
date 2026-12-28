import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { approveStockCountViaBff } from "@/lib/stock-count-bff";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

/**
 * Approve a stock count: `{ "record": { ...the count sheet } }`. 200 with the approval stamp;
 * 403 SELF_APPROVAL when the signed-in member submitted it, or APPROVAL_LIMIT_EXCEEDED; 422 when
 * it can't be posted yet; 409 STOCK_CHANGED when stock moved since the sheet was worked out.
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = await approveStockCountViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
