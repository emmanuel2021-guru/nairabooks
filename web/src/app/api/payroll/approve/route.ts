import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { approvePayrollBatchViaBff } from "@/lib/payroll-batch-bff";

export const dynamic = "force-dynamic";

/**
 * Check and approve a payroll batch or a single payslip: `{ "record": { ...the record } }`. 200 with the approval
 * stamp; 403 SELF_APPROVAL when the signed-in member submitted it; 403 APPROVAL_LIMIT_EXCEEDED
 * above their limit; 409 ALREADY_PAID when someone on it was already paid for the month.
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const result = approvePayrollBatchViaBff(auth.ctx, await request.text());
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
