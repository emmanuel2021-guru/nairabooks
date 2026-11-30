"use client";

/**
 * Split card used by the sign-up wizard and the sign-in page: the form on the left and a
 * tinted live-preview panel on the right holding a mock app window that mirrors what the
 * user types.
 *
 * Motion (measured from the onboarding reference at 30fps, see `ONBOARDING_*` in
 * src/lib/motion.ts and `.nb-onboard-*` in globals.css):
 * - Changing `stepKey` swaps content with a hard cut and the panel tint snaps.
 * - The preview window fades in and rises 12px (300ms, --nb-ease-out).
 * - Form items marked with `onboardItem(i)` follow 120ms later, 60ms apart, rising 8px.
 * Plain CSS: plays once per step, works without JavaScript, off for reduced motion.
 */

import React from "react";
import { cn } from "@/lib/utils";

export type PanelTone = "blue" | "violet" | "peach" | "green";

const PANEL_TONE: Record<PanelTone, string> = {
  blue: "bg-secondarySoft",
  violet: "bg-violetSoft",
  peach: "bg-peachSoft",
  green: "bg-positiveSoft",
};

/** Class + stagger index for one item in the step entrance. */
export function onboardItem(index: number, className?: string) {
  return {
    className: cn("nb-onboard-item", className),
    style: { ["--nb-onboard-i" as string]: index } as React.CSSProperties,
  };
}

export function AuthSplitCard({
  stepKey,
  tone,
  form,
  preview,
  previewLabel,
  className,
}: {
  /** Change this to replay the entrance (one value per step). */
  readonly stepKey: string | number;
  readonly tone: PanelTone;
  readonly form: React.ReactNode;
  readonly preview: React.ReactNode;
  /** Name the preview region when it holds real controls; omit to hide it from assistive tech. */
  readonly previewLabel?: string;
  readonly className?: string;
}) {
  return (
    <div
      className={cn(
        "grid w-full overflow-hidden rounded-3xl border border-borderSubtle bg-surface shadow-window md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]",
        className,
      )}
    >
      <div key={`form-${stepKey}`} className="flex min-w-0 flex-col gap-5 p-5 sm:p-8">
        {form}
      </div>
      <div
        {...(previewLabel ? { role: "region", "aria-label": previewLabel } : { "aria-hidden": true })}
        className={cn("relative min-w-0 overflow-hidden p-4 sm:p-6 md:pr-0 md:pb-0 md:pl-10 md:pt-12", PANEL_TONE[tone])}
      >
        <div key={`preview-${stepKey}`} className="nb-onboard-preview h-full">
          {preview}
        </div>
      </div>
    </div>
  );
}

/** The mock app window inside the preview panel; bleeds off the right/bottom edge on wide screens. */
export function PreviewWindow({
  title,
  children,
  className,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-[260px] flex-col rounded-2xl border border-borderSubtle bg-surface/90 shadow-window backdrop-blur-sm md:rounded-r-none md:rounded-bl-none",
        className,
      )}
    >
      <div className="flex items-center gap-3 border-b border-borderSubtle px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-surfaceSubtle" />
          <span className="h-2.5 w-2.5 rounded-full bg-surfaceSubtle" />
          <span className="h-2.5 w-2.5 rounded-full bg-surfaceSubtle" />
        </span>
        <span className="rounded-lg border border-borderSubtle bg-surface px-3 py-1 text-[11px] font-medium text-inkBody">
          {title}
        </span>
      </div>
      <div className="min-h-0 flex-1 p-4">{children}</div>
    </div>
  );
}

/** "01 / 04" counter with progress dots. */
export function StepCounter({ step, total }: { readonly step: number; readonly total: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs font-medium tabular-nums text-mutedInk">
        <span className="sr-only">
          Step {step} of {total}
        </span>
        <span aria-hidden="true">
          {String(step).padStart(2, "0")} / {String(total).padStart(2, "0")}
        </span>
      </p>
      <span className="flex items-center gap-1.5" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1.5 rounded-full",
              i + 1 === step ? "w-5 bg-ink" : i + 1 < step ? "w-1.5 bg-ink/60" : "w-1.5 bg-borderInteractive",
            )}
          />
        ))}
      </span>
    </div>
  );
}

export function SkeletonLine({ className }: { readonly className?: string }) {
  return <span aria-hidden="true" className={cn("block h-2.5 rounded-full bg-surfaceSubtle", className)} />;
}

/** Shared text-input look for the auth forms. */
export const authInputClass =
  "mt-1.5 min-h-[44px] w-full rounded-xl border border-borderInteractive bg-surface px-3.5 text-sm text-ink placeholder:text-mutedInk transition-[border-color,box-shadow] duration-nb-fast ease-nb-standard focus-visible:border-secondary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-secondary/15";
