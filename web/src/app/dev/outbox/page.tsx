import { notFound } from "next/navigation";
import { listOutbox, resolveEmailConfig } from "@/lib/email";
import { ensureHydrated } from "@/lib/persistence";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Dev email outbox — NairaBooks",
  robots: { index: false, follow: false },
};

const LINK = /(https?:\/\/[^\s]+)/g;

/** Development only: emails the app "sent" while no email service is configured. */
export default async function DevOutboxPage() {
  if (resolveEmailConfig().provider !== "outbox") notFound();
  await ensureHydrated();
  const emails = listOutbox();

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-ink">Dev email outbox</h1>
        <p className="text-sm text-mutedInk">
          No email service is set up, so the app keeps outgoing emails here instead of sending them
          (newest first, last 50). Set <code>RESEND_API_KEY</code> and <code>NAIRABOOKS_EMAIL_FROM</code>{" "}
          to send real email. This page does not exist in production.
        </p>
      </header>

      {emails.length === 0 ? (
        <p className="rounded-2xl border border-borderSubtle bg-surface p-5 text-sm text-mutedInk">
          No emails yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {emails.map((e) => (
            <li key={e.id} className="rounded-2xl border border-borderSubtle bg-surface p-5 text-sm">
              <p className="text-xs text-mutedInk">
                {new Date(e.sentAt).toLocaleString("en-NG")} · To <strong className="text-ink">{e.to}</strong>
                {e.fromName ? ` · From ${e.fromName}` : ""}
                {e.replyTo ? ` · Reply-to ${e.replyTo}` : ""}
              </p>
              <h2 className="mt-1 font-semibold text-ink">{e.subject}</h2>
              <div className="mt-2 whitespace-pre-wrap text-inkBody">
                {e.text.split(LINK).map((part, i) =>
                  /^https?:\/\//.test(part) ? (
                    <a key={i} href={part} className="break-all text-ink underline">
                      {part}
                    </a>
                  ) : (
                    <span key={i}>{part}</span>
                  ),
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
