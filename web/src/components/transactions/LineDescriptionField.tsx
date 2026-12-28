"use client";

/**
 * A line's description box that also searches stock, like the customer field: type a
 * description, or type part of an item's code or name and pick it from the list.
 * Arrow keys move through the list, Enter picks (and the editor's Enter flow moves on to the
 * quantity), Escape closes it. The chevron (or ArrowDown) lists every item.
 * The list is drawn over the page (a portal), so the table's edges never cut it off.
 */
import React from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { matchStockItems, moveHighlight, type StockChoice } from "@/components/transactions/stock-search";

export interface StockOption extends StockChoice {
  /** Shown on the right of the option, e.g. "₦12,500 · 5 on hand". */
  readonly detail?: string;
}

interface Props {
  readonly id: string;
  readonly "aria-label": string;
  readonly value: string;
  readonly placeholder: string;
  readonly className: string;
  /** Stock that can be picked; with none, this is a plain text box. */
  readonly options: readonly StockOption[];
  /** The line's own item, if it has one. */
  readonly pickedId?: string;
  readonly onChange: (text: string) => void;
  readonly onPick: (itemId: string) => void;
}

interface Place {
  readonly left: number;
  readonly width: number;
  readonly top?: number;
  readonly bottom?: number;
}

export function LineDescriptionField({
  id,
  "aria-label": ariaLabel,
  value,
  placeholder,
  className,
  options,
  pickedId,
  onChange,
  onPick,
}: Props) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const [highlight, setHighlight] = React.useState(-1);
  const [place, setPlace] = React.useState<Place | null>(null);
  const listId = `${id}-stock`;

  const matches = React.useMemo(
    () => matchStockItems(options, showAll ? "" : value, { keepId: pickedId, limit: showAll ? 50 : 8 }),
    [options, value, showAll, pickedId],
  );
  const isOpen = open && matches.length > 0;

  // Keep the list under (or, near the bottom of the screen, above) the box.
  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const measure = () => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const roomBelow = window.innerHeight - rect.bottom;
      setPlace(
        roomBelow < 260 && rect.top > roomBelow
          ? { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 4 }
          : { left: rect.left, width: rect.width, top: rect.bottom + 4 },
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
  const pick = (itemId: string) => {
    onPick(itemId);
    close();
  };

  if (options.length === 0) {
    return (
      <input
        id={id}
        aria-label={ariaLabel}
        data-enter-first=""
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={className}
      />
    );
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        if (value.trim() === "") setShowAll(true);
      }
      setHighlight((h) => moveHighlight(h, matches.length, e.key as "ArrowDown" | "ArrowUp"));
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && isOpen) {
      // Pick the highlighted item; either way the editor's Enter flow then moves on.
      const chosen = matches[highlight];
      if (chosen) pick(chosen.id);
      else close();
    }
  };

  const list =
    isOpen && place
      ? createPortal(
          <ul
            id={listId}
            role="listbox"
            aria-label={`Stock items for ${ariaLabel.replace(/ Description$/, "").toLowerCase()}`}
            style={{ position: "fixed", left: place.left, width: Math.max(place.width, 280), top: place.top, bottom: place.bottom }}
            className="z-50 max-h-64 overflow-y-auto rounded-xl border border-borderSubtle bg-surface p-1.5 shadow-lg"
          >
            {matches.map((item, i) => (
              <li
                key={item.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === highlight}
                // Keep focus in the box, so the line stays the one being edited.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(item.id)}
                onMouseEnter={() => setHighlight(i)}
                className={`flex min-h-[40px] cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs transition ${
                  i === highlight ? "bg-surfaceAlt" : ""
                }`}
              >
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{item.name}</span>{" "}
                  <span className="text-mutedInk">{item.code}</span>
                  {!item.isActive && <span className="text-mutedInk"> — inactive</span>}
                </span>
                {item.detail && <span className="shrink-0 tabular-nums text-mutedInk">{item.detail}</span>}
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
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen && highlight >= 0 ? `${listId}-${highlight}` : undefined}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setShowAll(false);
          setHighlight(-1);
          setOpen(e.target.value.trim() !== "");
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
        // With the full list open, a tap on the box closes it, as on the chevron.
        onClick={() => {
          if (isOpen && showAll) close();
        }}
        placeholder={placeholder}
        className={`${className} pr-10`}
      />
      <button
        type="button"
        // Out of the Tab and Enter order: the arrow keys open the list from the box.
        tabIndex={-1}
        aria-label={`Show stock items for ${ariaLabel.replace(/ Description$/, "").toLowerCase()}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const box = wrapRef.current?.querySelector("input");
          box?.focus();
          if (isOpen) close();
          else {
            setShowAll(true);
            setOpen(true);
          }
        }}
        className="absolute right-0.5 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-mutedInk hover:bg-surfaceAlt min-[1100px]:h-8 min-[1100px]:w-8"
      >
        <ChevronDown className="h-4 w-4" aria-hidden="true" />
      </button>
      {list}
    </div>
  );
}
