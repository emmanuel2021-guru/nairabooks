"use client";

import React from "react";
import { roundNaira } from "@/lib/posting-rules";

/** "1234567.5" -> "1,234,567.5": groups the whole part, keeps the decimals as typed. */
export function groupMoneyText(clean: string): string {
  const [whole, ...rest] = clean.split(".");
  const grouped = (whole ?? "").replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return rest.length > 0 ? `${grouped || "0"}.${rest.join("")}` : grouped;
}

/**
 * A pasted amount with more than two decimals ("1,234.565"), rounded to the kobo (half up), or
 * null when it needs no rounding. Typing stops at two decimals; a paste is rounded, not cut off.
 */
export function roundedPastedAmount(text: string): number | null {
  if (text.includes("-")) return null;
  const digits = text.replace(/[^\d.]/g, "");
  if (!/^\d*\.\d{3,}$/.test(digits)) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? roundNaira(n) : null;
}

/** Keep digits and the first decimal point only, to the kobo (two decimals). */
export function cleanMoneyText(text: string): string {
  const digits = text.replace(/[^\d.]/g, "");
  const dot = digits.indexOf(".");
  return dot < 0 ? digits : digits.slice(0, dot + 1) + digits.slice(dot + 1).replace(/\./g, "").slice(0, 2);
}

function formatMoneyValue(value: number): string {
  return Number.isFinite(value) ? groupMoneyText(String(value)) : "0";
}

type MoneyInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  readonly value: number;
  /** The typed amount as a number (unrounded: the caller rounds to the kobo). */
  readonly onValueChange: (value: number) => void;
  /** Called when a minus sign is typed and refused, so the page can say why nothing changed. */
  readonly onRefusedMinus?: () => void;
};

/**
 * A Naira amount box that shows thousands separators while you type (50000 reads 50,000).
 * The caret stays after the same digit when a separator is added or removed.
 */
export function MoneyInput({ value, onValueChange, onRefusedMinus, onBlur, ...rest }: MoneyInputProps) {
  const [text, setText] = React.useState(() => formatMoneyValue(value));
  const ref = React.useRef<HTMLInputElement>(null);
  const caretDigits = React.useRef<number | null>(null);

  // Follow changes made elsewhere (an inventory pick, a price tier, rounding to the kobo).
  React.useEffect(() => {
    const shown = Number(cleanMoneyText(text)) || 0;
    if (shown !== value) setText(formatMoneyValue(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Put the caret back after the same number of digits once the grouped text renders.
  React.useLayoutEffect(() => {
    const el = ref.current;
    const want = caretDigits.current;
    if (!el || want === null || document.activeElement !== el) return;
    caretDigits.current = null;
    let pos = 0;
    for (let seen = 0; pos < text.length && seen < want; pos++) {
      if (/[\d.]/.test(text[pos]!)) seen++;
    }
    el.setSelectionRange(pos, pos);
  }, [text]);

  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const raw = e.target.value;
        // Amounts here are never negative: a typed minus is refused rather than silently dropped
        // (which would turn -5,000 into 5,000).
        if (raw.includes("-")) {
          onRefusedMinus?.();
          return;
        }
        const caret = e.target.selectionStart ?? raw.length;
        caretDigits.current = raw.slice(0, caret).replace(/[^\d.]/g, "").length;
        const clean = cleanMoneyText(raw);
        setText(groupMoneyText(clean));
        onValueChange(Number(clean) || 0);
      }}
      onPaste={(e) => {
        const el = e.currentTarget;
        // Only a paste over the whole box (or into an empty one) is rounded; otherwise as typed.
        const whole = (el.selectionStart ?? 0) === 0 && (el.selectionEnd ?? 0) === el.value.length;
        const rounded = whole ? roundedPastedAmount(e.clipboardData.getData("text")) : null;
        if (rounded === null) return;
        e.preventDefault();
        setText(formatMoneyValue(rounded));
        onValueChange(rounded);
      }}
      onBlur={(e) => {
        // Tidy a trailing "." or the caller's rounding once the user leaves the box.
        setText(formatMoneyValue(value));
        onBlur?.(e);
      }}
    />
  );
}
