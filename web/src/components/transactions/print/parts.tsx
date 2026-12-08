/**
 * Shared pieces of the printed documents: the A4 paper, the company letterhead, a party
 * block, signature lines, and number/date/words formatting.
 */
import React from "react";
import type { CompanyProfile } from "@/lib/company-profile";
import type { TransactionRecord } from "@/components/transactions/transactions-data";

/** A customer, supplier or employee as their Admin record describes them (all optional). */
export interface PrintParty {
  readonly name: string;
  readonly details?: Readonly<Record<string, string | undefined>>;
}

export const naira = (amount: number) =>
  `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const clean = (v?: string) => (v ?? "").trim();

export function formatDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "1 Oct 2026" for narrow receipts. */
export function formatShortDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The editor fills an empty memo with "<type> recorded in NairaBooks"; that is not a note for anyone. */
export function userNotes(tx: TransactionRecord): string {
  const memo = clean(tx.memo);
  return /recorded in NairaBooks$/.test(memo) ? "" : memo;
}

export function statusStamp(tx: TransactionRecord): string {
  if (tx.status === "Voided") return "Void";
  if (tx.status === "Draft") return "Draft — not yet issued";
  return "";
}

const ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function underThousand(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds) parts.push(`${ONES[hundreds]} hundred`);
  if (rest) {
    const words = rest < 20 ? ONES[rest]! : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? `-${ONES[rest % 10]}` : ""}`;
    parts.push(hundreds ? `and ${words}` : words);
  }
  return parts.join(" ");
}

function wholeInWords(n: number): string {
  if (n === 0) return "zero";
  const scales: [number, string][] = [
    [1_000_000_000_000, "trillion"],
    [1_000_000_000, "billion"],
    [1_000_000, "million"],
    [1_000, "thousand"],
  ];
  const parts: string[] = [];
  let rest = n;
  for (const [size, name] of scales) {
    if (rest >= size) {
      parts.push(`${wholeInWords(Math.floor(rest / size))} ${name}`);
      rest %= size;
    }
  }
  if (rest) parts.push(rest < 100 && parts.length ? `and ${underThousand(rest)}` : underThousand(rest));
  return parts.join(", ").replace(/, and /g, " and ");
}

