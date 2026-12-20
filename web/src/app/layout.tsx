import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import { RouteLoaderOverlay } from "@/components/RouteLoaderOverlay";
import { WorkspaceModeProvider } from "@/state/workspace-mode";
import { ThemeModeProvider } from "@/state/theme-mode";
import { NigerianArtBackground } from "@/components/theme/NigerianArtBackground";
import { RecordsSync } from "@/components/records/RecordsSync";
import "./globals.css";

// Geist: a crisp, modern UI face (pairs with Geist Mono below). Same-width digits are
// switched on app-wide in globals.css, so money lines up in columns.
const uiSans = Geist({
  subsets: ["latin", "latin-ext"],
  variable: "--font-ios-sans",
  display: "swap",
});

// The naira sign drawn correctly, with two bars: Inter's glyph (SIL Open Font License),
// subset to U+20A6 only (~1.7 KB per weight). Listed first in every font stack, so ₦ is
// always drawn with two bars, whatever the UI font.
const nairaGlyph = localFont({
  src: [
    { path: "./fonts/naira-inter-400.ttf", weight: "400", style: "normal" },
    { path: "./fonts/naira-inter-500.ttf", weight: "500", style: "normal" },
    { path: "./fonts/naira-inter-600.ttf", weight: "600", style: "normal" },
    { path: "./fonts/naira-inter-700.ttf", weight: "700", style: "normal" },
    { path: "./fonts/naira-inter-800.ttf", weight: "800", style: "normal" },
  ],
  variable: "--font-naira",
  display: "swap",
  preload: true,
  fallback: [],
  adjustFontFallback: false,
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-ios-mono",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#006838",
};

export const metadata: Metadata = {
  title: "NairaBooks — Nigerian IFRS & Tax Act 2025 Workspace",
  description:
    "FRCN IFRS & Nigeria Tax Act 2025 native modular accounting platform for Nigerian SMEs.",
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${nairaGlyph.variable} ${uiSans.variable} ${geistMono.variable}`}
    >
      <head>
        <script src="/theme-init.js" />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased relative pb-20 lg:pb-6">
        <NigerianArtBackground />
        <a href="#main-content" className="nb-skip-link">
          Skip to main content
        </a>
        <ThemeModeProvider>
          <WorkspaceModeProvider>
            <RecordsSync />
            <RouteLoaderOverlay>{children}</RouteLoaderOverlay>
          </WorkspaceModeProvider>
        </ThemeModeProvider>
      </body>
    </html>
  );
}
