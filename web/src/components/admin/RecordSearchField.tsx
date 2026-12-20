"use client";

/**
 * A searchable picker for admin record fields (vendor, customer, account, sales rep, stock):
 * type part of a code or name and pick from the list, like the customer field on documents.
 * Arrow keys move, Enter picks (without saving the form), Escape closes; the chevron lists all.
 *
 * - `freeText`: what is typed is the value (a vendor or customer name not yet in Admin).
 * - Otherwise only a listed option is saved: leaving the box with other text puts the saved
 *   value back, and clearing it saves "" when `emptyLabel` is given.
 * The list is drawn over the page (a portal), so a card's edges never cut it off. Rules:
 * record-search.ts.
 */
import React from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { moveHighlight } from "@/components/transactions/stock-search";
import {
  exactPickerOption,
  matchPickerOptions,
  pickerText,
  type PickerOption,
} from "@/components/admin/record-search";

interface Props {
  readonly id: string;
  readonly value: string;
  readonly options: readonly PickerOption[];
  readonly onChange: (value: string) => void;
  /** Names the list for screen readers, e.g. "Vendors". */
  readonly listLabel: string;
  readonly placeholder?: string;
  /** An option that clears the field, e.g. "House account (no rep)". */
  readonly emptyLabel?: string;
  readonly freeText?: boolean;
  readonly invalid?: boolean;
  readonly className?: string;
}

interface Place {
  readonly left: number;
  readonly width: number;
  readonly top?: number;
  readonly bottom?: number;
}

const CLEAR: PickerOption = { value: "", code: "", name: "" };

export function RecordSearchField({
  id,
  value,
  options,
  onChange,
  listLabel,
  placeholder,
  emptyLabel,
  freeText = false,
  invalid = false,
  className = "",
}: Props) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const [highlight, setHighlight] = React.useState(-1);
  const [draft, setDraft] = React.useState<string | null>(null);
  const [place, setPlace] = React.useState<Place | null>(null);
  const listId = `${id}-list`;

  const boxText = freeText ? value : (draft ?? pickerText(options, value));
  const query = showAll ? "" : freeText ? value : (draft ?? "");
  const items = React.useMemo(() => {
    const matches = matchPickerOptions(options, query, query ? 8 : options.length);
    return emptyLabel !== undefined && !query ? [CLEAR, ...matches] : matches;
  }, [options, query, emptyLabel]);
  const isOpen = open && items.length > 0;

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const measure = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const roomBelow = window.innerHeight - rect.bottom;
      setPlace(
        roomBelow < 280 && rect.top > roomBelow
          ? { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 6 }
          : { left: rect.left, width: rect.width, top: rect.bottom + 6 },
      );
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [isOpen]);

  const close = () => {
    setOpen(false);
    setShowAll(false);
    setHighlight(-1);
  };
  const pick = (option: PickerOption) => {
    onChange(option.value);
    setDraft(null);
    close();
  };
  const openAll = () => {
    setShowAll(true);
    setOpen(true);
    const current = matchPickerOptions(options, "", options.length).findIndex((o) => o.value === value);
    setHighlight(current < 0 ? -1 : current + (emptyLabel !== undefined ? 1 : 0));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) openAll();
      else setHighlight((h) => moveHighlight(h, items.length, e.key as "ArrowDown" | "ArrowUp"));
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
      close();
    } else if (e.key === "Enter" && isOpen) {
      // Picks from the list instead of saving the form.
      e.preventDefault();
      const chosen = items[highlight] ?? (query ? items[0] : undefined);
      if (chosen) pick(chosen);
      else close();
    }
  };

  const onBlur = () => {
    if (!freeText && draft !== null) {
      if (draft.trim() === "" && emptyLabel !== undefined) onChange("");
      else {
        const exact = exactPickerOption(options, draft);
        if (exact) onChange(exact.value);
      }
      setDraft(null);
    }
    close();
  };

  const list =
    isOpen && place
      ? createPortal(
          <ul
            id={listId}
            role="listbox"
            aria-label={listLabel}
            style={{ position: "fixed", left: place.left, width: Math.max(place.width, 280), top: place.top, bottom: place.bottom }}
            className="z-50 max-h-72 overflow-y-auto rounded-[14px] border border-borderInteractive bg-surface p-1.5 shadow-lg"
          >
            {items.map((option, i) => {
              const chosen = option.value === value && (option !== CLEAR || value === "");
              return (
                <li
                  key={option === CLEAR ? "__clear" : option.value}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === highlight}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(option)}
                  onMouseEnter={() => setHighlight(i)}
                  className={`flex min-h-[40px] cursor-pointer items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-sm transition ${
                    i === highlight ? "bg-surfaceAlt" : ""
                  }`}
                >
                  {option === CLEAR ? (
                    <span className="text-mutedInk">{emptyLabel}</span>
                  ) : (
                    <span className="min-w-0 truncate">
                      {option.code && <span className="tabular-nums text-mutedInk">{option.code} </span>}
                      <span className={chosen ? "font-semibold text-ink" : "font-medium text-inkBody"}>{option.name}</span>
                    </span>
                  )}
                  <span className="flex shrink-0 items-center gap-2">
                    {option.detail && <span className="text-xs text-mutedInk">{option.detail}</span>}
                    {chosen && <Check className="h-4 w-4 text-positive" aria-hidden="true" />}
                  </span>
                </li>
              );
            })}
          </ul>,
          document.body,
        )
      : null;

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen && highlight >= 0 ? `${listId}-${highlight}` : undefined}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        value={boxText}
        onChange={(e) => {
          const text = e.target.value;
          setShowAll(false);
          setHighlight(-1);
          setOpen(text.trim() !== "");
          if (freeText) {
            onChange(text);
            return;
          }
          // Text that is exactly an option's saved value (e.g. pasted) is picked straight away;
          // anything else waits for a pick, or is matched when leaving the box.
          const exact = options.find((o) => o.value !== "" && o.value === text);
          if (exact) onChange(exact.value);
          setDraft(text);
        }}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        // With the full list open, a tap on the box closes it, as on the chevron.
        onClick={() => {
          if (isOpen && showAll) close();
        }}
        placeholder={placeholder ?? emptyLabel}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Show all ${listLabel.toLowerCase()}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          inputRef.current?.focus();
          if (isOpen) close();
          else openAll();
        }}
        className="absolute right-0.5 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-mutedInk hover:bg-surface"
      >
        <ChevronDown className="h-4 w-4" aria-hidden="true" />
      </button>
      {list}
    </div>
  );
}