/** "Sixty-four thousand, five hundred naira only" — the amount-in-words line on vouchers and receipts. */
export function nairaInWords(amount: number): string {
  const kobo = Math.round(Math.abs(amount) * 100);
  const whole = Math.floor(kobo / 100);
  const k = kobo % 100;
  const text = `${wholeInWords(whole)} naira${k ? `, ${wholeInWords(k)} kobo` : ""} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The white A4 sheet. `.invoice-document` keeps it white in dark mode (globals.css). */
export function Paper({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <article
      aria-label={label}
      className="invoice-document mx-auto w-full max-w-[210mm] bg-white p-8 text-[13px] leading-relaxed text-slate-900 shadow-xl ring-1 ring-slate-900/10 sm:p-12 print:max-w-none print:p-0 print:shadow-none print:ring-0"
    >
      {children}
    </article>
  );
}

export interface MetaRow {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean;
}

/** Company letterhead on the left, document title and its numbers/dates on the right. */
export function Letterhead({
  company,
  title,
  stamp,
  meta,
}: {
  readonly company: CompanyProfile;
  readonly title: string;
  readonly stamp?: string;
  readonly meta: readonly MetaRow[];
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-slate-900 pb-6">
      <div className="min-w-0">
        <p className="text-2xl font-semibold tracking-tight">{company.legalName}</p>
        {company.address ? <p className="mt-1 text-slate-600">{company.address}</p> : null}
        <p className="mt-1 text-xs text-slate-600">
          {[company.rcNumber, company.tinNumber ? `TIN ${company.tinNumber}` : "", company.replyToEmail]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="text-right">
        <h1 className="text-3xl font-semibold uppercase tracking-wide">{title}</h1>
        {stamp ? <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-amber-700">{stamp}</p> : null}
        <dl className="mt-3 grid grid-cols-[auto_auto] justify-end gap-x-4 gap-y-0.5 text-xs">
          {meta
            .filter((m) => m.value)
            .map((m) => (
              <React.Fragment key={m.label}>
                <dt className="text-slate-500">{m.label}</dt>
                <dd className={`tabular-nums ${m.strong ? "font-semibold" : ""}`}>{m.value}</dd>
              </React.Fragment>
            ))}
        </dl>
      </div>
    </header>
  );
}

/** Address lines for a customer or supplier record (customers and vendors use different field names). */
export function partyAddressLines(party?: PrintParty): string[] {
  const d = party?.details ?? {};
  const contact = clean(d.billToContact) || clean(d.contactName);
  return [
    contact ? `Attn: ${contact}` : "",
    clean(d.billingAddress1) || clean(d.mailingAddress1),
    clean(d.cityStateZip),
    clean(d.country),
  ].filter(Boolean);
}

export function PartyBlock({
  heading,
  party,
  fallbackName,
  extra = [],
}: {
  readonly heading: string;
  readonly party?: PrintParty;
  readonly fallbackName: string;
  readonly extra?: readonly string[];
}) {
  const d = party?.details ?? {};
  const contact = [clean(d.email), clean(d.phone1)].filter(Boolean).join(" · ");
  return (
    <section aria-label={heading} className="mt-6">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{heading}</p>
      <p className="mt-1 text-base font-semibold">{party?.name || fallbackName}</p>
      {partyAddressLines(party).map((line) => (
        <p key={line} className="text-slate-700">
          {line}
        </p>
      ))}
      {clean(d.tinNumber) ? <p className="text-xs text-slate-600">TIN {clean(d.tinNumber)}</p> : null}
      {contact ? <p className="text-xs text-slate-600">{contact}</p> : null}
      {extra.filter(Boolean).map((line) => (
        <p key={line} className="text-xs text-slate-600">
          {line}
        </p>
      ))}
    </section>
  );
}

/** A right-aligned list of totals; the `strong` rows get a rule above them. */
export function TotalsBlock({
  rows,
  highlight,
}: {
  readonly rows: readonly { readonly label: string; readonly value: string; readonly strong?: boolean }[];
  readonly highlight?: { readonly label: string; readonly value: string };
}) {
  return (
    <section aria-label="Totals" className="mt-4 flex justify-end">
      <dl className="grid w-full max-w-[320px] grid-cols-[1fr_auto] gap-x-6 gap-y-1">
        {rows.map((r) => (
          <React.Fragment key={r.label}>
            <dt className={r.strong ? "border-t border-slate-900 pt-1 font-semibold" : "text-slate-600"}>{r.label}</dt>
            <dd className={`text-right tabular-nums ${r.strong ? "border-t border-slate-900 pt-1 font-semibold" : ""}`}>
              {r.value}
            </dd>
          </React.Fragment>
        ))}
        {highlight ? (
          <>
            <dt className="invoice-balance mt-2 rounded-l bg-slate-900 px-2 py-1.5 font-semibold text-white">
              {highlight.label}
            </dt>
            <dd className="invoice-balance mt-2 rounded-r bg-slate-900 px-2 py-1.5 text-right font-semibold tabular-nums text-white">
              {highlight.value}
            </dd>
          </>
        ) : null}
      </dl>
    </section>
  );
}

export function AmountInWords({ amount }: { readonly amount: number }) {
  return (
    <p className="mt-4 rounded border border-slate-300 px-3 py-2 text-xs">
      <span className="font-semibold uppercase tracking-wide text-slate-500">Amount in words: </span>
      {nairaInWords(amount)}
    </p>
  );
}

/** Blank lines for people to sign, e.g. Prepared by / Approved by / Received by. */
export function Signatures({ roles, names = {} }: { readonly roles: readonly string[]; readonly names?: Readonly<Record<string, string>> }) {
  return (
    <section aria-label="Signatures" className="mt-12 grid gap-8 text-xs" style={{ gridTemplateColumns: `repeat(${Math.min(roles.length, 4)}, minmax(0, 1fr))` }}>
      {roles.map((role) => (
        <div key={role}>
          <div className="flex h-10 items-end border-b border-dashed border-slate-400">
            {names[role] ? <span className="font-serif italic">{names[role]}</span> : null}
          </div>
          <p className="mt-1 font-semibold">{role}</p>
          <p className="text-slate-500">Signature &amp; date</p>
        </div>
      ))}
    </section>
  );
}

export function NotesFooter({
  left,
  notes,
  company,
  thanks = true,
}: {
  readonly left?: React.ReactNode;
  readonly notes: string;
  readonly company: CompanyProfile;
  readonly thanks?: boolean;
}) {
  return (
    <footer className="mt-10 grid gap-6 border-t border-slate-300 pt-6 text-xs text-slate-700 sm:grid-cols-2">
      <div>{left}</div>
      <div>
        {notes ? (
          <>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Notes</p>
            <p className="mt-1 whitespace-pre-line">{notes}</p>
          </>
        ) : null}
        {thanks ? <p className="mt-3">Thank you for your business.</p> : null}
        {company.replyToEmail ? <p>Questions: {company.replyToEmail}</p> : null}
      </div>
    </footer>
  );
}
