/** The desktop sidebar folds to an icon rail and remembers it. */
import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SIDEBAR_STORAGE_KEY, TopNavCapsule } from "@/components/TopNavCapsule";
import { WorkspaceModeProvider } from "@/state/workspace-mode";

afterEach(() => {
  delete document.documentElement.dataset.nbSidebar;
  window.localStorage.removeItem(SIDEBAR_STORAGE_KEY);
});

function renderShell() {
  return render(
    <WorkspaceModeProvider>
      <TopNavCapsule activeTab="transactions" />
    </WorkspaceModeProvider>,
  );
}

describe("sidebar collapse", () => {
  it("folds to a rail, keeps link names, and remembers the choice", () => {
    const { unmount } = renderShell();
    const toggle = screen.getByRole("button", { name: "Collapse navigation" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(toggle);
    expect(document.documentElement.dataset.nbSidebar).toBe("collapsed");
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("collapsed");
    const expand = screen.getByRole("button", { name: "Expand navigation" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");

    // Labels are hidden by CSS in the rail, so links carry their own names and hover tips.
    const tx = screen.getByRole("link", { name: /^Transactions$/ });
    expect(tx.getAttribute("title")).toBe("Transactions");
    expect(screen.getByRole("link", { name: "Tax engine" })).toBeTruthy();
    unmount();

    // A new page starts folded (theme-init.js sets the attribute before paint).
    renderShell();
    expect(screen.getByRole("button", { name: "Expand navigation" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(document.documentElement.dataset.nbSidebar).toBeUndefined();
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("expanded");
    expect(screen.getByRole("link", { name: /^Transactions$/ }).getAttribute("title")).toBeNull();
  });
});
