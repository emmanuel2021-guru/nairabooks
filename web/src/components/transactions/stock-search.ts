/**
 * Stock search for a line's description box: which stock items match what has been typed.
 * Pure rules; the box itself is LineDescriptionField.
 */

export interface StockChoice {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

function words(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Active items whose code or name contains every word typed, best first: a code or name that
 * starts with the text, then the rest in their original order. An empty search lists them all.
 * `keepId` is the line's own item, which is listed even when inactive (a saved line keeps it).
 */
export function matchStockItems<T extends StockChoice>(
  items: readonly T[],
  query: string,
  { limit = 8, keepId }: { limit?: number; keepId?: string } = {},
): T[] {
  const pickable = items.filter((i) => i.isActive || i.id === keepId);
  const typed = words(query);
  if (typed.length === 0) return pickable.slice(0, limit);
  const q = query.trim().toLowerCase();
  const scored = pickable
    .map((item, order) => {
      const code = item.code.toLowerCase();
      const name = item.name.toLowerCase();
      const haystack = `${code} ${name}`;
      if (!typed.every((w) => haystack.includes(w))) return null;
      const rank = code.startsWith(q) || name.startsWith(q) ? 0 : 1;
      return { item, rank, order };
    })
    .filter((s): s is { item: T; rank: number; order: number } => s !== null);
  scored.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return scored.slice(0, limit).map((s) => s.item);
}

/** Moves the highlighted option with the arrow keys, wrapping round; -1 means none highlighted. */
export function moveHighlight(current: number, count: number, key: "ArrowDown" | "ArrowUp"): number {
  if (count === 0) return -1;
  if (key === "ArrowDown") return current < 0 || current >= count - 1 ? 0 : current + 1;
  return current <= 0 ? count - 1 : current - 1;
}
