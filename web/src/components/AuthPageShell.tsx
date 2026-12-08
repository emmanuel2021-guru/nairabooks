import React from "react";
import Link from "next/link";

/** Plain header + centred content for the password pages. */
export function AuthPageShell({ children }: { readonly children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-surfaceAlt text-ink">
      <header className="nb-ios-glass sticky top-0 z-30 border-b border-borderSubtle/80">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="inline-flex min-h-[44px] items-center gap-2 text-base font-semibold text-ink">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand text-xs font-semibold text-white">
              ₦
            </span>
            <span>nairabooks</span>
          </Link>
          <Link
            href="/login"
            className="inline-flex min-h-[40px] items-center rounded-full border border-borderInteractive bg-surface px-4 py-1.5 text-sm font-medium text-ink shadow-card transition hover:bg-surfaceAlt"
          >
            Sign In
          </Link>
        </div>
      </header>
      <main id="main-content" className="px-4 py-10 sm:py-16">
        {children}
      </main>
    </div>
  );
}
