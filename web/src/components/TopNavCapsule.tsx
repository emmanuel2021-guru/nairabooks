"use client";

/**
 * Workspace shell (CRM-dashboard layout): a left sidebar with the workspace badge, primary
 * navigation, "Books" shortcuts and recent records, plus a slim top bar with the page title.
 * Below `lg` the same sidebar slides in as a drawer from the menu button, and the bottom tab
 * bar stays available. Kept under the `TopNavCapsule` name so every page picks it up.
 */
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeftRight,
  BarChart3,
  BookOpenText,
  ChevronRight,
  Layers,
  LayoutGrid,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  Plus,
  Scale,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { usePageCrumb } from "@/state/page-crumb";
import { growPill } from "@/components/ui/button";
import { ThemeToggle } from "./theme/ThemeToggle";
import { FileSettingsModal } from "./settings/FileSettingsModal";
import { MobileQuickActionFab } from "./mobile/MobileQuickActionFab";
import { GlobalSearch, type SearchDestination } from "./workspace/GlobalSearch";
import {
  loadTransactions,
  TRANSACTIONS_STORE_EVENT,
} from "@/components/transactions/transactions-store";
import { DRAWER_SLIDE, INDICATOR_SLIDE } from "@/lib/motion";

export type NavTabId =
  | "overview"
  | "transactions"
  | "reconcile"
  | "reports"
  | "admin"
  | "books"
  | "people"
  | "tax"
  | "packs"
  | "settings"
  | "security";

type IconType = React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

interface NavItem {
  readonly id: NavTabId;
  readonly label: string;
  readonly href: string;
  readonly icon: IconType;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: "overview", label: "Overview", href: "/overview", icon: LayoutGrid },
  { id: "transactions", label: "Transactions", href: "/transactions", icon: ArrowLeftRight },
  { id: "reconcile", label: "Reconcile", href: "/reconcile", icon: Scale },
  { id: "reports", label: "Reports", href: "/reports", icon: BarChart3 },
  { id: "admin", label: "Admin", href: "/admin", icon: ShieldCheck },
];

/** Colour-coded shortcuts (the reference's "Pipelines" group), pointing at NairaBooks books. */
const BOOK_LINKS: readonly { id: NavTabId; label: string; href: string; icon: IconType; tone: string }[] = [
  { id: "books", label: "General journal", href: "/books/journal", icon: BookOpenText, tone: "text-highlight" },
  { id: "tax", label: "Tax engine", href: "/tax", icon: Percent, tone: "text-accentBlue" },
  { id: "people", label: "Operations", href: "/operations", icon: Users, tone: "text-accentGreen" },
  { id: "packs", label: "Industry packs", href: "/packs", icon: Layers, tone: "text-accentYellow" },
];

const PAGE_TITLES: Readonly<Record<NavTabId, { label: string; icon: IconType }>> = {
  overview: { label: "Overview", icon: LayoutGrid },
  transactions: { label: "Transactions", icon: ArrowLeftRight },
  reconcile: { label: "Reconcile", icon: Scale },
  reports: { label: "Reports", icon: BarChart3 },
  admin: { label: "Admin", icon: ShieldCheck },
  books: { label: "General journal", icon: BookOpenText },
  people: { label: "Operations", icon: Users },
  tax: { label: "Tax engine", icon: Percent },
  packs: { label: "Industry packs", icon: Layers },
  settings: { label: "Settings", icon: Settings },
  security: { label: "Security & audit", icon: ShieldCheck },
};

const LG_QUERY = "(min-width: 1024px)";

/** Desktop sidebar folded to an icon rail. Read before first paint by /theme-init.js. */
export const SIDEBAR_STORAGE_KEY = "nairabooks.sidebar";

function readCollapsed(): boolean {
  return document.documentElement.dataset.nbSidebar === "collapsed";
}

function writeCollapsed(collapsed: boolean): void {
  if (collapsed) document.documentElement.dataset.nbSidebar = "collapsed";
  else delete document.documentElement.dataset.nbSidebar;
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "collapsed" : "expanded");
  } catch {
    // Ignore (private mode): the choice just won't be remembered.
  }
}

