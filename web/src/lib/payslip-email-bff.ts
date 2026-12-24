/**
 * Emailing a posted payslip to the employee it is for (their email in Admin → Employees, never an
 * address sent by the browser). Follows the remittance advice (supplier-payment-bff.ts): same
 * checks, log and audit trail, and a clear refusal when email isn't set up on the server.
 */
import { recordAuditTrailForMutation, type AuthorizedActorContext } from "@/lib/auth-bff";
import { getCompanyProfile } from "@/lib/company-profile";
import { isEmailDeliveryAvailable, sendEmail, simpleEmailHtml } from "@/lib/email";
import { readDocument, writeDocument } from "@/lib/persistence";
import { computePayslip, isPostingTransaction } from "@/lib/posting-rules";
import type { AdminRecord } from "@/components/admin/admin-maintain-data";
import { payslipKind, periodLabel } from "@/components/transactions/payroll-batch-rules";
import { payslipYearToDate } from "@/components/transactions/payslip-rules";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

export interface PayslipEmailed {
  readonly payslipRef: string;
  readonly sentTo: string;
  readonly sentAt: string;
}

type Result =
  | { readonly status: 200; readonly body: PayslipEmailed }
  | { readonly status: number; readonly body: { readonly code: string; readonly message: string } };

const fail = (status: number, code: string, message: string): Result => ({ status, body: { code, message } });

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]).filter(Boolean) : []);

export async function emailPayslipViaBff(ctx: AuthorizedActorContext, rawJsonText: string, now: Date = new Date()): Promise<Result> {
  let transactionId = "";
  try {
    const obj = JSON.parse(rawJsonText) as { transactionId?: unknown } | null;
    transactionId = typeof obj?.transactionId === "string" ? obj.transactionId : "";
  } catch {
    return fail(400, "VALIDATION_ERROR", "Malformed JSON payload.");
  }
  if (!transactionId) return fail(400, "VALIDATION_ERROR", "transactionId is required.");
  if (!isEmailDeliveryAvailable()) {
    return fail(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server yet, so payslips can't be emailed. Print the payslip or save it as a PDF instead.");
  }

  const transactions = list<TransactionRecord>(readDocument<unknown>(`records:transactions:${ctx.workspaceId}`));
  const slip = transactions.find((t) => t.id === transactionId);
  if (!slip) return fail(404, "NOT_FOUND", "That payslip hasn't reached the server yet. Try again in a moment.");
  if (slip.typeId !== "payroll-entry") return fail(422, "NOT_A_PAYSLIP", "Only payslips can be emailed here.");
  if (!isPostingTransaction(slip)) {
    return fail(422, "NOT_POSTED", "Drafts, voided payslips and payslips waiting for approval can't be emailed. Post it first.");
  }

  const employees = list<AdminRecord>(readDocument<unknown>(`records:admin-records:${ctx.workspaceId}`)).filter((r) => r.module === "employees");
  const plainName = slip.counterparty.split("—")[0]!.trim().toLowerCase();
  // Pay is private: a payslip linked to a staff record goes to that person only, never to a namesake.
  const employee = slip.counterpartyId
    ? employees.find((e) => e.id === slip.counterpartyId)
    : employees.find((e) => e.name.trim().toLowerCase() === plainName);
  const to = employee?.details?.email?.trim() ?? "";
  if (!employee || !to) return fail(422, "NO_EMPLOYEE_EMAIL", `${slip.counterparty} has no email address. Add one in Admin → Employees.`);

  const pay = computePayslip(slip.details);
  const ytd = payslipYearToDate(slip, transactions.filter((t) => Array.isArray(t.lineItems)));
  const company = getCompanyProfile(ctx.workspaceId);
  const period = periodLabel(slip.details?.payPeriod || slip.date.slice(0, 7));
  const olderBonus = payslipKind(slip.details?.payFrequency) === "bonus" && pay.bonus === 0;
  const rows = (items: readonly (readonly [string, number])[]) => items.filter(([, n]) => n > 0).map(([what, n]) => `• ${what}: ${naira(n)}`);
  const paragraphs = [
    `Dear ${employee.name},`,
    `This is your payslip ${slip.reference} from ${company.legalName} for ${period}, paid on ${longDate(slip.date)}.`,
    ...rows([
      ["Basic salary", pay.basic],
      ["Housing allowance", pay.housing],
      ["Transport allowance", pay.transport],
      [olderBonus ? "Bonus" : "Other allowances", pay.other],
      ["Overtime", pay.overtime],
      ["Bonus", pay.bonus],
    ]),
    `Gross pay: ${naira(pay.gross)}.`,
    ...rows([
      ["PAYE tax", pay.paye],
      ["Pension", pay.employeePension],
      ["NHF", pay.nhf],
      ["Loan repayment", pay.loanRepayment],
      ["Union dues", pay.unionDues],
      [slip.details?.otherDeductionFor?.trim() || "Other deduction", pay.otherDeduction],
    ]),
    `Net pay: ${naira(pay.netPay)}.`,
    pay.employerPension > 0 ? `Your employer also paid ${naira(pay.employerPension)} into your pension, on top of your pay.` : "",
    `So far in ${ytd.year}: gross pay ${naira(ytd.gross)}, PAYE ${naira(ytd.paye)}, pension ${naira(ytd.pension)}, net pay ${naira(ytd.net)}.`,
    company.replyToEmail ? "If you have any questions, reply to this email." : "",
    company.senderName,
  ].filter(Boolean);

  const sent = await sendEmail({
    to,
    // No amounts in the subject: it can show on a locked phone.
    subject: `Your payslip for ${period} from ${company.legalName}`,
    text: paragraphs.join("\n\n"),
    html: simpleEmailHtml({
      heading: `Payslip ${slip.reference}`,
      paragraphs,
      footer: [company.legalName, company.address].filter(Boolean).join(" · "),
    }),
    fromName: company.senderName,
    ...(company.replyToEmail ? { replyTo: company.replyToEmail } : {}),
  });
  if (!sent.ok) return fail(502, "EMAIL_FAILED", `The payslip could not be emailed: ${sent.error}`);

  const sentAt = now.toISOString();
  const logKey = `payslip-emails:${ctx.workspaceId}`;
  writeDocument(logKey, { ...(readDocument<Record<string, string>>(logKey) ?? {}), [slip.id]: sentAt });
  recordAuditTrailForMutation({
    workspaceId: ctx.workspaceId,
    actorUserId: ctx.userId,
    actorRole: ctx.role,
    action: "PAYSLIP_EMAILED",
    entityType: "Transaction",
    entityId: slip.id,
    payload: { payslipRef: slip.reference, sentTo: to },
  });
  return { status: 200, body: { payslipRef: slip.reference, sentTo: to, sentAt } };
}
