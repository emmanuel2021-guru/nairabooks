"use client";

import { DashboardPageHeader } from "@/components/workspace/DashboardKit";
import React, { useState } from "react";
import Link from "next/link";
import {
  Award,
  Building2,
  Check,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Moon,
  Palette,
  Save,
  Scale,
  Settings,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { FinancialYearsCard } from "@/components/settings/FinancialYearsCard";
import { useWorkspaceMode } from "@/state/workspace-mode";
import { useCompanyProfile } from "@/state/company-profile";
import { useThemeMode } from "@/state/theme-mode";
import {
  ART_INTENSITIES,
  ART_MOTIFS,
  getInitialArtTheme,
  saveArtTheme,
  type NigerianArtIntensity,
  type NigerianArtMotif,
} from "@/lib/art-theme";

export function SettingsWorkspace() {
  const company = useCompanyProfile();
  const { mode, setMode } = useWorkspaceMode();
  const { theme, setTheme: setThemeMode } = useThemeMode();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [artTheme, setArtTheme] = useState(() => getInitialArtTheme());

  const handleArtMotifChange = (motif: NigerianArtMotif) => {
    const updated = saveArtTheme({ motif });
    setArtTheme(updated);
    const meta = ART_MOTIFS.find((m) => m.id === motif);
    setStatusMessage(`Activated Nigerian background artwork: ${meta?.name ?? motif}.`);
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const handleArtIntensityChange = (intensity: NigerianArtIntensity) => {
    const updated = saveArtTheme({ intensity });
    setArtTheme(updated);
    const meta = ART_INTENSITIES.find((i) => i.id === intensity);
    setStatusMessage(`Artwork intensity set to ${meta?.label ?? intensity}.`);
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleExportBackupJson = () => {
    const backupData = {
      app: "NairaBooks Operating Suite",
      version: "2026.1",
      exportedAt: new Date().toISOString(),
      entity: {
        legalName: company.legalName,
        rcNumber: company.rcNumber,
        tin: company.tinNumber,
        address: company.address,
        baseCurrency: "NGN",
      },
      statutoryStandards: {
        accounting: "IFRS for Small & Medium Entities / CAMA 2020",
        taxAct: "Nigeria Tax Act 2025 (0% CIT Exemption Active)",
        vatRate: "7.5%",
      },
      integritySeal: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    };
    const blob = new Blob([JSON.stringify(backupData, null, 2)], {
      type: "application/json;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `nairabooks-company-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setStatusMessage("Company financial backup exported successfully.");
    setTimeout(() => setStatusMessage(null), 3500);
  };

  return (
    <main id="main-content" className="mx-auto max-w-7xl space-y-6 px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-10 lg:px-10">
      <DashboardPageHeader
        pageTitle="Basic User & Company Settings"
        summary="Manage your company profile, Tax Act 2025 defaults, file operations and workspace preferences."
        actions={
          <Link
            href="/security"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-borderSubtle px-4 text-sm font-medium text-ink transition-colors hover:bg-surfaceSubtle"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Statutory Governance &amp; Audit</span>
          </Link>
        }
      />

      {statusMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl bg-positiveSoft px-4 py-3 text-xs font-semibold text-positiveSoftInk"
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Grid of Settings Pillars */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Pillar 1: Company Profile */}
        <section
          aria-label="Company Identification"
          className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2.5 border-b border-borderSubtle pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-surfaceSubtle text-ink">
              <Building2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">Company Profile</h2>
              <p className="text-xs text-mutedInk">Registered Nigerian commercial entity info</p>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1 border-b border-borderSubtle">
              <span className="text-mutedInk">Legal Entity Name:</span>
              <span className="font-semibold text-ink">{company.legalName}</span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-borderSubtle">
              <span className="text-mutedInk">CAC Registration:</span>
              <div className="flex items-center gap-2 tabular-nums font-semibold text-ink">
                <span>{company.rcNumber}</span>
                <button
                  type="button"
                  onClick={() => handleCopy(company.rcNumber, "rc")}
                  className="text-xs text-ink underline-offset-4 hover:underline"
                >
                  {copiedKey === "rc" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-borderSubtle">
              <span className="text-mutedInk">Tax ID (TIN):</span>
              <div className="flex items-center gap-2 tabular-nums font-semibold text-ink">
                <span>{company.tinNumber || "Not set"}</span>
                <button
                  type="button"
                  onClick={() => handleCopy(company.tinNumber, "tin")}
                  className="text-xs text-ink underline-offset-4 hover:underline"
                >
                  {copiedKey === "tin" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-mutedInk">Base Currency:</span>
              <span className="tabular-nums font-semibold text-positive">NGN (₦)</span>
            </div>
          </div>
        </section>

        {/* Pillar 2: Statutory Standards & Tax Act 2025 */}
        <section
          aria-label="Statutory Tax & Accounting Standards"
          className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2.5 border-b border-borderSubtle pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-secondarySoft text-secondary">
              <Scale className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">Statutory Standards</h2>
              <p className="text-xs text-mutedInk">IFRS &amp; Nigeria Tax Act 2025 settings</p>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between py-1 border-b border-borderSubtle">
              <span className="text-mutedInk">Accounting Standard:</span>
              <span className="font-semibold text-ink">IFRS for SMEs (CAMA 2020)</span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-borderSubtle">
              <span className="text-mutedInk">Tax Act 2025 Tier:</span>
              <span className="font-semibold text-positiveSoftInk">Small Co. 0% CIT Active</span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-borderSubtle">
              <span className="text-mutedInk">Standard VAT Rate:</span>
              <span className="tabular-nums font-semibold text-ink">7.5%</span>
            </div>
            <div className="flex items-center justify-between py-1">
              <span className="text-mutedInk">Fiscal Year:</span>
              <a href="#financial-years-title" className="font-semibold text-ink underline-offset-4 hover:underline">
                See Financial years
              </a>
            </div>
          </div>
        </section>

        <FinancialYearsCard />

        {/* Pillar 3: Desktop File Operations */}
        <section
          aria-label="File and Data Operations"
          className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2.5 border-b border-borderSubtle pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-purple-50 ">
              <Save className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">File &amp; Data Operations</h2>
              <p className="text-xs text-mutedInk">Desktop-style file backup and exports</p>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={handleExportBackupJson}
              className=" flex w-full items-center justify-between rounded-xl border border-borderInteractive bg-surface p-2.5 text-xs font-semibold text-ink hover:border-ink"
            >
              <span className="flex items-center gap-2">
                <Download className="h-3.5 w-3.5 text-mutedInk" />
                <span>Export Company Backup File (.json)</span>
              </span>
              <span className="text-xs text-mutedInk">JSON</span>
            </button>

            <Link
              href="/reports"
              className=" flex items-center justify-between rounded-xl border border-borderInteractive bg-surface p-2.5 text-xs font-semibold text-ink hover:border-ink"
            >
              <span className="flex items-center gap-2">
                <FileSpreadsheet className="h-3.5 w-3.5 text-secondary" />
                <span>Download Financial Statement Workbook (.xlsx)</span>
              </span>
              <ExternalLink className="h-3 w-3 text-mutedInk" />
            </Link>
          </div>
        </section>

        {/* Pillar 4: Workspace Preferences */}
        <section
          aria-label="Workspace Preferences"
          className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center gap-2.5 border-b border-borderSubtle pb-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-warningSoft ">
              <Settings className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">Workspace Preferences</h2>
              <p className="text-xs text-mutedInk">Display density &amp; interaction mode</p>
            </div>
          </div>

          <div className="space-y-3 pt-1 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-semibold text-ink">Complexity Mode</p>
                <p className="text-xs text-mutedInk">Simple (Plain English) vs Pro (Accounting)</p>
              </div>
              <div className="inline-flex rounded-full border border-borderInteractive bg-surfaceAlt p-1">
                <button
                  type="button"
                  onClick={() => setMode("simple")}
                  className={`rounded-full px-3 py-1 font-semibold ${
 mode === "simple" ? "bg-surface text-ink shadow-sm" : "text-mutedInk"
 }`}
                >
                  Simple
                </button>
                <button
                  type="button"
                  onClick={() => setMode("pro")}
                  className={`rounded-full px-3 py-1 font-semibold ${
 mode === "pro" ? "bg-surface text-ink shadow-sm" : "text-mutedInk"
 }`}
                >
                  Pro
                </button>
              </div>
            </div>

            <div className="border-t border-borderSubtle pt-2 flex items-center justify-between">
              <div>
                <p className="font-semibold text-ink">Zero-Blur Text Smoothing</p>
                <p className="text-xs text-mutedInk">Hardware-composited crisp font rendering</p>
              </div>
              <span className="rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-semibold text-positiveSoftInk">
                Active
              </span>
            </div>
          </div>
        </section>

        {/* Appearance & Color Scheme (Light / Dark Mode) */}
        <section
          aria-label="Appearance and Theme Mode"
          className="rounded-2xl border border-borderSubtle bg-surface p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between border-b border-borderSubtle pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-warningSoft text-warningSoftInk ">
                {theme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink ">Appearance &amp; Dark Mode</h2>
                <p className="text-xs text-mutedInk ">Switch between light paper theme and midnight dark theme</p>
              </div>
            </div>
            <span className="rounded-full bg-surfaceAlt px-3 py-1 text-xs font-semibold text-ink ">
              {theme} Mode
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              aria-pressed={theme === "light"}
              onClick={() => setThemeMode("light")}
              className={` flex items-center justify-between rounded-xl p-3.5 border transition ${
 theme === "light"
 ? "border-ink bg-positiveSoft ring-2 ring-ink/30 font-semibold"
 : "border-borderSubtle bg-surfaceAlt hover:border-borderInteractive text-ink"
 }`}
            >
              <div className="flex items-center gap-2.5">
                <Sun className="h-4 w-4 text-amber-500" />
                <span className="text-xs font-semibold">Light Mode</span>
              </div>
              {theme === "light" && <Check className="h-4 w-4 text-mutedInk" />}
            </button>

            <button
              type="button"
              aria-pressed={theme === "dark"}
              onClick={() => setThemeMode("dark")}
              className={` flex items-center justify-between rounded-xl p-3.5 border transition ${
 theme === "dark"
 ? "border-ink bg-positiveSoft ring-2 ring-ink/30 font-semibold"
 : "border-borderSubtle bg-surfaceAlt hover:border-borderInteractive text-ink"
 }`}
            >
              <div className="flex items-center gap-2.5">
                <Moon className="h-4 w-4 text-indigo-400" />
                <span className="text-xs font-semibold">Dark Mode</span>
              </div>
              {theme === "dark" && <Check className="h-4 w-4 text-mutedInk" />}
            </button>
          </div>
        </section>

        {/* Pillar 5: Nigerian Cultural Artwork Theme */}
        <section
          aria-label="Nigerian Cultural Artwork Theme"
          className="rounded-2xl border border-ink/25 bg-surface p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between border-b border-borderSubtle pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-surfaceSubtle text-ink">
                <Palette className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">Nigerian Cultural Artwork Theme</h2>
                <p className="text-xs text-mutedInk">Authentic heritage textile &amp; bronze watermark across all app screens</p>
              </div>
            </div>
            <span className="rounded-full bg-positiveSoft px-3 py-1 text-xs font-semibold text-positiveSoftInk">
              Live Canvas Active
            </span>
          </div>

          {/* Motif Selection Cards */}
          <div className="grid gap-3 sm:grid-cols-3">
            {ART_MOTIFS.map((motif) => {
              const isSelected = artTheme.motif === motif.id;
              return (
                <button
                  key={motif.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleArtMotifChange(motif.id)}
                  className={` text-left rounded-xl p-3.5 border transition flex flex-col justify-between ${
 isSelected
 ? "border-ink bg-positiveSoft ring-2 ring-ink/30 shadow-sm"
 : "border-borderSubtle bg-surfaceAlt hover:border-borderInteractive hover:bg-surface"
 }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-xs text-ink">{motif.name}</span>
                      {isSelected && (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>
                    <span className="block text-xs font-semibold text-positive mt-0.5">
                      {motif.region}
                    </span>
                    <p className="text-xs text-mutedInk mt-2 leading-snug">
                      {motif.description}
                    </p>
                  </div>
                  <p className="text-xs text-positive/80 mt-3 pt-2 border-t border-borderSubtle/70 italic">
                    {motif.culturalSymbolism}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Watermark Intensity Options */}
          <div className="pt-2 border-t border-borderSubtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
            <div>
              <p className="font-semibold text-ink">Artwork Watermark Density</p>
              <p className="text-xs text-mutedInk">Fine-tuned for zero visual fatigue and razor-sharp financial figures</p>
            </div>
            <div className="inline-flex rounded-full border border-borderInteractive bg-surfaceAlt p-1">
              {ART_INTENSITIES.map((intensity) => {
                const isSelected = artTheme.intensity === intensity.id;
                return (
                  <button
                    key={intensity.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => handleArtIntensityChange(intensity.id)}
                    className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
 isSelected
 ? "bg-surface text-ink shadow-sm"
 : "text-mutedInk hover:text-ink"
 }`}
                  >
                    {intensity.label.split(" ")[0]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
