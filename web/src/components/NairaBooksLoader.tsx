"use client";

/**
 * Page loading screen: a calm canvas with a Depth Orbs loader, the destination heading and
 * a rotating one-line caption. Each load picks a different orbs scene than the last one
 * (remembered per tab), so repeated navigation never looks identical.
 */
import React, { useEffect, useState } from "react";
import { DepthOrbs, type DepthOrbsVariant } from "@/components/ui/DepthOrbs";

export interface LoaderSceneMeta {
  readonly id: DepthOrbsVariant;
  readonly badge: string;
  readonly quips: readonly [string, string, string];
}

export const LOADER_SCENES: readonly [LoaderSceneMeta, ...LoaderSceneMeta[]] = [
  {
    id: "trio",
    badge: "Balancing your books",
    quips: [
      "Every debit finds its credit.",
      "Checking the trial balance adds up.",
      "Lining up assets, liabilities and equity.",
    ],
  },
  {
    id: "pair",
    badge: "Matching bank lines",
    quips: [
      "Pairing receipts with bank alerts.",
      "Clearing POS and transfer settlements.",
      "Spotting anything still unmatched.",
    ],
  },
  {
    id: "swap",
    badge: "Posting to the ledger",
    quips: [
      "Writing balanced double entries.",
      "Reversing edits so nothing counts twice.",
      "Updating customer and vendor balances.",
    ],
  },
  {
    id: "grid",
    badge: "Setting aside taxes",
    quips: [
      "Holding back 7.5% VAT.",
      "Tracking withholding tax certificates.",
      "Preparing PAYE and PenCom totals.",
    ],
  },
];

/** Caption change interval (the old loader's rhythm). */
const QUIP_INTERVAL_MS = 2200;
const LAST_LOADER_KEY = "nb_last_loader_scene_idx";

function pickNextSceneIndex(): number {
  if (typeof window === "undefined") return 0;
  try {
    const rawLast = window.sessionStorage.getItem(LAST_LOADER_KEY);
    const lastIdx = rawLast !== null ? Number.parseInt(rawLast, 10) : -1;
    const candidates = LOADER_SCENES.map((_, idx) => idx).filter((i) => i !== lastIdx);
    const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
    window.sessionStorage.setItem(LAST_LOADER_KEY, String(pick));
    return pick;
  } catch {
    return Date.now() % LOADER_SCENES.length;
  }
}

export function NairaBooksLoader({
  heading,
  compact = false,
}: {
  readonly heading?: string;
  readonly compact?: boolean;
}) {
  const [sceneIdx, setSceneIdx] = useState(0);
  const [quipIdx, setQuipIdx] = useState(0);

  useEffect(() => {
    setSceneIdx(pickNextSceneIndex());
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setQuipIdx((prev) => (prev + 1) % 3), QUIP_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);

  const scene = LOADER_SCENES[sceneIdx] ?? LOADER_SCENES[0];
  const quip = scene.quips[quipIdx] ?? scene.quips[0];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`flex w-full flex-col items-center justify-center text-center ${
        compact ? "gap-4 py-6" : "min-h-screen gap-6 bg-canvas px-6 py-12"
      }`}
    >
      <DepthOrbs variant={scene.id} size={compact ? "md" : "lg"} announce={false} />
      <div className="space-y-1.5">
        <p className="text-[17px] font-semibold text-ink">{heading ?? scene.badge}</p>
        {heading ? <p className="text-sm font-medium text-inkBody">{scene.badge}</p> : null}
        <p className="text-sm text-mutedInk">{quip}</p>
      </div>
    </div>
  );
}
