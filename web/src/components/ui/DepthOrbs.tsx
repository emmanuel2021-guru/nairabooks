import React from "react";
import { cn } from "@/lib/utils";

/**
 * Depth Orbs loader: small dots that read as 3D through scale, opacity and blur only.
 *
 * Variants (timings measured frame-by-frame from the reference at 30fps; values live in
 * the `--nb-orbs-*` tokens and keyframes in `globals.css`):
 * - `pair`  two orbs 180° apart on a tilted ellipse, one turn per 3s, linear.
 * - `trio`  three orbs 120° apart, nearest at the bottom, one turn per 3s, linear.
 * - `swap`  two stacked orbs: hold 1.1s, split sideways and trade depth in 0.3s (ease-in-out).
 * - `grid`  lead orb hops corner to corner (BR→BL→TL→TR), 0.7s hold + 0.3s move, fading trail.
 *
 * Depth: front = scale 1, opacity 1, blur 0; back = scale 0.72, opacity 0.28, blur 1.5px.
 * `active={false}` and `prefers-reduced-motion` both show the still pose. Pure CSS, so it
 * also animates without JavaScript. Colour follows `currentColor` (defaults to ink).
 */

export type DepthOrbsVariant = "pair" | "trio" | "swap" | "grid";
export type DepthOrbsSize = "sm" | "md" | "lg";

export const DEPTH_ORBS_VARIANTS: readonly DepthOrbsVariant[] = ["pair", "trio", "swap", "grid"];

/** Orb diameter per size (the loader box is 3.4× this). */
export const ORB_DIAMETER_PX: Readonly<Record<DepthOrbsSize, number>> = { sm: 6, md: 10, lg: 14 };

/** Durations in ms, mirrored from the CSS tokens for anything that needs them in JS. */
export const ORB_TIMINGS = {
  orbitMs: 3000,
  swapCycleMs: 2800,
  swapHoldMs: 1100,
  swapMoveMs: 300,
  gridCycleMs: 4000,
  gridHoldMs: 700,
  gridMoveMs: 300,
} as const;

interface OrbSpec {
  readonly x: number; // × orb diameter
  readonly y: number;
  readonly depth: number; // -1 back … 1 front
  readonly delayMs?: number;
  readonly role?: "lead" | "trail";
  readonly scale?: number;
}

const BACK = { scale: 0.72, opacity: 0.28, blur: 1.5 };

function depthPose(depth: number) {
  const t = (depth + 1) / 2;
  return {
    scale: BACK.scale + (1 - BACK.scale) * t,
    opacity: BACK.opacity + (1 - BACK.opacity) * t,
    blur: BACK.blur * (1 - t),
  };
}

// Still poses use the same geometry as the generated keyframes.
const PAIR_TILT = (-32 * Math.PI) / 180;
const onTiltedEllipse = (angleDeg: number, rx: number, ry: number, tilt: number) => {
  const a = (angleDeg * Math.PI) / 180;
  const ex = rx * Math.cos(a);
  const ey = ry * Math.sin(a);
  return {
    x: ex * Math.cos(tilt) - ey * Math.sin(tilt),
    y: ex * Math.sin(tilt) + ey * Math.cos(tilt),
    depth: Math.sin(a),
  };
};

const GRID_CORNERS: readonly (readonly [number, number])[] = [
  [0.6, 0.6],
  [-0.6, 0.6],
  [-0.6, -0.6],
  [0.6, -0.6],
];

function orbsFor(variant: DepthOrbsVariant): readonly OrbSpec[] {
  switch (variant) {
    case "pair":
      return [0, 1].map((k) => ({
        ...onTiltedEllipse(90 + 180 * k, 0.6, 0.28, PAIR_TILT),
        delayMs: -((ORB_TIMINGS.orbitMs * (0.25 + 0.5 * k)) % ORB_TIMINGS.orbitMs),
      }));
    case "trio":
      return [0, 1, 2].map((k) => ({
        ...onTiltedEllipse(90 + 120 * k, 0.72, 0.46, 0),
        delayMs: -((ORB_TIMINGS.orbitMs * (0.25 + k / 3)) % ORB_TIMINGS.orbitMs),
      }));
    case "swap":
      return [
        { x: 0, y: 0, depth: -1, delayMs: -ORB_TIMINGS.swapCycleMs / 2 },
        { x: 0, y: 0, depth: 1, delayMs: 0 },
      ];
    case "grid":
      return [
        ...GRID_CORNERS.map(([x, y], k) => ({
          x,
          y,
          depth: -1,
          scale: 0.8,
          role: "trail" as const,
          delayMs: k * (ORB_TIMINGS.gridCycleMs / 4),
        })),
        { x: GRID_CORNERS[0]![0], y: GRID_CORNERS[0]![1], depth: 1, role: "lead" as const },
      ];
  }
}

export function DepthOrbs({
  variant = "trio",
  size = "md",
  active = true,
  label = "Loading",
  announce = true,
  className,
}: {
  readonly variant?: DepthOrbsVariant;
  readonly size?: DepthOrbsSize;
  /** Looping while true; settles into a still pose when false. */
  readonly active?: boolean;
  /** Screen-reader text, e.g. "Opening Reports". */
  readonly label?: string;
  /** Set false when a parent already provides the status region. */
  readonly announce?: boolean;
  readonly className?: string;
}) {
  const orbs = orbsFor(variant);
  const visual = (
    <span
      aria-hidden="true"
      className="nb-orbs"
      data-variant={variant}
      data-active={active ? "true" : "false"}
      style={{ ["--nb-orb" as string]: `${ORB_DIAMETER_PX[size]}px` }}
    >
      {orbs.map((orb, i) => {
        const pose = depthPose(orb.depth);
        const scale = orb.scale ?? pose.scale;
        const restOpacity = orb.role === "trail" ? 0.08 : pose.opacity;
        return (
          <span
            key={i}
            className="nb-orb"
            data-role={orb.role}
            style={{
              ["--nb-orb-rest" as string]: `translate(calc(var(--nb-orb) * ${orb.x.toFixed(3)}), calc(var(--nb-orb) * ${orb.y.toFixed(3)})) scale(${scale.toFixed(3)})`,
              ["--nb-orb-rest-opacity" as string]: restOpacity.toFixed(3),
              ["--nb-orb-rest-blur" as string]: `${pose.blur.toFixed(2)}px`,
              ...(orb.delayMs ? { animationDelay: `${Math.round(orb.delayMs)}ms` } : {}),
            }}
          />
        );
      })}
    </span>
  );

  if (!announce) {
    return <span className={cn("inline-flex text-ink", className)}>{visual}</span>;
  }
  return (
    <span
      role="status"
      aria-live="polite"
      aria-busy={active}
      className={cn("inline-flex text-ink", className)}
    >
      <span className="sr-only">{active ? label : `${label} complete`}</span>
      {visual}
    </span>
  );
}
