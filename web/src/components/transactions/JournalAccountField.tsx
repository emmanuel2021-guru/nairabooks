"use client";

/**
 * The account box on a journal line: type a code or part of a name and pick from the list, which
 * shows each account's balance. Arrow keys move through the list, Enter picks (then the editor's
 * Enter flow moves on), Escape closes it. Text that names no account goes back to what was picked,
 * so a line never keeps an account that doesn't exist. The list is drawn over the page (a portal).
 */
import React from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { balanceText, findJournalAccount, matchJournalAccounts, type JournalAccountOption } from "@/components/transactions/journal-rules";
import { moveHighlight } from "@/components/transactions/stock-search";

interface Props {
  readonly id: string;
  readonly "aria-label": string;
  /** "6130 Power & Diesel", or "" when none is picked. */
  readonly value: string;
  readonly options: readonly JournalAccountOption[];
  readonly balances: ReadonlyMap<string, number>;
  readonly className: string;
  readonly onPick: (label: string) => void;
}

interface Place {
  readonly left: number;
  readonly width: number;
  readonly top?: number;
  readonly bottom?: number;
}

export function JournalAccountField({ id, "aria-label": ariaLabel, value, options, balances, className, onPick }: Props) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [typed, setTyped] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const [highlight, setHighlight] = React.useState(-1);
  const [place, setPlace] = React.useState<Place | null>(null);
  const listId = `${id}-accounts`;
  const matches = React.useMemo(() => matchJournalAccounts(options, typed ?? ""), [options, typed]);

  React.useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(Math.max(rect.width, 340), window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const roomBelow = window.innerHeight - rect.bottom;
      setPlace(
        roomBelow < 260 && rect.top > roomBelow
          ? { left, width, bottom: window.innerHeight - rect.top + 4 }
          : { left, width, top: rect.bottom + 4 },
      );
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open]);

  React.useEffect(() => {
    if (open) document.getElementById(`${listId}-${highlight}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, highlight, listId]);

  const close = () => {
    setOpen(false);
    setTyped(null);
    setHighlight(-1);
  };
  const show = (first = -1) => {
    setOpen(true);
    setHighlight(first);
  };
  const pick = (label: string) => {
    if (label !== value) onPick(label);
    close();
  };
  /** Leaving the box: keep what the text names, clear it when emptied, else put the old pick back. */
  const settle = () => {
    if (typed !== null) {
      const named = findJournalAccount(options, typed);
      if (typed.trim() === "") pick("");
      else if (named) pick(named.label);
    }
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) show();
      else setHighlight((h) => moveHighlight(h, matches.length, e.key as "ArrowDown" | "ArrowUp"));
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && open && !e.shiftKey) {
      const chosen = matches[highlight];
      if (chosen) pick(chosen.label);
      else settle();
    }
  };

  const list =
    open && place
      ? createPortal(
          <ul
            id={listId}
            role="listbox"
            aria-label={`Accounts for ${ariaLabel.toLowerCase()}`}
            style={{ position: "fixed", ...place }}
            className="z-50 max-h-64 overflow-y-auto rounded-xl border border-borderSubtle bg-surface p-1.5 shadow-lg"
          >
            {matches.length === 0 && <li className="px-3 py-2 text-xs text-mutedInk">No account matches. Receivables, payables and stock aren&apos;t used on journals.</li>}
            {matches.map((a, i) => (
              <li
                key={a.code}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === highlight}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(a.label)}
                onMouseEnter={() => setHighlight(i)}
                className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-xs sm:min-h-[36px] ${i === highlight ? "bg-surfaceAlt" : ""}`}
              >
                <span className="min-w-0">
                  <span className="tabular-nums text-mutedInk">{a.code}</span> <span className="font-semibold text-ink">{a.name}</span>
                </span>
                <span className="shrink-0 tabular-nums text-mutedInk">{balanceText(balances.get(a.code))}</span>
              </li>
            ))}
          </ul>,
          document.body,
        )
      : null;

  return (
    <div ref={wrapRef} className="relative">
      <input
        id={id}
        aria-label={ariaLabel}
        data-enter-first=""
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && highlight >= 0 && matches.length > 0 ? `${listId}-${highlight}` : undefined}
        autoComplete="off"
        title={value || undefined}
        value={typed ?? value}
        onChange={(e) => {
          setTyped(e.target.value);
          show(e.target.value.trim() ? 0 : -1);
        }}
        onKeyDown={onKeyDown}
        onBlur={settle}
        placeholder="Type a code or name"
        className={`${className} pr-9`}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Show accounts for ${ariaLabel.toLowerCase()}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          wrapRef.current?.querySelector("input")?.focus();
          if (open) close();
          else show();
        }}
        className="absolute right-0 top-1/2 inline-flex h-10 w-9 -translate-y-1/2 items-center justify-center rounded-full text-mutedInk hover:bg-surfaceAlt disabled:opacity-50"
      >
        <ChevronDown className="h-4 w-4" aria-hidden="true" />
      </button>
      {list}
    </div>
  );
}
