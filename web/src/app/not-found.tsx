import Link from "next/link";
import React from "react";

export default function NotFound() {
  return (
    <main
      id="main-content"
      className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center px-4 text-center"
    >
      <div className="w-full rounded-2xl border border-borderSubtle bg-surface p-8 shadow-card">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-surfaceSubtle text-lg font-semibold text-ink">
          ₦
        </span>
        <h1 className="mt-4 text-2xl font-semibold text-ink">
          Page Not Found
        </h1>
        <p className="mt-2 text-sm text-mutedInk">
          That record or transaction route could not be found in NairaBooks.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/overview"
            className="inline-flex min-h-[44px] items-center rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:bg-primaryHover"
          >
            Back to Overview
          </Link>
          <Link
            href="/transactions"
            className="inline-flex min-h-[44px] items-center rounded-full border border-borderInteractive bg-surface px-5 py-2 text-sm font-medium text-ink hover:bg-surfaceAlt"
          >
            Open Transactions
          </Link>
        </div>
      </div>
    </main>
  );
}
