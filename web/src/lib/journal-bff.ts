/**
 * General Journals on the server: checked before one is posted, whether the preparer posts it or
 * someone approves one submitted to them. Follows payroll approval (payroll-batch-bff.ts): the
 * approver is the signed-in member (never a name sent by the browser), money leaving the bank must
 * be within their approval limit, the member who submitted a journal can't approve it, and every
 * approval goes on the audit trail. Posting it is the usual POST /api/transactions.
 */
import { memberControls, recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { fetchChartOfAccounts } from "@/lib/bff-client";
import {
  isJournalAwaitingApproval,
  isProtectedFromJournals,
  journalMoneyOut,
  journalPostingProblem,
  protectedAccountMessage,
  type JournalPostingLine,
} from "@/lib/journal-posting";
import { readDocument } from "@/lib/persistence";
import { computeRecordTotals } from "@/lib/posting-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

export interface JournalApproval {
  readonly approvedBy: string;
  readonly approvedById: string;
  readonly approvedAt: string;
  /** Posted by the person who prepared it, without a second person. */
  readonly selfApproved: boolean;
}

type Result<T> =
  | { readonly status: 200; readonly body: T }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

function fail<T>(status: number, code: string, message: string): Result<T> {
  return { status, body: { code, message } };
}

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function savedJournal(workspaceId: string, id: string): TransactionRecord | undefined {
  const raw = readDocument<unknown>(`records:transactions:${workspaceId}`);
  return (Array.isArray(raw) ? (raw as TransactionRecord[]) : []).find((t) => t?.id === id);
}

/** Why this member can't post a journal taking this much out of the bank, or null. */
export async function journalLimitProblem(
  workspaceId: string,
  userId: string,
  lines: readonly JournalPostingLine[],
): Promise<string | null> {
  const { approvalLimitNgn } = memberControls(workspaceId, userId);
  if (approvalLimitNgn === null) return null;
  const out = journalMoneyOut(lines, await fetchChartOfAccounts(workspaceId));
  return out > approvalLimitNgn
    ? `This journal takes ${naira(out)} out of the bank, above your ${naira(approvalLimitNgn)} approval limit. It needs someone with a higher limit to approve it.`
    : null;
}

/** An entry posted straight to the ledger API: what a General Journal would refuse, it refuses. */
export async function manualVoucherProblem(
  workspaceId: string,
  userId: string,
  rawJsonText: string,
): Promise<{ readonly status: number; readonly body: { readonly __typename: string; readonly code: string; readonly message: string } } | null> {
  let lines: readonly { accountId?: unknown; debitAmount?: unknown; creditAmount?: unknown }[] = [];
  try {
    const obj = JSON.parse(rawJsonText) as { lines?: unknown } | null;
    if (Array.isArray(obj?.lines)) lines = (obj.lines as unknown[]).filter((l): l is object => typeof l === "object" && l !== null);
  } catch {
    return null; // the posting itself reports malformed JSON
  }
  const chart = await fetchChartOfAccounts(workspaceId);
  const byId = new Map(chart.map((a) => [a.id, a]));
  for (const [i, l] of lines.entries()) {
    const account = byId.get(String(l.accountId));
    if (account && isProtectedFromJournals(account)) {
      return { status: 422, body: { __typename: "ValidationError", code: "VALIDATION_ERROR", message: protectedAccountMessage(i + 1, account) } };
    }
  }
  const message = await journalLimitProblem(
    workspaceId,
    userId,
    lines.map((l) => ({
      accountCode: byId.get(String(l.accountId))?.code ?? "",
      debitNgn: Number(l.debitAmount) || 0,
      creditNgn: Number(l.creditAmount) || 0,
    })),
  );
  return message ? { status: 403, body: { __typename: "AuthorizationError", code: "APPROVAL_LIMIT_EXCEEDED", message } } : null;
}

export async function approveJournalViaBff(
  ctx: AuthorizedActorContext,
  rawJsonText: string,
  now: Date = new Date(),
): Promise<Result<JournalApproval>> {
  let journal: TransactionRecord | null = null;
  try {
    const obj = JSON.parse(rawJsonText) as { record?: unknown } | null;
    journal = obj?.record && typeof obj.record === "object" ? (obj.record as TransactionRecord) : null;
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!journal || typeof journal.id !== "string" || !journal.id || !Array.isArray(journal.lineItems)) {
    return fail(400, "VALIDATION_ERROR", "The journal to approve is missing.");
  }
  if (journal.typeId !== "general-journal") return fail(422, "NOT_A_JOURNAL", "Only journals are approved here.");
  if (journal.status === "Voided") return fail(422, "VOIDED", "This journal was voided.");
  const problem = journalPostingProblem(journal.lineItems, await fetchChartOfAccounts(ctx.workspaceId));
  if (problem) return fail(422, "INCOMPLETE", problem);
  if (!computeRecordTotals(journal).isBalanced) return fail(422, "INCOMPLETE", "Debits and credits must be equal before it is posted.");

  // The saved journal says who submitted it, whatever the browser sent.
  const submitters = [savedJournal(ctx.workspaceId, journal.id), journal]
    .filter((t) => t && isJournalAwaitingApproval(t))
    .map((t) => t?.details?.submittedById);
  if (submitters.includes(ctx.userId)) {
    return fail(403, "SELF_APPROVAL", "You submitted this journal, so someone else has to approve it.");
  }
  const overLimit = await journalLimitProblem(ctx.workspaceId, ctx.userId, journal.lineItems);
  if (overLimit) return fail(403, "APPROVAL_LIMIT_EXCEEDED", overLimit);

  const approval: JournalApproval = {
    approvedBy: ctx.fullName || ctx.email || "A team member",
    approvedById: ctx.userId,
    approvedAt: now.toISOString(),
    selfApproved: submitters.length === 0,
  };
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "APPROVE_JOURNAL",
    entityType: "TransactionRecord",
    entityId: journal.id,
    payload: {
      reference: journal.reference ?? "",
      totalNgn: computeRecordTotals(journal).grandTotal,
      submittedBy: journal.details?.submittedBy ?? "",
      selfApproved: approval.selfApproved,
    },
  });
  return { status: 200, body: approval };
}
