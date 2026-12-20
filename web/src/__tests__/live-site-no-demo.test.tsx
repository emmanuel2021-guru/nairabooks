/** The demo company stays in local development and is unreachable on the live site. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LandingPageClient } from "@/components/LandingPageClient";
import { registerWorkspaceAccountViaBff, resetLocalAuthStateForTesting, SESSION_COOKIE_NAME } from "@/lib/auth-bff";
import { requireSignIn } from "@/lib/require-sign-in";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      sessionToken && name === SESSION_COOKIE_NAME ? { name, value: sessionToken } : undefined,
  }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

function liveSite(): void {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NAIRABOOKS_SESSION_SECRET", "s".repeat(48));
  vi.stubEnv("NAIRABOOKS_DEMO_PASSWORD", "");
  resetLocalAuthStateForTesting();
}

afterEach(() => {
  cleanup();
  sessionToken = undefined;
  vi.unstubAllEnvs();
  resetLocalAuthStateForTesting();
});

describe("requireSignIn", () => {
  it("sends signed-out visitors on the live site to the sign-in page", async () => {
    liveSite();
    await expect(requireSignIn()).rejects.toThrow("REDIRECT /login");
    sessionToken = "expired.token";
    await expect(requireSignIn()).rejects.toThrow("REDIRECT /login");
  });

  it("lets a signed-in company through on the live site", async () => {
    liveSite();
    const res = registerWorkspaceAccountViaBff(
      JSON.stringify({
        fullName: "Live Owner",
        email: `live-${Date.now()}@company.ng`,
        password: "Hardened#2026",
        workspaceName: "Live Company Ltd",
        rcNumber: "RC 616161",
      }),
    );
    expect(res.status).toBe(201);
    sessionToken = decodeURIComponent(res.setCookie!.split(";")[0]!.split("=").slice(1).join("="));
    await expect(requireSignIn()).resolves.toBeUndefined();
  });

  it("keeps the demo company open in local development", async () => {
    await expect(requireSignIn()).resolves.toBeUndefined();
  });

  it("guards every workspace page", () => {
    const appDir = join(process.cwd(), "src", "app");
    const publicAreas = new Set(["login", "signup", "forgot-password", "reset-password", "dev"]);
    const pages = (readdirSync(appDir, { recursive: true }) as string[])
      .map((p) => p.replace(/\\/g, "/"))
      .filter((p) => p.endsWith("/page.tsx") && !publicAreas.has(p.split("/")[0]!));
    expect(pages.length).toBeGreaterThanOrEqual(17);
    const unguarded = pages.filter((p) => !readFileSync(join(appDir, p), "utf-8").includes("await requireSignIn();"));
    expect(unguarded).toEqual([]);
  });
});

describe("home page", () => {
  it("offers the demo only where it exists", () => {
    const { unmount } = render(<LandingPageClient activeSession={null} />);
    expect(screen.queryByText(/Live Demo/i)).toBeNull();
    expect(screen.queryByText(/sample Lagos business/i)).toBeNull();
    unmount();
    render(<LandingPageClient activeSession={null} showDemo />);
    expect(screen.getAllByRole("link", { name: /Live Demo/i }).length).toBe(2);
  });
});
