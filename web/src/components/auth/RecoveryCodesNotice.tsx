"use client";

import React, { useState } from "react";

/** Shows freshly issued recovery codes once, with copy and download, until the person confirms. */
export function RecoveryCodesNotice({
  codes,
  onDone,
  doneLabel = "I've saved these codes",
}: {
  readonly codes: readonly string[];
  readonly onDone: () => void;
  readonly doneLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  const text = `NairaBooks recovery codes (each works once)\n\n${codes.join("\n")}\n`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "nairabooks-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div role="region" aria-label="Recovery codes" className="space-y-3 rounded-xl border border-borderSubtle bg-surfaceAlt p-3">
      <p className="text-xs font-semibold text-ink">Save your recovery codes</p>
      <p className="text-xs text-mutedInk">
        If you lose your phone or passkey, sign in with one of these instead. Each works once. Keep them somewhere safe
        (a password manager or printed). They won&rsquo;t be shown again.
      </p>
      <ol className="grid grid-cols-2 gap-1.5 font-mono text-sm font-semibold tracking-wider text-ink">
        {codes.map((c) => (
          <li key={c} className="rounded-lg bg-surface px-2 py-1 text-center">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy()} className="min-h-11 rounded-lg border border-borderInteractive px-3 text-xs font-semibold text-ink">
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" onClick={download} className="min-h-11 rounded-lg border border-borderInteractive px-3 text-xs font-semibold text-ink">
          Download .txt
        </button>
        <button type="button" onClick={onDone} className="min-h-11 rounded-lg bg-brand px-3 text-xs font-semibold text-white">
          {doneLabel}
        </button>
      </div>
    </div>
  );
}