interface RecentItem {
  readonly id: string;
  readonly label: string;
  readonly href: string;
}

function useRecentRecords(): readonly RecentItem[] {
  const [items, setItems] = useState<readonly RecentItem[]>([]);
  useEffect(() => {
    const sync = () => {
      const recent = [...loadTransactions()]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 3)
        .map((tx) => ({
          id: tx.id,
          label: `${tx.reference} · ${tx.counterparty}`,
          href: `/transactions/${tx.typeId}/${encodeURIComponent(tx.id)}`,
        }));
      setItems(recent);
    };
    sync();
    window.addEventListener(TRANSACTIONS_STORE_EVENT, sync);
    return () => window.removeEventListener(TRANSACTIONS_STORE_EVENT, sync);
  }, []);
  return items;
}

function useWorkspaceLabel(): { name: string; detail: string } {
  const [label, setLabel] = useState({ name: "NairaBooks", detail: "Workspace" });
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { workspace?: { legalName?: string; rcNumber?: string } } | null) => {
        if (!cancelled && body?.workspace?.legalName) {
          setLabel({ name: body.workspace.legalName, detail: body.workspace.rcNumber ?? "Workspace" });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return label;
}

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

export function TopNavCapsule({ activeTab }: { readonly activeTab: NavTabId }) {
  const { mode, setMode } = useWorkspaceMode();
  const prefersReduced = useReducedMotion();
  const [isFileSettingsOpen, setIsFileSettingsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(true);
  // From the <html> attribute after mount (set before paint, so no flash of the wide sidebar).
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(readCollapsed()), []);
  function toggleCollapsed() {
    const next = !collapsed;
    writeCollapsed(next);
    setCollapsed(next);
  }
  /** Names appear as hover tips only while the labels are hidden. */
  const railTip = (label: string) => (collapsed && isDesktop ? label : undefined);
  const recents = useRecentRecords();
  const workspace = useWorkspaceLabel();
  const page = PAGE_TITLES[activeTab];
  const PageIcon = page.icon;
  const crumb = usePageCrumb();
  const searchRecents: SearchDestination[] = recents.map((r) => ({
    id: `recent-${r.id}`,
    group: "Recent",
    label: r.label,
    href: r.href,
  }));

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(LG_QUERY);
    const update = () => {
      setIsDesktop(mq.matches);
      if (mq.matches) setDrawerOpen(false);
    };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  async function handleSignOut() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      if (typeof window !== "undefined") {
        try {
          window.localStorage.removeItem("nairabooks_active_workspace");
        } catch {
          // Ignore
        }
      }
      window.location.assign("/login");
    }
  }

  // Off-canvas on small screens: hidden from keyboard & screen readers until opened.
  const sidebarHidden = !isDesktop && !drawerOpen;

  return (
    <>
      <div
        id="nb-workspace-sidebar"
        // Above the phone's bottom tab bar (z-50) and quick-add button (z-40), which would otherwise
        // cover the drawer's last row: theme, settings and sign-out.
        className={`nb-sidebar fixed inset-y-0 left-0 z-[60] flex w-64 flex-col border-r border-borderSubtle bg-sidebar transition-[transform,width] duration-300 ease-nb-out motion-reduce:transition-none lg:translate-x-0 ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
        aria-hidden={sidebarHidden || undefined}
        inert={sidebarHidden || undefined}
      >
        {/* Workspace badge */}
        <div className="nb-sidebar-head flex h-16 shrink-0 items-center justify-between gap-2 px-4">
          <Link
            href="/"
            aria-label={`${workspace.name}, home`}
            title={railTip(workspace.name)}
            className={`flex min-h-[44px] min-w-0 items-center gap-2.5 rounded-xl ${focusRing}`}
          >
            <span
              aria-hidden="true"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-bold text-white"
            >
              ₦
            </span>
            <span className="nb-sidebar-label min-w-0">
              <span className="block truncate text-sm font-semibold text-ink">{workspace.name}</span>
              <span className="block truncate text-2xs font-medium text-mutedInk">{workspace.detail}</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="Close navigation"
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink lg:hidden ${growPill} ${focusRing}`}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="nb-sidebar-scroll flex-1 space-y-6 overflow-y-auto px-3 pb-4 pt-2">
          {/* Primary navigation */}
          <nav aria-label="Primary workspace navigation">
            <ul className="space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const isActive = item.id === activeTab;
                const Icon = item.icon;
                return (
                  <li key={item.id} className="relative">
                    {isActive && (
                      <motion.span
                        layoutId="nb-sidebar-active"
                        transition={prefersReduced ? { duration: 0 } : INDICATOR_SLIDE}
                        className="absolute inset-0 rounded-xl bg-surfaceSubtle"
                        aria-hidden="true"
                      />
                    )}
                    <Link
                      href={item.href}
                      aria-current={isActive ? "page" : undefined}
                      aria-label={item.label}
                      title={railTip(item.label)}
                      onClick={() => setDrawerOpen(false)}
                      className={`nb-sidebar-item relative flex min-h-[44px] items-center gap-3 whitespace-nowrap rounded-xl px-3 text-sm transition-colors duration-nb-fast ease-nb-standard ${focusRing} ${
                        isActive ? "font-semibold text-ink" : `font-medium text-mutedInk hover:text-ink ${growPill}`
                      }`}
                    >
                      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                      <span className="nb-sidebar-label">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Books shortcuts */}
          <section aria-labelledby="nb-sidebar-books" className="nb-sidebar-books">
            <h2 id="nb-sidebar-books" className="nb-sidebar-label px-3 pb-1.5 text-xs font-semibold text-mutedInk">
              Books
            </h2>
            <ul className="space-y-0.5">
              {BOOK_LINKS.map((link) => {
                const Icon = link.icon;
                const isActive = link.id === activeTab;
                return (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      aria-current={isActive ? "page" : undefined}
                      aria-label={link.label}
                      title={railTip(link.label)}
                      onClick={() => setDrawerOpen(false)}
                      className={`nb-sidebar-item flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm transition-colors duration-nb-fast ease-nb-standard ${focusRing} ${
                        isActive ? "bg-surfaceSubtle font-semibold text-ink" : `font-medium text-mutedInk hover:text-ink ${growPill}`
                      }`}
                    >
                      <Icon className={`h-5 w-5 shrink-0 ${link.tone}`} aria-hidden="true" />
                      <span className="nb-sidebar-label truncate">{link.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Recent records */}
          <section aria-labelledby="nb-sidebar-recents" className="nb-sidebar-expanded-only">
            <h2 id="nb-sidebar-recents" className="px-3 pb-1.5 text-xs font-semibold text-mutedInk">
              Recents
            </h2>
            {recents.length === 0 ? (
              <p className="px-3 text-sm text-mutedInk">Your latest records will show here.</p>
            ) : (
              <ul className="space-y-0.5">
                {recents.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-mutedInk transition-colors duration-nb-fast ease-nb-standard hover:text-ink ${growPill} ${focusRing}`}
                    >
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Preferences & account */}
        <div className="shrink-0 space-y-3 border-t border-borderSubtle p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div
            role="group"
            aria-label="Interface complexity mode"
            className="nb-sidebar-mode grid grid-cols-2 rounded-full bg-surfaceSubtle p-1"
          >
            {(["simple", "pro"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`min-h-[44px] rounded-full px-3 text-sm capitalize transition-colors duration-nb-fast ease-nb-standard ${focusRing} ${
 mode === m
 ? "bg-surface font-medium text-ink shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
 : "font-medium text-mutedInk hover:text-ink"
 }`}
              >
                {m === "simple" ? "Simple" : "Pro"}
              </button>
            ))}
          </div>
          <div className="nb-sidebar-tools flex items-center justify-between">
            <ThemeToggle />
            <div className="flex items-center gap-1">
              <Link
                href="/security"
                title="Settings & File Operations"
                aria-label="Settings"
                aria-haspopup="dialog"
                aria-expanded={isFileSettingsOpen}
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                    e.preventDefault();
                    setIsFileSettingsOpen(true);
                  }
                }}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink ${growPill} ${focusRing}`}
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                title="Sign Out"
                aria-label="Sign Out"
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink hover:text-destructiveSoftInk ${growPill} ${focusRing}`}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Drawer scrim (small screens) */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            key="scrim"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
            initial={prefersReduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReduced ? undefined : { opacity: 0 }}
            transition={DRAWER_SLIDE}
            className="fixed inset-0 z-[55] bg-night/40 lg:hidden"
          />
        )}
      </AnimatePresence>

      {/* Top bar: page title */}
      <header className="sticky top-0 z-30 border-b border-borderSubtle bg-canvas/90 backdrop-blur-md">
        <div className="flex h-16 items-center gap-2 px-3 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation"
            aria-controls="nb-workspace-sidebar"
            aria-expanded={drawerOpen}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-ink lg:hidden ${growPill} ${focusRing}`}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand navigation" : "Collapse navigation"}
            title={collapsed ? "Expand navigation" : "Collapse navigation"}
            aria-controls="nb-workspace-sidebar"
            aria-expanded={!collapsed}
            data-testid="sidebar-collapse-toggle"
            className={`-ml-2 hidden min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-mutedInk hover:text-ink lg:inline-flex ${growPill} ${focusRing}`}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-5 w-5" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
          {crumb ? (
            <nav aria-label="Breadcrumb" className="min-w-0">
              <ol className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                <li className="flex shrink-0 items-center gap-2.5">
                  <PageIcon className="h-5 w-5 text-mutedInk" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={crumb.onBack}
                    className={`rounded text-mutedInk transition-colors hover:text-ink ${focusRing}`}
                  >
                    {page.label}
                  </button>
                </li>
                <li className="flex min-w-0 items-center gap-1.5 text-ink">
                  <ChevronRight className="h-4 w-4 shrink-0 text-mutedInk" aria-hidden="true" />
                  <span aria-current="page" className="truncate">
                    {crumb.label}
                  </span>
                </li>
              </ol>
            </nav>
          ) : (
            <p className="flex items-center gap-2.5 text-sm font-medium text-ink">
              <PageIcon className="h-5 w-5 text-mutedInk" aria-hidden="true" />
              {page.label}
            </p>
          )}
          <div className="ml-auto flex items-center gap-2">
            <GlobalSearch recents={searchRecents} shortcuts={activeTab !== "admin"} />
            {activeTab !== "transactions" ? (
              <Link
                href="/transactions"
                className={`hidden min-h-[40px] items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors duration-nb-fast hover:bg-primaryHover sm:inline-flex ${focusRing}`}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New transaction
              </Link>
            ) : null}
          </div>
        </div>
      </header>

      {/* Bottom tab bar (below lg) */}
      <nav
        aria-label="Mobile workspace navigation"
        className="nb-mobile-bottom-nav flex lg:hidden items-center justify-around h-16 bg-canvas/95 backdrop-blur-lg border-t border-borderSubtle px-2 pb-safe"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = item.id === activeTab;
          const Icon = item.icon;
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-label={`Mobile ${item.label}`}
              aria-current={isActive ? "page" : undefined}
              className={`flex flex-col items-center justify-center min-w-[56px] min-h-[44px] py-1 px-2 shrink-0 whitespace-nowrap transition-colors duration-nb-fast ease-nb-standard ${focusRing} ${
                isActive ? "text-ink font-semibold" : "text-mutedInk hover:text-ink"
              }`}
            >
              <div
                className={`flex items-center justify-center h-7 w-12 rounded-full ${
                  isActive ? "bg-surfaceSubtle" : ""
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <span className="text-2xs font-semibold mt-0.5">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <MobileQuickActionFab />

      <FileSettingsModal isOpen={isFileSettingsOpen} onClose={() => setIsFileSettingsOpen(false)} />
    </>
  );
}
