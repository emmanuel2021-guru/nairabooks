import { NextRequest, NextResponse } from "next/server";
import {
  authorizeApiRequest,
  extractSessionToken,
  memberControls,
  recordAuditTrailForMutation,
} from "@/lib/auth-bff";
import { cashMovement, type PostingTransactionInput } from "@/lib/posting-rules";
import {
  fetchJournalVouchers,
  postStandardTransactionViaBff,
  removeStandardTransactionViaBff,
} from "@/lib/bff-client";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

async function handleGET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const firstParam = request.nextUrl.searchParams.get("first");
  const parsedFirst = firstParam ? Number.parseInt(firstParam, 10) : 50;
  const first = Number.isFinite(parsedFirst) ? parsedFirst : 50;
  const rawToken = extractSessionToken(request) ?? undefined;
  const connection = await fetchJournalVouchers(first, auth.ctx.workspaceId, rawToken);
  return NextResponse.json(connection, { status: 200 });
}

const NAIRA = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Maker-checker on payments: money paid out above the member's approval limit can't be posted
 * by them. They save it as a draft and someone with a high enough limit posts it.
 */
function approvalLimitError(rawBody: string, workspaceId: string, userId: string) {
  const { approvalLimitNgn } = memberControls(workspaceId, userId);
  if (approvalLimitNgn === null) return null;
  let tx: unknown;
  try {
    tx = JSON.parse(rawBody);
  } catch {
    return null; // the posting itself reports malformed JSON
  }
  if (typeof tx !== "object" || tx === null) return null;
  const t = tx as Record<string, unknown>;
  const typeId = typeof t.typeId === "string" ? t.typeId : typeof t.transactionType === "string" ? t.transactionType : "";
  const { outNgn } = cashMovement({ ...(t as object), typeId } as unknown as PostingTransactionInput & { amountNgn?: number });
  if (outNgn <= approvalLimitNgn) return null;
  return {
    __typename: "AuthorizationError",
    code: "APPROVAL_LIMIT_EXCEEDED",
    message: `This pays out ${NAIRA(outNgn)}, above your ${NAIRA(approvalLimitNgn)} approval limit. Save it as a draft for someone with a higher limit to approve and post.`,
  };
}

async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const rawBody = await request.text();
  const overLimit = approvalLimitError(rawBody, auth.ctx.workspaceId, auth.ctx.userId);
  if (overLimit) return NextResponse.json(overLimit, { status: 403 });
  const rawToken = extractSessionToken(request) ?? undefined;
  const result = await postStandardTransactionViaBff(
    rawBody,
    auth.ctx.workspaceId,
    rawToken,
    auth.ctx.userId,
  );
  if (result.status === 201 && "voucherId" in result.body) {
    recordAuditTrailForMutation({
      workspaceId: auth.ctx.workspaceId,
      actorUserId: auth.ctx.userId,
      actorRole: auth.ctx.role,
      action: "POST_TRANSACTION",
      entityType: "TransactionRecord",
      entityId: result.body.voucherId,
      payload: {
        voucherNumber: result.body.voucherNumber,
        transactionType: result.body.transactionType,
        reference: result.body.reference,
        counterparty: result.body.counterparty,
        totalDebitNgn: result.body.totalDebitNgn,
      },
    });
  }
  return NextResponse.json(result.body, { status: result.status });
}

/** DELETE /api/transactions?id=<recordId>: reverse the deleted record's voucher. */
async function handleDELETE(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_POST");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const recordId = request.nextUrl.searchParams.get("id")?.trim();
  if (!recordId) {
    return NextResponse.json(
      { __typename: "ValidationError", code: "VALIDATION_ERROR", message: "Query parameter 'id' is required.", field: "id" },
      { status: 400 },
    );
  }
  const result = await removeStandardTransactionViaBff(recordId, auth.ctx.workspaceId, auth.ctx.userId);
  if (result.status === 200 && "reversedVoucherId" in result.body && result.body.reversedVoucherId) {
    recordAuditTrailForMutation({
      workspaceId: auth.ctx.workspaceId,
      actorUserId: auth.ctx.userId,
      actorRole: auth.ctx.role,
      action: "DELETE_TRANSACTION",
      entityType: "TransactionRecord",
      entityId: recordId,
      payload: { reversedVoucherId: result.body.reversedVoucherId },
    });
  }
  return NextResponse.json(result.body, { status: result.status });
}

export const GET = withPersistence(handleGET);
export const POST = withPersistence(handlePOST);
export const DELETE = withPersistence(handleDELETE);
