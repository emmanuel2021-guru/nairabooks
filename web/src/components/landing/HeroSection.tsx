"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, BookOpenText, ReceiptText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CowrieField } from "@/components/landing/CowrieField";
import { ProductPreviewWindow } from "@/components/landing/ProductPreviewWindow";
import { LOOP_STAGGER } from "@/lib/motion";

/**
 * Inline headline icon: pops in once (scale 0.8 → 1, 300ms, ease-in, 200ms delay), then
 * floats ±4px and rocks ±6° on a 1s alternating loop. Decorative only.
 */
function HeadlineIcon({
  icon: Icon,
  tone,
  loopDelay,
}: {
  readonly icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  readonly tone: string;
  readonly loopDelay: number;
}) {
  const style = { animationDelay: `${loopDelay}s` };
  return (
    <span aria-hidden="true" className={`ml-2 mr-1 inline-flex align-baseline sm:ml-3 ${tone}`}>
      <span className="inline-flex animate-nb-appear motion-reduce:animate-none">
        <span className="inline-flex animate-nb-float motion-reduce:animate-none" style={style}>
          <span className="inline-flex animate-nb-rock motion-reduce:animate-none" style={style}>
            <Icon className="h-10 w-10 sm:h-[57px] sm:w-[57px]" strokeWidth={2.4} />
          </span>
        </span>
      </span>
    </span>
  );
}

export function HeroSection({
  signedIn,
  showDemo,
}: {
  readonly signedIn: boolean;
  readonly showDemo: boolean;
}) {

  return (
    <section aria-labelledby="hero-title" className="relative">
      <div
        className="flex flex-col items-center px-4 pb-[60px] pt-12 text-center md:pt-20"
      >
        <h1
          id="hero-title"
          style={{ animationDelay: "50ms" }}
          className="animate-nb-drop motion-reduce:animate-none max-w-[880px] text-[40px] font-semibold leading-[1] text-ink sm:text-[64px]"
        >
          Your
          <HeadlineIcon icon={BookOpenText} tone="text-accentRed" loopDelay={LOOP_STAGGER[0]} />
          books &amp;
          <HeadlineIcon icon={ReceiptText} tone="text-accentGreen" loopDelay={LOOP_STAGGER[1]} />
          taxes, handled the Nigerian way
        </h1>

        <p
          style={{ animationDelay: "130ms" }}
          className="animate-nb-drop motion-reduce:animate-none mt-6 max-w-[588px] text-[17px] font-medium leading-[1.5] text-inkBody"
        >
          Record sales, bills and payroll in plain words. NairaBooks keeps balanced IFRS books,
          sets VAT and withholding tax aside, and builds your FRCN reports for you.
        </p>

        <div
          style={{ animationDelay: "210ms" }}
          className="animate-nb-drop motion-reduce:animate-none mt-8 flex flex-col items-center gap-3 sm:flex-row"
        >
          {signedIn ? (
            <Button asChild size="lg" className="w-[240px]">
              <Link href="/overview">
                Open my workspace
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          ) : (
            <Button asChild size="lg" className="w-[240px]">
              <Link href="/signup">
                <span
                  aria-hidden="true"
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white/15 text-[11px] font-bold"
                >
                  ₦
                </span>
                Get Started Free
              </Link>
            </Button>
          )}
          {showDemo && (
            <Button asChild variant="ghost" size="lg">
              <Link href="/overview">Try Live Demo</Link>
            </Button>
          )}
        </div>
      </div>

      {/* Product window over the cowrie field */}
      <div id="live-preview" className="relative mt-4 flex w-full scroll-mt-20 sm:mt-10">
        <CowrieField className="top-10 sm:top-16" />
        <div
          style={{ animationDelay: "400ms" }}
          className="animate-nb-rise motion-reduce:animate-none relative z-10 mx-auto w-full max-w-[1078px] px-4 sm:px-6"
        >
          <ProductPreviewWindow />
        </div>
      </div>
    </section>
  );
}
