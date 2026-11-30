/**
 * Shared motion values for framer-motion. Keep in step with the CSS motion tokens in
 * `src/app/globals.css` (--nb-ease-*, --nb-duration-*, --nb-delay-appear).
 *
 * Direction: calm and quick. Hovers 150ms, entrances 300ms from 10px above, playful
 * decoration loops of 1s alternating, staggered 0 / 0.3 / 0.6s.
 */
import type { Transition, Variants } from "framer-motion";

export const EASE_STANDARD = [0.4, 0, 0.2, 1] as const;
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;

export const DURATION_FAST = 0.15;
export const DURATION_BASE = 0.3;
export const DELAY_APPEAR = 0.2;
export const STAGGER = 0.08;
/** Offsets for looping decorations so neighbours never move in sync. */
export const LOOP_STAGGER = [0, 0.3, 0.6] as const;

export const enterTransition: Transition = { duration: DURATION_BASE, ease: EASE_OUT };

/** Fade in while dropping 10px into place (used once per element). */
export const appearFromTop: Variants = {
  hidden: { opacity: 0, y: -10 },
  visible: { opacity: 1, y: 0, transition: enterTransition },
};

/** Fade and rise 12px (sections entering the viewport). */
export const riseIn: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE_OUT } },
};

export const staggerChildren = (stagger = STAGGER, delayChildren = 0): Variants => ({
  hidden: {},
  visible: { transition: { staggerChildren: stagger, delayChildren } },
});

// ── Workspace dashboard (CRM-dashboard layout) ─────────────────────────────────────────
/** Active tab underline / active nav pill sliding to a new item. */
export const INDICATOR_SLIDE: Transition = { duration: 0.25, ease: EASE_OUT };
/** Dashboard cards: fade up 8px, staggered, once. */
export const CARD_ENTER_Y = 8;
export const CARD_STAGGER = 0.04;
/** Chart bars grow from the baseline, staggered, once. */
export const BAR_GROW_DURATION = 0.5;
export const BAR_STAGGER = 0.04;
/** Mobile navigation drawer slide. */
export const DRAWER_SLIDE: Transition = { duration: 0.3, ease: EASE_OUT };

export const cardEnter: Variants = {
  hidden: { opacity: 0, y: CARD_ENTER_Y },
  visible: { opacity: 1, y: 0, transition: enterTransition },
};

// ── Sign-up / sign-in split card (src/components/onboarding/AuthSplitCard.tsx) ─────────────────────
// Measured from the reference at 30fps. The step entrance itself is CSS
// (.nb-onboard-preview / .nb-onboard-item in globals.css) so it runs without JS;
// these mirror those tokens for code that needs the numbers.
/** Outgoing step: removed instantly (a hard cut, no exit animation). */
export const ONBOARDING_EXIT_DURATION = 0;
/** Preview window: fade + rise 12px over 300ms, ease-out, no delay. */
export const ONBOARDING_PREVIEW_RISE_Y = 12;
/** Form items: fade + rise 8px over 300ms, ease-out. */
export const ONBOARDING_ITEM_RISE_Y = 8;
/** Form items start 120ms after the preview, 60ms apart. */
export const ONBOARDING_ITEM_DELAY = 0.12;
export const ONBOARDING_ITEM_STAGGER = 0.06;
