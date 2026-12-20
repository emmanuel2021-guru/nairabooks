/**
 * Enter moves through a document editor the way it does on a paper form or a spreadsheet:
 * Enter goes to the next box, Shift+Enter to the previous one, and Enter on the last box of a
 * filled-in last line adds a new line. Text areas keep Enter for a new line, and buttons and
 * tick boxes keep their own keys.
 *
 * The page marks what this needs with data attributes:
 *  - `data-enter-lines` on a line table, `data-enter-row` on each of its lines,
 *    `data-enter-blank` on a line with nothing in it yet, `data-enter-add` on its "add line" button,
 *    and `data-enter-first` on the box a new line starts in (its description, not an optional picker);
 *  - `data-enter="off"` on anything Enter should leave alone.
 */

import { flushSync } from "react-dom";

export const ENTER_ATTR = {
  lines: "data-enter-lines",
  row: "data-enter-row",
  blank: "data-enter-blank",
  add: "data-enter-add",
  first: "data-enter-first",
  off: "data-enter",
} as const;

/** Input types you type or pick a value into (tick boxes, radios and buttons keep their keys). */
const VALUE_INPUT_TYPES = new Set(["text", "number", "date", "datetime-local", "month", "time", "email", "tel", "search", "url", "password"]);
const SELECTS_TEXT = new Set(["text", "number", "email", "tel", "search", "url"]);

interface KeyLike {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly defaultPrevented?: boolean;
  /** True while an input method (e.g. a phone keyboard's suggestions) is composing a word. */
  readonly isComposing?: boolean;
}

function isValueBox(el: Element): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && VALUE_INPUT_TYPES.has(el.type);
}

function switchedOff(el: Element): boolean {
  return el.closest(`[${ENTER_ATTR.off}="off"]`) !== null;
}

/** Whether this key press should move to another box (and not type, submit or toggle). */
export function isEnterToMove(key: KeyLike, target: EventTarget | null): boolean {
  if (key.key !== "Enter" || key.ctrlKey || key.altKey || key.metaKey || key.defaultPrevented || key.isComposing) return false;
  if (!(target instanceof Element) || !isValueBox(target) || target instanceof HTMLTextAreaElement) return false;
  return !switchedOff(target);
}

/** The boxes Enter can land on, in page order: enabled, editable and on screen. */
export function enterFields(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("input, select, textarea")).filter((el) => {
    if (!isValueBox(el)) return false;
    const box = el as HTMLInputElement;
    // A date box is read-only on phones (DateField) but still a step on the way.
    if (box.disabled || (box.readOnly && box.type !== "date") || el.tabIndex < 0) return false;
    if (switchedOff(el) || el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
    // Browsers that can tell skip boxes hidden by CSS (e.g. a layout for another screen width).
    const visible = (el as HTMLElement & { checkVisibility?: () => boolean }).checkVisibility;
    return typeof visible === "function" ? visible.call(el) : true;
  });
}

/** The box after (or before) `current`, or null at either end. */
export function nextField(fields: readonly HTMLElement[], current: Element, backwards = false): HTMLElement | null {
  const at = fields.indexOf(current as HTMLElement);
  if (at < 0) return null;
  return fields[backwards ? at - 1 : at + 1] ?? null;
}

/** Put the caret in `el`, selecting what is there so typing replaces it (a "0" price, say). */
export function focusField(el: HTMLElement): void {
  el.focus();
  if (el instanceof HTMLInputElement && SELECTS_TEXT.has(el.type)) {
    try {
      el.select();
    } catch {
      // Some input types can't be selected; the caret is enough.
    }
  }
}

/**
 * Enter on the last box of the last line of a line table: true when a new line should be added
 * (the line has something in it), so the table never fills with empty lines.
 */
function wantsNewLine(target: Element, root: ParentNode): HTMLButtonElement | null {
  const row = target.closest(`[${ENTER_ATTR.row}]`);
  const table = row?.closest(`[${ENTER_ATTR.lines}]`);
  if (!row || !table || row.hasAttribute(ENTER_ATTR.blank)) return null;
  const rows = table.querySelectorAll(`[${ENTER_ATTR.row}]`);
  if (rows[rows.length - 1] !== row) return null;
  const inRow = enterFields(row);
  if (inRow[inRow.length - 1] !== target) return null;
  const add = table.querySelector<HTMLButtonElement>(`[${ENTER_ATTR.add}]`);
  return add && !add.disabled && root.contains(add) ? add : null;
}

/**
 * Handle Enter inside `root`. Returns true when it moved the focus (the caller should then stop
 * the key doing anything else).
 */
export function handleEnterKey(key: KeyLike, target: EventTarget | null, root: HTMLElement): boolean {
  if (!isEnterToMove(key, target)) return false;
  const current = target as HTMLElement;
  const backwards = key.shiftKey === true;

  const add = backwards ? null : wantsNewLine(current, root);
  if (add) {
    const table = add.closest(`[${ENTER_ATTR.lines}]`)!;
    const before = table.querySelectorAll(`[${ENTER_ATTR.row}]`).length;
    // Render the new line straight away, so keys typed right after Enter land in it.
    flushSync(() => add.click());
    // (If it still isn't there, e.g. outside React, try again over the next few frames.)
    const focusNewLine = (triesLeft: number) => {
      const rows = table.querySelectorAll(`[${ENTER_ATTR.row}]`);
      const last = rows[rows.length - 1];
      if (rows.length > before && last) {
        const boxes = enterFields(last);
        const first = boxes.find((b) => b.hasAttribute(ENTER_ATTR.first)) ?? boxes[0];
        if (first) focusField(first);
      } else if (triesLeft > 0) {
        setTimeout(() => focusNewLine(triesLeft - 1), 16);
      }
    };
    focusNewLine(10);
    return true;
  }

  const next = nextField(enterFields(root), current, backwards);
  if (!next) return false;
  focusField(next);
  return true;
}
