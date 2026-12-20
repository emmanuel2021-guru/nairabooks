/**
 * Lines that are half filled in, for the note above a document's line table (document layout).
 * An empty line is not a problem (it is dropped or flagged when saving); a line with some of its
 * details is, until it has a description, a quantity and a price.
 */
import type { TransactionLineItem } from "@/components/transactions/transactions-data";

export interface LineIssue {
  readonly lineId: string;
  /** 1-based, as the table numbers its lines. */
  readonly lineNumber: number;
  /** e.g. "needs a price" or "needs a description and a price". */
  readonly needs: string;
}

function joinNeeds(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** What each started-but-unfinished line is missing, in table order. */
export function lineIssues(lines: readonly Pick<TransactionLineItem, "id" | "description" | "quantity" | "unitPriceNgn">[]): LineIssue[] {
  const issues: LineIssue[] = [];
  lines.forEach((line, i) => {
    const hasDescription = line.description.trim() !== "";
    const hasPrice = line.unitPriceNgn > 0;
    if (!hasDescription && !hasPrice) return; // not started
    const missing: string[] = [];
    if (!hasDescription) missing.push("a description");
    if (!(line.quantity > 0)) missing.push("a quantity");
    if (!hasPrice) missing.push("a price");
    if (missing.length > 0) issues.push({ lineId: line.id, lineNumber: i + 1, needs: `needs ${joinNeeds(missing)}` });
  });
  return issues;
}

/** "Line 2 needs a price · Line 3 needs a description", or "" when every started line is complete. */
export function describeLineIssues(issues: readonly LineIssue[], prefix = "Line"): string {
  return issues.map((i) => `${prefix} ${i.lineNumber} ${i.needs}`).join(" · ");
}
