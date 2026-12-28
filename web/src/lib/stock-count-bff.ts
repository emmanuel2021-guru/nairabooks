/**
 * Stock counts on the server: checked before one is posted, whether the preparer posts it or someone
 * approves one submitted to them. Follows journal approval (journal-bff.ts): the approver is the
 * signed-in member, stock written off must be within their approval limit, the member who submitted a
 * count can't approve it, and every approval goes on the audit trail. Posting is POST /api/transactions.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { readDocument } from "@/lib/persistence";
import { isPostingTransaction, type PostingStockItem, type PostingTransactionInput } from "@/lib/posting-rules";
import { stockCountPostProblem, stockWrittenOffNgn } from "@/lib/stock-count-costing";
import { STOCK_COUNT_TYPE, isStockCountAwaitingApproval } from "@/lib/stock-count-posting";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

export interface StockCountApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** Posted by the person who prepared it, without a second person. */
  readonly selfApproved: boolean;
}

interface Refusal {
  readonly status: number;
  readonly body: { readonly code: string; readonly message: string };
}

const fail = (status: number, code: string, message: string): Refusal => ({ status, body: { code, message } });
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function saved(workspaceId: string): { readonly items: PostingStockItem[]; readonly history: TransactionRecord[] } {
  const read = (name: string) => {
    const raw = readDocument<unknown>(`records:${name}:${workspaceId}`);
    return Array.isArray(raw) ? raw.filter((r) => typeof r === "object" && r !== null) : [];
  };
  return {
    items: (read("admin-records") as PostingStockItem[]).filter((r) => r.module === "inventory"),
    history: (read("transactions") as TransactionRecord[]).filter((t) => typeof t.typeId === "string" && typeof t.date === "string"),
  };
}

/** Why this member can't put this stock count in the books themselves, or null. */
export function stockCountMemberProblem(workspaceId: string, userId: string, tx: PostingTransactionInput | null): Refusal | null {
  if (!tx || typeof tx !== "object" || tx.typeId !== STOCK_COUNT_TYPE || !isPostingTransaction(tx)) return null;
  const { items, history } = saved(workspaceId);
  // The saved count says who submitted it, whatever the browser sent.
  const waiting = history.find((t) => t.id === tx.id);
  if (waiting && isStockCountAwaitingApproval(waiting) && waiting.details?.submittedById === userId) {
    return fail(403, "SELF_APPROVAL", "You submitted this stock count, so someone else has to approve it.");
  }
  const { approvalLimitNgn } = memberControls(workspaceId, userId);
  if (approvalLimitNgn === null) return null;
  const writtenOff = stockWrittenOffNgn(tx, items, history);
  return writtenOff > approvalLimitNgn
    ? fail(
        403,
        "APPROVAL_LIMIT_EXCEEDED",
        `This writes off ${naira(writtenOff)} of stock, above your ${naira(approvalLimitNgn)} approval limit. It needs someone with a higher limit to approve it.`,
      )
    : null;
}

export async function approveStockCountViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<Refusal | { readonly status: 200; readonly body: StockCountApproval }> {
  let count: TransactionRecord | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown } | null;
    count = obj?.record && typeof obj.record === "object" ? (obj.record as TransactionRecord) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!count || typeof count.id !== "string" || !count.id || typeof count.date !== "string" || !Array.isArray(count.lineItems)) {
    return fail(400, "VALIDATION_ERROR", "The stock count to approve is missing.");
  }
  if (count.typeId !== STOCK_COUNT_TYPE) return fail(422, "NOT_A_STOCK_COUNT", "Only stock counts are approved here.");
  if (count.status === "Voided") return fail(422, "VOIDED", "This stock count was voided.");

  const asPosted = { ...count, status: "Posted" as const };
  const { items, history } = saved(ctx.workspaceId);
  const problem = stockCountPostProblem(asPosted, items, history);
  if (problem) return fail(problem.code === "STOCK_CHANGED" ? 409 : 422, problem.code, problem.message);

  const submitted = [history.find((t) => t.id === count.id), count].filter((t) => t && isStockCountAwaitingApproval(t));
  if (submitted.some((t) => t?.details?.submittedById === ctx.userId)) {
    return fail(403, "SELF_APPROVAL", "You submitted this stock count, so someone else has to approve it.");
  }
  const refused = stockCountMemberProblem(ctx.workspaceId, ctx.userId, asPosted);
  if (refused) return refused;

  const approval: StockCountApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: submitted.length === 0,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_STOCK_COUNT",
    entityType: "TransactionRecord",
    entityId: count.id,
    payload: {
      reference: count.reference ?? "",
      writtenOffNgn: stockWrittenOffNgn(asPosted, items, history),
      submittedBy: count.details?.submittedBy ?? "",
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
