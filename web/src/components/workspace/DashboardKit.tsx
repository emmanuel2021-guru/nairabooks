"use client";

/**
 * Workspace dashboard building blocks (CRM-dashboard layout), built on NairaBooks tokens:
 * page header with date line + summary + underline tabs, KPI stat cards with change pills,
 * titled cards with status pills, a "today" task row, and a two-series bar chart.
 *
 * Motion (see `@/lib/motion`): tab underline slides 250ms ease-out; cards fade up 8px once,
 * 40ms apart; bars grow from the baseline once (500ms, 40ms apart). All transform/opacity,
 * all switched off for `prefers-reduced-motion`, and everything renders without JS motion.
 */
import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { RefreshCw, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { BAR_STAGGER, INDICATOR_SLIDE } from "@/lib/motion";

// ── Page header ──────────────────────────────────────────────────────────────────────────

export interface DashboardTab<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly testId?: string;
}

export function formatToday(date: Date): string {
  return date.toLocaleDateString("en-NG", { weekday: "long", day: "numeric", month: "long" });
}

export function DashboardPageHeader<T extends string>({
  pageTitle,
  summary,
  date,
  tabs,
  activeTab,
  onTabChange,
  tabsLabel,
  tabPanelId,
  actions,
  onRefresh,
  headingLevel = "h1",
}: {
  /** Name of the page for assistive tech (e.g. "Financial Overview"); prefixed to the heading. */
  readonly pageTitle: string;
  /** One-sentence summary from the user's own data; shown as the visible heading. */
  readonly summary: React.ReactNode;
  readonly date?: Date;
  readonly tabs?: readonly DashboardTab<T>[];
  readonly activeTab?: T;
  readonly onTabChange?: (id: T) => void;
  readonly tabsLabel?: string;
  /** id of the element the tabs control (gets role="tabpanel" from the caller). */
  readonly tabPanelId?: string;
  /** Right side of the tab row (e.g. a search field or primary action). */
  readonly actions?: React.ReactNode;
  /** Re-reads the page's figures. Without it no refresh icon is shown (an icon that does nothing reads as broken). */
  readonly onRefresh?: () => void;
  /** Use "h2" when the page already has its own h1. */
  readonly headingLevel?: "h1" | "h2";
}) {
  const prefersReduced = useReducedMotion();
  const underlineId = useId();
  const Heading = headingLevel;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const dateText = formatToday(date ?? new Date());
  const [spinning, setSpinning] = useState(false);
  useEffect(() => {
    if (!spinning) return;
    const t = window.setTimeout(() => setSpinning(false), 600);
    return () => window.clearTimeout(t);
  }, [spinning]);

  function onTabKeyDown(e: React.KeyboardEvent, index: number) {
    if (!tabs || !onTabChange) return;
    let next = -1;
    if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
    if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = tabs.length - 1;
    if (next >= 0) {
      e.preventDefault();
      const tab = tabs[next]!;
      onTabChange(tab.id);
      tabRefs.current[next]?.focus();
    }
  }

  return (
    <header className="space-y-6">
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <time suppressHydrationWarning>{dateText}</time>
          {onRefresh ? (
            <button
              type="button"
              onClick={() => {
                setSpinning(true);
                onRefresh();
              }}
              aria-label="Refresh figures"
              title="Refresh figures"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink transition-colors duration-nb-fast ease-nb-standard hover:bg-surfaceSubtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink -my-3"
            >
              <RefreshCw
                className={cn("h-4 w-4", spinning && !prefersReduced && "animate-spin")}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </p>
        <Heading className="nb-summary-heading max-w-3xl text-lg font-medium leading-snug text-inkBody sm:text-xl">
          <span className="sr-only">{pageTitle}: </span>
          {summary}
        </Heading>
      </div>

      {(tabs?.length || actions) && (
        <div className="flex flex-col gap-3 border-b border-borderSubtle sm:flex-row sm:items-end sm:justify-between">
          {tabs && tabs.length > 0 ? (
            <div role="tablist" aria-label={tabsLabel} className="-mb-px flex max-w-full gap-1 overflow-x-auto no-scrollbar">
              {tabs.map((tab, i) => {
                const selected = tab.id === activeTab;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[i] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`${underlineId}-tab-${tab.id}`}
                    data-testid={tab.testId}
                    aria-selected={selected}
                    aria-controls={tabPanelId}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => onTabChange?.(tab.id)}
                    onKeyDown={(e) => onTabKeyDown(e, i)}
                    className={cn(
                      "relative min-h-[44px] shrink-0 whitespace-nowrap px-3 pb-3 pt-2 text-sm transition-colors duration-nb-fast ease-nb-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink rounded-t-lg",
                      selected ? "font-semibold text-ink" : "font-medium text-mutedInk hover:text-ink",
                    )}
                  >
                    {tab.label}
                    {selected && (
                      <motion.span
                        layoutId={`${underlineId}-underline`}
                        transition={prefersReduced ? { duration: 0 } : INDICATOR_SLIDE}
                        aria-hidden="true"
                        className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-highlight"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <span />
          )}
          {actions ? <div className="pb-3">{actions}</div> : null}
        </div>
      )}
    </header>
  );
}

// ── Change pill ──────────────────────────────────────────────────────────────────────────

export type DeltaDirection = "up" | "down" | "flat";

export function DeltaPill({
  value,
  direction,
  goodWhen = "up",
}: {
  readonly value: string;
  readonly direction: DeltaDirection;
  /** Whether "up" is good (income) or bad (expenses, overdue). */
  readonly goodWhen?: "up" | "down";
}) {
  const good = direction === "flat" ? null : direction === goodWhen;
  const Icon = direction === "up" ? TrendingUp : direction === "down" ? TrendingDown : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-table font-semibold tabular-nums",
        good === null && "bg-surfaceSubtle text-mutedInk",
        good === true && "bg-positiveSoft text-positiveSoftInk",
        good === false && "bg-destructiveSoft text-destructiveSoftInk",
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {value}
    </span>
  );
}

// ── Cards ────────────────────────────────────────────────────────────────────────────────

const cardBase = "rounded-2xl border border-borderSubtle bg-surface";

/**
 * Grid wrapper: its cards rise in once, 40ms apart (CSS animation, so it also plays
 * without JavaScript; `motion-reduce` shows them in place immediately).
 */
export function CardGrid({
  className,
  children,
  label,
}: {
  readonly className?: string;
  readonly children: React.ReactNode;
  readonly label?: string;
}) {
  let index = 0;
  return (
    <section aria-label={label} className={className}>
      {React.Children.map(children, (child) => {
        if (!React.isValidElement<{ style?: React.CSSProperties }>(child)) return child;
        const delay = `calc(var(--nb-stagger-card) * ${index++})`;
        return React.cloneElement(child, { style: { ...child.props.style, animationDelay: delay } });
      })}
    </section>
  );
}

const enterClass = "animate-nb-rise motion-reduce:animate-none";

export function StatCard({
  label,
  value,
  delta,
  caption,
  href,
  className,
  style,
}: {
  readonly label: string;
  readonly value: React.ReactNode;
  readonly delta?: { readonly value: string; readonly direction: DeltaDirection; readonly goodWhen?: "up" | "down" };
  readonly caption?: React.ReactNode;
  /** Optional drill-down (e.g. the matching report). */
  readonly href?: string;
  readonly className?: string;
  readonly style?: React.CSSProperties;
}) {
  const body = (
    <>
      <p className="text-sm font-medium text-inkBody">{label}</p>
      <p className="mt-2 whitespace-nowrap font-sans text-3xl font-semibold leading-tight tabular-nums text-ink">
        {value}
      </p>
      {(delta || caption) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-mutedInk">
          {delta ? <DeltaPill {...delta} /> : null}
          {caption ? <span>{caption}</span> : null}
        </div>
      )}
    </>
  );
  return (
    <article style={style} className={cn(cardBase, enterClass, "p-5", className)}>
      {href ? (
        <Link
          href={href}
          className="-m-5 block rounded-2xl p-5 transition-colors duration-nb-fast ease-nb-standard hover:bg-surfaceAlt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {body}
        </Link>
      ) : (
        body
      )}
    </article>
  );
}

export function StatusPill({
  children,
  tone = "positive",
}: {
  readonly children: React.ReactNode;
  readonly tone?: "positive" | "warning" | "negative" | "neutral";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-lg px-2 py-0.5 text-table font-semibold",
        tone === "positive" && "bg-positiveSoft text-positiveSoftInk",
        tone === "warning" && "bg-warningSoft text-warningSoftInk",
        tone === "negative" && "bg-destructiveSoft text-destructiveSoftInk",
        tone === "neutral" && "bg-surfaceSubtle text-mutedInk",
      )}
    >
      {children}
    </span>
  );
}

export function DashboardCard({
  title,
  titleId,
  status,
  subtitle,
  action,
  children,
  className,
  style,
}: {
  readonly title: React.ReactNode;
  readonly titleId?: string;
  readonly status?: React.ReactNode;
  readonly subtitle?: React.ReactNode;
  readonly action?: React.ReactNode;
  readonly children?: React.ReactNode;
  readonly className?: string;
  readonly style?: React.CSSProperties;
}) {
  return (
    <section
      style={style}
      aria-labelledby={titleId}
      className={cn(cardBase, enterClass, "flex flex-col p-5 sm:p-6", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 id={titleId} className="text-lg font-semibold text-ink sm:text-xl">
              {title}
            </h2>
            {status}
          </div>
          {subtitle ? <p className="text-sm text-mutedInk">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children ? <div className="mt-5 flex-1">{children}</div> : null}
    </section>
  );
}

// ── "Today" task row ─────────────────────────────────────────────────────────────────────

export function TaskRow({
  title,
  meta,
  tone = "neutral",
  href,
  action,
}: {
  readonly title: React.ReactNode;
  readonly meta?: React.ReactNode;
  readonly tone?: "neutral" | "overdue" | "done";
  /** Where the task is handled (the record or screen); makes the title a link. */
  readonly href?: string;
  readonly action?: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2",
          tone === "overdue" ? "border-destructive/60" : tone === "done" ? "border-positive bg-positive" : "border-borderInteractive",
        )}
      />
      <div className="min-w-0 flex-1">
        {href ? (
          <Link
            href={href}
            className="font-semibold text-ink underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink rounded"
          >
            {title}
          </Link>
        ) : (
          <p className="font-semibold text-ink">{title}</p>
        )}
        {meta ? (
          <p className={cn("text-sm", tone === "overdue" ? "text-destructiveSoftInk" : "text-mutedInk")}>{meta}</p>
        ) : null}
        {action ? <div className="mt-2.5">{action}</div> : null}
      </div>
    </li>
  );
}

// ── Two-series bar chart ─────────────────────────────────────────────────────────────────

export interface BarPoint {
  readonly label: string;
  /** 0–100, height of each series relative to the tallest bar. */
  readonly primaryPct: number;
  readonly secondaryPct: number;
  readonly primaryLabel: string;
  readonly secondaryLabel: string;
  readonly isCurrent?: boolean;
}

export function BarSeriesChart({
  points,
  primaryName,
  secondaryName,
  ariaLabel,
  animationKey,
  primaryClassName = "bg-highlight",
  secondaryClassName = "bg-accentBlue",
}: {
  readonly points: readonly BarPoint[];
  readonly primaryName: string;
  readonly secondaryName: string;
  readonly ariaLabel: string;
  /** Background class of each series (dots and bars). */
  readonly primaryClassName?: string;
  readonly secondaryClassName?: string;
  /** Change to replay the growth (e.g. when the period changes). */
  readonly animationKey?: string;
}) {
  const barDelay = (i: number, offsetMs = 0) => ({
    animationDelay: `${Math.round((i * BAR_STAGGER) * 1000) + offsetMs}ms`,
  });
  return (
    <figure className="space-y-4">
      <figcaption className="flex flex-wrap items-center gap-5 text-sm text-inkBody">
        <span className="inline-flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${primaryClassName}`} aria-hidden="true" />
          {primaryName}
        </span>
        <span className="inline-flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${secondaryClassName}`} aria-hidden="true" />
          {secondaryName}
        </span>
      </figcaption>
      <div
        role="img"
        aria-label={ariaLabel}
        className="grid h-48 grid-cols-6 items-end gap-2 border-b border-borderSubtle sm:gap-4"
      >
        {points.map((p, i) => (
          <div key={`${animationKey ?? ""}-${p.label}`} className="flex h-full items-end justify-center gap-1 sm:gap-1.5">
            <span
              title={`${p.label} ${primaryName}: ${p.primaryLabel}`}
              style={{ height: `${Math.max(p.primaryPct, 2)}%`, transformOrigin: "bottom", ...barDelay(i) }}
              className={`w-full max-w-[28px] rounded-t-lg ${primaryClassName} animate-nb-grow-y motion-reduce:animate-none`}
            />
            <span
              title={`${p.label} ${secondaryName}: ${p.secondaryLabel}`}
              style={{ height: `${Math.max(p.secondaryPct, 2)}%`, transformOrigin: "bottom", ...barDelay(i, 20) }}
              className={`w-full max-w-[28px] rounded-t-lg ${secondaryClassName} animate-nb-grow-y motion-reduce:animate-none`}
            />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-6 gap-2 text-center text-xs sm:gap-4">
        {points.map((p) => (
          <span key={p.label} className={p.isCurrent ? "font-semibold text-ink" : "text-mutedInk"}>
            {p.label}
          </span>
        ))}
      </div>
    </figure>
  );
}
