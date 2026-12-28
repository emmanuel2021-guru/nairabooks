/**
 * Builds on the server: checked before one is posted, whether the preparer posts it or someone
 * approves one submitted to them. Same shape as stock counts (stock-count-bff.ts): the approver is
 * the signed-in member, the build must be within their approval limit, the member who submitted it
 * can't approve it, and every approval goes on the audit trail. Posting is POST /api/transactions.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { buildPostProblem, buildSizeNgn } from "@/lib/build-costing";
import { BUILD_TYPE, isBuildAwaitingApproval } from "@/lib/build-posting";
import { readDocument } from "@/lib/persistence";
import { isPostingTransaction, type PostingStockItem, type PostingTransactionInput } from "@/lib/posting-rules";
import type { StockCountApproval } from "@/lib/stock-count-bff";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

interface Refusal {
  readonly status: number;
  readonly body: { readonly code: string; readonly message: string };
}

const fail = (status: number, code: string, message: string): Refusal => ({ status, body: { code, message } });
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SELF = "You submitted this build, so someone else has to approve it.";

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

/** Why this member can't put this build in the books themselves, or null. */
export function buildMemberProblem(workspaceId: string, userId: string, tx: PostingTransactionInput | null): Refusal | null {
  if (!tx || typeof tx !== "object" || tx.typeId !== BUILD_TYPE || !isPostingTransaction(tx)) return null;
  const { items, history } = saved(workspaceId);
  // The saved build says who submitted it, whatever the browser sent.
  const waiting = history.find((t) => t.id === tx.id);
  if (waiting && isBuildAwaitingApproval(waiting) && waiting.details?.submittedById === userId) return fail(403, "SELF_APPROVAL", SELF);
  const { approvalLimitNgn } = memberControls(workspaceId, userId);
  if (approvalLimitNgn === null) return null;
  const size = buildSizeNgn(tx, items, history);
  return size > approvalLimitNgn
    ? fail(
        403,
        "APPROVAL_LIMIT_EXCEEDED",
        `This build moves ${naira(size)} of stock, above your ${naira(approvalLimitNgn)} approval limit. It needs someone with a higher limit to approve it.`,
      )
    : null;
}

export async function approveBuildViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<Refusal | { readonly status: 200; readonly body: StockCountApproval }> {
  let build: TransactionRecord | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown } | null;
    build = obj?.record && typeof obj.record === "object" ? (obj.record as TransactionRecord) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!build || typeof build.id !== "string" || !build.id || typeof build.date !== "string" || !Array.isArray(build.lineItems)) {
    return fail(400, "VALIDATION_ERROR", "The build to approve is missing.");
  }
  if (build.typeId !== BUILD_TYPE) return fail(422, "NOT_A_BUILD", "Only builds are approved here.");
  if (build.status === "Voided") return fail(422, "VOIDED", "This build was voided.");

  const asPosted = { ...build, status: "Posted" as const };
  const { items, history } = saved(ctx.workspaceId);
  const problem = buildPostProblem(asPosted, items, history);
  if (problem) return fail(problem.code === "STOCK_CHANGED" ? 409 : 422, problem.code, problem.message);

  const submitted = [history.find((t) => t.id === build.id), build].filter((t) => t && isBuildAwaitingApproval(t));
  if (submitted.some((t) => t?.details?.submittedById === ctx.userId)) return fail(403, "SELF_APPROVAL", SELF);
  const refused = buildMemberProblem(ctx.workspaceId, ctx.userId, asPosted);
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
    action: "APPROVE_BUILD",
    entityType: "TransactionRecord",
    entityId: build.id,
    payload: {
      reference: build.reference ?? "",
      valueNgn: buildSizeNgn(asPosted, items, history),
      submittedBy: build.details?.submittedBy ?? "",
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
