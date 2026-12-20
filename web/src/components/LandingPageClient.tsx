"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { MotionConfig, motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { Button, growPill } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NairaBooksLoader } from "@/components/NairaBooksLoader";
import { CashflowStorySection } from "@/components/landing/CashflowStorySection";
import { FeatureHighlights } from "@/components/landing/FeatureHighlights";
import { HeroSection } from "@/components/landing/HeroSection";
import { SectorAndFaqSections } from "@/components/landing/SectorAndFaqSections";
import { useRevealState } from "@/components/landing/SectionMotion";
import { riseIn, staggerChildren } from "@/lib/motion";
import type { AuthSessionPayload } from "@/types/auth";

const NAV_ITEMS = [
  { href: "#bookkeeping", label: "Product" },
  { href: "#reports-preview", label: "Reports" },
  { href: "#sectors", label: "Business types" },
  { href: "#faq", label: "Help" },
] as const;

const navLink = `inline-flex min-h-[44px] items-center rounded-lg px-3 py-1.5 text-sm font-medium text-ink ${growPill} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink`;

function GetStartedFooter({
  signedIn,
  showDemo,
  onPlayLoader,
}: {
  readonly signedIn: boolean;
  readonly showDemo: boolean;
  readonly onPlayLoader: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const state = useRevealState(ref, 0.3);
  return (
    <footer className="relative flex min-h-[300px] flex-col bg-surfaceAlt md:min-h-[560px]">
      <motion.div
        ref={ref}
        initial={false}
        animate={state}
        variants={staggerChildren(0.08)}
        className="mx-auto flex max-w-2xl flex-1 flex-col items-center justify-center px-4 py-20 text-center"
      >
        <motion.h2
          variants={riseIn}
          className="text-[32px] font-semibold leading-[1.15] text-ink sm:text-[40px] sm:leading-[48px]"
        >
          Get started for free
        </motion.h2>
        <motion.p variants={riseIn} className="mt-4 text-[17px] font-medium leading-[1.5] text-inkBody">
          {showDemo
            ? "Open a workspace in two minutes, or explore the sample Lagos business before adding your own records."
            : "Open a workspace in two minutes and start with your own records."}
        </motion.p>
        <motion.div variants={riseIn} className="mt-8 flex flex-col items-center gap-3 sm:flex-row">
          <Button asChild size="lg" className="w-[240px]">
            <Link href={signedIn ? "/overview" : "/signup"}>
              {signedIn ? "Open my workspace" : "Create Free Account"}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          {!signedIn && (
            <Button asChild size="lg" variant="ghost">
              <Link href="/login">Sign In</Link>
            </Button>
          )}
        </motion.div>
      </motion.div>

      <div className="mx-auto flex w-full max-w-7xl flex-col items-start justify-between gap-3 border-t border-borderSubtle px-4 py-6 sm:flex-row sm:items-center sm:px-6">
        <p className="text-[13px] font-medium text-inkBody">
          nairabooks · Clean bookkeeping built for Nigerian businesses
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] font-medium text-inkBody">
          <button
            type="button"
            onClick={onPlayLoader}
            className="min-h-[44px] opacity-70 transition-opacity duration-nb-fast ease-nb-standard hover:opacity-100"
          >
            Play loader
          </button>
          {showDemo && (
            <Link href="/overview" className="inline-flex min-h-[44px] items-center opacity-70 transition-opacity duration-nb-fast ease-nb-standard hover:opacity-100">
              Live Demo
            </Link>
          )}
          <Link href="/login" className="inline-flex min-h-[44px] items-center opacity-70 transition-opacity duration-nb-fast ease-nb-standard hover:opacity-100">
            Sign In
          </Link>
          <Link href="/signup" className="inline-flex min-h-[44px] items-center opacity-70 transition-opacity duration-nb-fast ease-nb-standard hover:opacity-100">
            Create Account
          </Link>
        </div>
      </div>
    </footer>
  );
}

export function LandingPageClient({
  activeSession,
  showDemo = false,
}: {
  readonly activeSession: AuthSessionPayload | null;
  /** Whether this server has the demo company (never on the live site unless switched on). */
  readonly showDemo?: boolean;
}) {
  const [loaderPreviewOpen, setLoaderPreviewOpen] = useState(false);
  const signedIn = Boolean(activeSession);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-canvas text-ink">
        <header className="sticky top-0 z-30 bg-canvas/90 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg text-[15px] font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <span
                aria-hidden="true"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white"
              >
                ₦
              </span>
              <span>nairabooks</span>
            </Link>

            <nav aria-label="Primary sections" className="hidden items-center gap-1 md:flex">
              {NAV_ITEMS.map((item) => (
                <a key={item.href} href={item.href} className={navLink}>
                  {item.label}
                </a>
              ))}
            </nav>

            <nav aria-label="Landing actions" className="flex items-center gap-1 sm:gap-2">
              {signedIn ? (
                <Button asChild size="sm">
                  <Link href="/overview">
                    Open Workspace
                    <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              ) : (
                <>
                  <Link href="/login" className={navLink}>
                    Sign In
                  </Link>
                  <Button asChild size="sm" className="min-h-[44px] px-4">
                    <Link href="/signup">Start Free</Link>
                  </Button>
                </>
              )}
            </nav>
          </div>
        </header>

        <main id="main-content">
          <div id="top" className="scroll-mt-20">
            <HeroSection signedIn={signedIn} showDemo={showDemo} />
          </div>

          <FeatureHighlights />

          <div className="mt-20 md:mt-[140px]">
            <CashflowStorySection />
          </div>

          <SectorAndFaqSections />
        </main>

        <GetStartedFooter signedIn={signedIn} showDemo={showDemo} onPlayLoader={() => setLoaderPreviewOpen(true)} />

        <Dialog open={loaderPreviewOpen} onOpenChange={setLoaderPreviewOpen}>
          <DialogContent className="max-w-lg rounded-2xl border-borderSubtle bg-surface p-5">
            <DialogHeader>
              <DialogTitle className="text-lg text-ink">NairaBooks route loader</DialogTitle>
              <DialogDescription className="text-xs text-mutedInk">
                Every time a route opens, NairaBooks picks a fresh animated scene.
              </DialogDescription>
            </DialogHeader>
            <NairaBooksLoader compact />
          </DialogContent>
        </Dialog>
      </div>
    </MotionConfig>
  );
}
