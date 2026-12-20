/**
 * Search rules for the admin record pickers (vendors, customers, accounts, sales reps, stock):
 * which options match what has been typed, and which option a typed text names exactly.
 * Pure rules; the box itself is RecordSearchField. Matching is the stock search's own.
 */
import { matchStockItems } from "@/components/transactions/stock-search";

export interface PickerOption {
  /** What is saved on the record. */
  readonly value: string;
  readonly code: string;
  readonly name: string;
  /** Shown on the right of the option, e.g. the account's category or "inactive". */
  readonly detail?: string;
  /** What the box shows once this is picked; defaults to the value. */
  readonly text?: string;
}

/** The text the box shows for a saved value: the option's text, or the value itself. */
export function pickerText(options: readonly PickerOption[], value: string): string {
  const option = options.find((o) => o.value === value);
  return option ? (option.text ?? option.value) : value;
}

/** Options whose code or name contain every typed word, best first (all of them for no text). */
export function matchPickerOptions(
  options: readonly PickerOption[],
  query: string,
  limit = 8,
): PickerOption[] {
  const choices = options.map((o) => ({ id: o.value, code: o.code, name: o.name, isActive: true, option: o }));
  return matchStockItems(choices, query, { limit }).map((c) => c.option);
}

/** The option a typed text names exactly (its value, box text, name or "code name"), ignoring case. */
export function exactPickerOption(options: readonly PickerOption[], typed: string): PickerOption | undefined {
  const t = typed.trim().toLowerCase();
  if (!t) return undefined;
  return options.find((o) =>
    [o.value, o.text ?? "", o.name, `${o.code} ${o.name}`, `${o.code} — ${o.name}`].some((s) => s.toLowerCase() === t),
  );
}
