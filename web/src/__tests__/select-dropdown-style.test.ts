/**
 * Guard: every <select> in the app gets the NairaBooks dropdown (our chevron, and the rounded
 * list with a tick where the browser supports `appearance: base-select`), with nothing to opt in.
 * This used to be scoped to `.nb-editor`, so selects on other pages showed the browser's plain list.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB_SRC = join(__dirname, "..");
const css = readFileSync(join(WEB_SRC, "app", "globals.css"), "utf8");
const GLOBAL_SELECT = "select:not([multiple]):not([size])";

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" ? [] : tsxFiles(full);
    return full.endsWith(".tsx") ? [full] : [];
  });
}

describe("app-wide dropdown style", () => {
  it("styles every single-choice select globally, not only inside one page", () => {
    // The closed box: chevron and room for it.
    expect(css).toMatch(new RegExp(`\\n${escape(GLOBAL_SELECT)} \\{[^}]*background-image`));
    // The open list, drawn by us where supported.
    const supports = css.slice(css.indexOf("@supports (appearance: base-select)"));
    expect(supports.length).toBeGreaterThan(0);
    expect(supports).toContain(`${GLOBAL_SELECT}::picker(select)`);
    expect(supports).toContain(`${GLOBAL_SELECT} option::checkmark`);
  });

  it("does not scope select styling to a wrapper class again", () => {
    const scoped = css.match(/\.[\w-]+\s+select(?![\w-])[^{]*\{[^}]*(appearance|::picker)/g) ?? [];
    // `.dark select` (colour scheme / chevron colour) is the only allowed prefix.
    expect(scoped.filter((rule) => !rule.startsWith(".dark "))).toEqual([]);
    expect(css).not.toMatch(/\.nb-editor select/);
  });

  it("no component draws a second chevron icon beside a select", () => {
    const offenders: string[] = [];
    for (const file of tsxFiles(WEB_SRC)) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/<\/select>\s*<(ChevronDown|ChevronsUpDown)\b/g)) {
        const line = src.slice(0, m.index).split("\n").length;
        offenders.push(`${relative(WEB_SRC, file)}:${line}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
