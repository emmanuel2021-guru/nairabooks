"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { EASE_OUT } from "@/lib/motion";

/**
 * Progressive scroll-reveal hook.
 * Returns `false` during SSR and JSDOM test runs (where IntersectionObserver is absent)
 * so text always stays at full contrast for accessibility audits, while real browsers
 * immediately enable crisp section-by-section scroll choreography.
 */
export function useScrollChoreography() {
  const prefersReduced = useReducedMotion();
  const [canObserve, setCanObserve] = useState(false);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "IntersectionObserver" in window &&
      !prefersReduced
    ) {
      setCanObserve(true);
    }
  }, [prefersReduced]);

  return {
    canAnimate: canObserve && !prefersReduced,
    prefersReduced: Boolean(prefersReduced),
  };
}

/**
 * Runtime-safe replacement for Framer Motion's `useInView` that avoids throwing
 * `ReferenceError: IntersectionObserver is not defined` in JSDOM environments.
 * Defaults to `true` when IntersectionObserver is unavailable, and updates
 * dynamically on every enter/exit in real browsers (`once: false`).
 */
export function useSafeInView(
  ref: React.RefObject<Element | null>,
  {
    amount = 0.16,
    rootMargin = "0px 0px -8% 0px",
    once = true,
  }: { readonly amount?: number; readonly rootMargin?: string; readonly once?: boolean } = {},
) {
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined" || !("IntersectionObserver" in window)) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setInView(entry.isIntersecting);
        // Entrances play once: stop watching after the first reveal.
        if (once && entry.isIntersecting) observer.disconnect();
      },
      { threshold: amount, rootMargin },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, amount, rootMargin, once]);

  return inView;
}

/**
 * Wraps a landing page section: fades and rises 12px into place the first time it
 * enters the viewport (500ms, shared ease-out). Content is fully visible without JS,
 * in tests, and with reduced motion.
 */
export function AnimatedSection({
  id,
  className,
  children,
}: {
  readonly id?: string;
  readonly className?: string;
  readonly children: React.ReactNode;
  readonly accentLine?: boolean;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const { canAnimate } = useScrollChoreography();
  const isInView = useSafeInView(sectionRef, { amount: 0.12 });

  return (
    <section ref={sectionRef} id={id} className={className}>
      <motion.div
        initial={false}
        animate={canAnimate && !isInView ? { opacity: 0, y: 12 } : { opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE_OUT }}
      >
        {children}
      </motion.div>
    </section>
  );
}

/**
 * Reveal block: fades and rises into place once, the first time it scrolls into view.
 */
export function RevealBlock({
  children,
  className,
  delay = 0,
  yOffset = 12,
  xOffset = 0,
}: {
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly delay?: number;
  readonly yOffset?: number;
  readonly xOffset?: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { canAnimate } = useScrollChoreography();
  const isInView = useSafeInView(ref, { amount: 0.14 });
  const shown = !canAnimate || isInView;

  return (
    <motion.div
      ref={ref}
      initial={false}
      animate={
        shown
          ? { opacity: 1, y: 0, x: 0 }
          : { opacity: 0, y: Math.min(Math.abs(yOffset), 16) * Math.sign(yOffset || 1), x: xOffset ? Math.sign(xOffset) * 12 : 0 }
      }
      transition={{ duration: 0.5, ease: EASE_OUT, delay: shown && canAnimate ? delay : 0 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/**
 * "hidden" | "visible" state for framer-motion variants: visible on the server, in tests,
 * with reduced motion, and once the element has scrolled into view (plays once).
 */
export function useRevealState(
  ref: React.RefObject<Element | null>,
  amount = 0.2,
): "hidden" | "visible" {
  const { canAnimate } = useScrollChoreography();
  const inView = useSafeInView(ref, { amount });
  return !canAnimate || inView ? "visible" : "hidden";
}
