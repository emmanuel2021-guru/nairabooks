/**
 * Outgoing email (server only).
 *
 * - Production: sent through Resend's HTTP API when `RESEND_API_KEY` and
 *   `NAIRABOOKS_EMAIL_FROM` (e.g. `NairaBooks <no-reply@yourdomain.ng>`) are set.
 *   Without them, nothing is sent and callers fall back or report it.
 * - Development and tests: kept in a local outbox (the `email-outbox` document, newest
 *   first) and shown at `/dev/outbox`, so flows can be followed without a mail account.
 */
import { randomUUID } from "node:crypto";
import { readDocument, writeDocument } from "@/lib/persistence";

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  /** Display name before the configured sender address, e.g. "Bola Retail Billing". */
  readonly fromName?: string;
  readonly replyTo?: string;
}

export interface OutboxEmail extends EmailMessage {
  readonly id: string;
  readonly sentAt: string;
}

export type EmailResult =
  | { readonly ok: true; readonly provider: "resend" | "outbox"; readonly id: string }
  | { readonly ok: false; readonly error: string };

type EnvLike = Readonly<Record<string, string | undefined>>;

const OUTBOX_KEY = "email-outbox";
const OUTBOX_LIMIT = 50;
const RESEND_URL = "https://api.resend.com/emails";

export interface EmailDeliveryConfig {
  readonly provider: "resend" | "outbox" | "none";
  readonly from: string;
  readonly apiKey: string;
}

export function resolveEmailConfig(env: EnvLike = process.env): EmailDeliveryConfig {
  const apiKey = env.RESEND_API_KEY?.trim() ?? "";
  const from = env.NAIRABOOKS_EMAIL_FROM?.trim() ?? "";
  if (apiKey && from) return { provider: "resend", from, apiKey };
  if (env.NODE_ENV === "production") return { provider: "none", from: "", apiKey: "" };
  return { provider: "outbox", from: from || "NairaBooks <no-reply@nairabooks.local>", apiKey: "" };
}

/** Whether email can actually reach people (or the dev outbox) in this environment. */
export function isEmailDeliveryAvailable(env: EnvLike = process.env): boolean {
  return resolveEmailConfig(env).provider !== "none";
}

/** Base URL for links in emails: `NAIRABOOKS_APP_URL`, else the request's own origin. */
export function appBaseUrl(requestOrigin?: string, env: EnvLike = process.env): string {
  const configured = env.NAIRABOOKS_APP_URL?.trim() || env.NEXT_PUBLIC_APP_URL?.trim();
  return (configured || requestOrigin || "http://localhost:3000").replace(/\/+$/, "");
}

function sender(config: EmailDeliveryConfig, fromName?: string): string {
  if (!fromName) return config.from;
  const address = /<([^>]+)>/.exec(config.from)?.[1] ?? config.from;
  return `${fromName.replace(/[<>"]/g, "")} <${address}>`;
}

export async function sendEmail(message: EmailMessage, env: EnvLike = process.env): Promise<EmailResult> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to)) {
    return { ok: false, error: `'${message.to}' is not a valid email address.` };
  }
  const config = resolveEmailConfig(env);

  if (config.provider === "none") {
    return { ok: false, error: "Email delivery is not set up on this server." };
  }

  if (config.provider === "outbox") {
    const email: OutboxEmail = {
      ...message,
      fromName: message.fromName,
      id: randomUUID(),
      sentAt: new Date().toISOString(),
    };
    const outbox = readDocument<OutboxEmail[]>(OUTBOX_KEY) ?? [];
    writeDocument(OUTBOX_KEY, [email, ...outbox].slice(0, OUTBOX_LIMIT));
    console.info(`[nairabooks] email to ${message.to}: ${message.subject} (see /dev/outbox)`);
    return { ok: true, provider: "outbox", id: email.id };
  }

  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: sender(config, message.fromName),
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      return { ok: false, error: body.message || `The email service refused the message (${res.status}).` };
    }
    return { ok: true, provider: "resend", id: body.id ?? "" };
  } catch {
    return { ok: false, error: "Could not reach the email service. Please try again." };
  }
}

/** Dev outbox, newest first (empty in production). */
export function listOutbox(): readonly OutboxEmail[] {
  return readDocument<OutboxEmail[]>(OUTBOX_KEY) ?? [];
}

/** Escape text for the simple HTML bodies below. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** A plain branded HTML layout: a heading, paragraphs, and an optional button. */
export function simpleEmailHtml(input: {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly button?: { readonly label: string; readonly url: string };
  readonly footer?: string;
}): string {
  const p = input.paragraphs
    .map((t) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#1f2937">${escapeHtml(t)}</p>`)
    .join("");
  const button = input.button
    ? `<p style="margin:22px 0"><a href="${escapeHtml(input.button.url)}" style="background:#0f5132;color:#ffffff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:600;font-size:15px">${escapeHtml(input.button.label)}</a></p>
       <p style="margin:0 0 14px;font-size:13px;color:#6b7280">Or open this link: ${escapeHtml(input.button.url)}</p>`
    : "";
  const footer = input.footer
    ? `<p style="margin:24px 0 0;font-size:12px;color:#9ca3af">${escapeHtml(input.footer)}</p>`
    : "";
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px">
<h1 style="font-size:20px;margin:0 0 16px;color:#111827">${escapeHtml(input.heading)}</h1>${p}${button}${footer}</div>`;
}
