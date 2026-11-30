import React from "react";

/**
 * Decorative field of outline cowrie shells (Nigeria's historic currency) that sits behind
 * the hero product window. Each shell drifts and tilts on a 1s alternating loop, staggered
 * 0 / 0.3 / 0.6s so neighbours never move in sync. Pure CSS animation (transform only),
 * switched off for `prefers-reduced-motion`. Hidden from assistive tech.
 */

type Accent = "green" | "red" | "blue" | "yellow" | "sand";

interface Shell {
  readonly x: number; // % from the side edge
  readonly y: number; // % from the top
  readonly r: number; // rotation, degrees
  readonly s: number; // size, px
  readonly c: Accent;
  readonly d: 0 | 1 | 2; // stagger slot
  readonly mobile?: boolean; // keep on narrow screens
}

const ACCENT_CLASS: Readonly<Record<Accent, string>> = {
  green: "text-accentGreen",
  red: "text-accentRed",
  blue: "text-accentBlue",
  yellow: "text-accentYellow",
  sand: "text-accentSand",
};

const DELAYS = ["0s", "0.3s", "0.6s"] as const;

// One side's layout (x is % from that side's edge; the window covers ~12.5%+ on wide
// screens, so shells live in the margin and tuck slightly under the window edge).
const LEFT: readonly Shell[] = [
  { x: -1, y: 0, r: -30, s: 46, c: "yellow", d: 0 },
  { x: 6, y: 4, r: 24, s: 52, c: "red", d: 1, mobile: true },
  { x: 11, y: 12, r: -14, s: 44, c: "green", d: 2 },
  { x: 1, y: 20, r: 40, s: 56, c: "blue", d: 1 },
  { x: 8, y: 27, r: -48, s: 48, c: "sand", d: 0, mobile: true },
  { x: -2, y: 40, r: 12, s: 50, c: "green", d: 2 },
  { x: 5, y: 45, r: 62, s: 44, c: "red", d: 0 },
  { x: 11, y: 38, r: -36, s: 52, c: "yellow", d: 1 },
  { x: 2, y: 60, r: -20, s: 54, c: "sand", d: 1, mobile: true },
  { x: 9, y: 64, r: 30, s: 46, c: "blue", d: 2 },
  { x: -1, y: 78, r: 50, s: 48, c: "red", d: 0 },
  { x: 7, y: 84, r: -28, s: 52, c: "green", d: 1 },
  { x: 12, y: 74, r: 18, s: 42, c: "yellow", d: 2 },
];

const MIRROR_COLOURS: Readonly<Record<Accent, Accent>> = {
  green: "blue",
  red: "yellow",
  blue: "green",
  yellow: "red",
  sand: "sand",
};

function CowrieShell({ size }: { readonly size: number }) {
  return (
    <svg
      width={size}
      height={Math.round(size * 1.35)}
      viewBox="0 0 64 86"
      fill="none"
      className="[&_*]:[transform-box:fill-box] [&_*]:[transform-origin:center]"
    >
      <path
        d="M32 5C15.5 5 6 21 6 43s9.5 38 26 38 26-16 26-38S48.5 5 32 5Z"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <path
        d="M33 15c-4 8-4 18 0 28s4 20-1 28"
        stroke="currentColor"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <path
        d="M26.5 26h3M25.5 37h3.5M26 49h3.5M27 60h3M36.5 31h3M37.5 43h3M37 55h3"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ShellAt({ shell, side }: { readonly shell: Shell; readonly side: "left" | "right" }) {
  const colour = side === "left" ? shell.c : MIRROR_COLOURS[shell.c];
  const delay = DELAYS[shell.d];
  return (
    <span
      className={`absolute ${shell.mobile ? "" : "hidden sm:block"} ${ACCENT_CLASS[colour]}`}
      style={{ [side]: `${shell.x}%`, top: `${shell.y}%`, transform: `rotate(${side === "left" ? shell.r : -shell.r}deg)` }}
    >
      <span
        className="block animate-nb-drift motion-reduce:animate-none"
        style={{ animationDelay: delay }}
      >
        <span
          className="block animate-nb-tilt motion-reduce:animate-none"
          style={{ animationDelay: delay }}
        >
          <CowrieShell size={shell.s} />
        </span>
      </span>
    </span>
  );
}

export function CowrieField({ className = "" }: { readonly className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {LEFT.map((shell, i) => (
        <ShellAt key={`l-${i}`} shell={shell} side="left" />
      ))}
      {LEFT.map((shell, i) => (
        <ShellAt key={`r-${i}`} shell={shell} side="right" />
      ))}
    </div>
  );
}
