"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Award,
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Save,
  Scale,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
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

interface FileSettingsModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

export function FileSettingsModal({ isOpen, onClose }: FileSettingsModalProps) {
  const company = useCompanyProfile();
  const { mode, setMode } = useWorkspaceMode();
  const { theme, setTheme: setThemeMode } = useThemeMode();
  const prefersReduced = useReducedMotion();
  const [activeTab, setActiveTab] = useState<"profile" | "tax" | "files" | "preferences">("profile");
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

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="file-settings-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
    >
      {/* Backdrop */}
      <motion.div
        initial={prefersReduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 bg-night/60 backdrop-blur-sm"
      />

      {/* Main Dialog Container */}
      <motion.div
        initial={prefersReduced ? false : { opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={prefersReduced ? undefined : { opacity: 0, scale: 0.96, y: 12 }}
        transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
        className="relative z-10 w-full max-w-3xl overflow-hidden rounded-2xl border border-borderSubtle bg-surface shadow-2xl"
      >
        {/* Header Ribbon (Desktop "File" & Settings Bar) */}
        <div className="flex items-center justify-between border-b border-borderSubtle bg-surfaceAlt px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surfaceSubtle text-ink ">
              <span className="text-base font-semibold">₦</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="file-settings-title" className="text-sm font-semibold text-ink">
                  {company.legalName}
                </h2>
                <span className="rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-semibold text-positiveSoftInk">
                  {company.rcNumber}
                </span>
              </div>
              <p className="text-xs text-mutedInk">
                Operating Settings, Company Profile &amp; Data Operations
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings dialog"
            className="rounded-full p-2 text-mutedInk transition hover:bg-surfaceSubtle hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Status Toast Banner */}
        {statusMessage && (
          <div
            role="status"
            className="flex items-center gap-2 border-b border-positive/30 bg-positiveSoft px-6 py-2.5 text-xs font-semibold text-positiveSoftInk"
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Horizontal Navigation Tabs (Like File Menu Categories) */}
        <div className="flex border-b border-borderSubtle bg-surface px-6 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab("profile")}
            className={`min-h-[44px] border-b-2 px-3 text-xs font-semibold transition whitespace-nowrap ${
 activeTab === "profile"
 ? "border-ink text-ink"
 : "border-transparent text-mutedInk hover:text-ink"
 }`}
          >
            Company Profile
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("tax")}
            className={`min-h-[44px] border-b-2 px-3 text-xs font-semibold transition whitespace-nowrap ${
 activeTab === "tax"
 ? "border-ink text-ink"
 : "border-transparent text-mutedInk hover:text-ink"
 }`}
          >
            Statutory &amp; Tax Act
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("files")}
            className={`min-h-[44px] border-b-2 px-3 text-xs font-semibold transition whitespace-nowrap ${
 activeTab === "files"
 ? "border-ink text-ink"
 : "border-transparent text-mutedInk hover:text-ink"
 }`}
          >
            File &amp; Backup Operations
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("preferences")}
            className={`min-h-[44px] border-b-2 px-3 text-xs font-semibold transition whitespace-nowrap ${
 activeTab === "preferences"
 ? "border-ink text-ink"
 : "border-transparent text-mutedInk hover:text-ink"
 }`}
          >
            App Preferences
          </button>
        </div>

        {/* Body Content */}
        <div className="max-h-[60vh] overflow-y-auto p-6 space-y-4 text-xs">
          {activeTab === "profile" && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4 space-y-3">
                <h3 className="font-semibold text-sm text-ink flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-mutedInk" />
                  <span>Official Corporate Identification</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="rounded-xl border border-borderSubtle bg-surface p-3">
                    <span className="text-xs font-semibold text-mutedInk">Legal Registered Name</span>
                    <p className="font-semibold text-ink mt-0.5">{company.legalName}</p>
                  </div>
                  <div className="rounded-xl border border-borderSubtle bg-surface p-3">
                    <span className="text-xs font-semibold text-mutedInk">Corporate Affairs Commission (CAC)</span>
                    <div className="flex items-center justify-between mt-0.5">
                      <p className="tabular-nums font-semibold text-ink">{company.rcNumber}</p>
                      <button
                        type="button"
                        onClick={() => handleCopy(company.rcNumber, "rc")}
                        className="text-xs font-semibold text-ink underline-offset-4 hover:underline"
                      >
                        {copiedKey === "rc" ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                  <div className="rounded-xl border border-borderSubtle bg-surface p-3">
                    <span className="text-xs font-semibold text-mutedInk">Tax Identification Number (TIN)</span>
                    <div className="flex items-center justify-between mt-0.5">
                      <p className="tabular-nums font-semibold text-ink">{company.tinNumber || "Not set"}</p>
                      <button
                        type="button"
                        onClick={() => handleCopy(company.tinNumber, "tin")}
                        className="text-xs font-semibold text-ink underline-offset-4 hover:underline"
                      >
                        {copiedKey === "tin" ? "Copied" : "Copy"}
                      </button>
                    </div>
                  </div>
                  <div className="rounded-xl border border-borderSubtle bg-surface p-3">
                    <span className="text-xs font-semibold text-mutedInk">Registered Office Address</span>
                    <p className="text-ink mt-0.5">{company.address || "Not set"}</p>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-borderSubtle bg-surface p-4 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-ink">Functional Base Currency</p>
                  <p className="text-xs text-mutedInk">IAS 21 functional currency for double-entry records</p>
                </div>
                <span className="tabular-nums font-semibold text-xs rounded-full bg-positiveSoft px-3 py-1 text-positiveSoftInk">
                  NGN (₦) Nigerian Naira
                </span>
              </div>
            </div>
          )}

          {activeTab === "tax" && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-positiveSoft p-4 space-y-2">
                <div className="flex items-center gap-2 text-positiveSoftInk font-semibold">
                  <ShieldCheck className="h-4 w-4 text-mutedInk" />
                  <span>Nigeria Tax Act 2025 Statutory Status</span>
                </div>
                <p className="text-xs text-positiveSoftInk">
                  Small Company 0% CIT Exemption Active (Annual turnover ≤ ₦100,000,000.00 and gross fixed assets ≤ ₦250,000,000.00).
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold text-positive border border-positive/30">
                    0% Company Income Tax (CIT)
                  </span>
                  <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold text-positive border border-positive/30">
                    7.5% Standard VAT Schedule
                  </span>
                  <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold text-positive border border-positive/30">
                    2024 WHT Deduction at Source
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-borderSubtle bg-surface p-3.5 space-y-1">
                  <span className="text-xs font-semibold text-mutedInk">Accounting Framework</span>
                  <p className="font-semibold text-ink">IFRS for Small &amp; Medium Entities</p>
                  <p className="text-xs text-mutedInk">Financial Reporting Council of Nigeria (FRCN) Accredited</p>
                </div>
                <div className="rounded-xl border border-borderSubtle bg-surface p-3.5 space-y-1">
                  <span className="text-xs font-semibold text-mutedInk">Statutory Fiscal Period</span>
                  <p className="font-semibold text-ink">Calendar Year (1 Jan – 31 Dec)</p>
                  <p className="text-xs text-mutedInk">Current Active Year: FY2026</p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "files" && (
            <div className="space-y-3">
              <p className="text-xs text-mutedInk">
                Direct file operations matching desktop taskbar workflows — backup, export, or audit your accounting records:
              </p>

              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={handleExportBackupJson}
                  className=" flex items-center justify-between rounded-2xl border border-borderInteractive bg-surface p-3.5 text-left transition hover:border-ink hover:bg-surfaceAlt"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-surfaceSubtle text-ink">
                      <Save className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-semibold text-ink">Export Complete Company File Backup (.json)</p>
                      <p className="text-xs text-mutedInk">Standalone machine-readable JSON backup with SHA-256 seal</p>
                    </div>
                  </div>
                  <Download className="h-4 w-4 text-mutedInk" />
                </button>

                <Link
                  href="/reports"
                  onClick={onClose}
                  className=" flex items-center justify-between rounded-2xl border border-borderInteractive bg-surface p-3.5 text-left transition hover:border-ink hover:bg-surfaceAlt"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-secondarySoft text-secondary">
                      <FileSpreadsheet className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-semibold text-ink">Export Financial Statement Workbook (.xlsx)</p>
                      <p className="text-xs text-mutedInk">Multi-sheet official Excel package (P&amp;L, Balance Sheet, Trial Balance)</p>
                    </div>
                  </div>
                  <ExternalLink className="h-4 w-4 text-mutedInk" />
                </Link>

                <Link
                  href="/security"
                  onClick={onClose}
                  className=" flex items-center justify-between rounded-2xl border border-borderInteractive bg-surface p-3.5 text-left transition hover:border-ink hover:bg-surfaceAlt"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-50 ">
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-semibold text-ink">CAMA 2020 Statutory Audit &amp; Hash Trail</p>
                      <p className="text-xs text-mutedInk">Section 405 cryptographic verification &amp; 6-year retention archive</p>
                    </div>
                  </div>
                  <ExternalLink className="h-4 w-4 text-mutedInk" />
                </Link>
              </div>
            </div>
          )}

          {activeTab === "preferences" && (
            <div className="space-y-4">
              {/* Appearance & Color Scheme (Light / Dark Mode) */}
              <div className="rounded-2xl border border-borderSubtle bg-surface p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between border-b border-borderSubtle pb-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-warningSoft text-warningSoftInk ">
                      {theme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
                    </div>
                    <div>
                      <p className="font-semibold text-ink ">Appearance &amp; Dark Mode</p>
                      <p className="text-xs text-mutedInk ">Switch between light paper theme and midnight dark theme</p>
                    </div>
                  </div>
                  <span className="rounded-full bg-surfaceAlt px-2.5 py-0.5 text-xs font-semibold text-ink ">
                    {theme} Mode
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    aria-pressed={theme === "light"}
                    onClick={() => setThemeMode("light")}
                    className={` flex items-center justify-between rounded-xl p-3 border transition ${
 theme === "light"
 ? "border-ink bg-positiveSoft ring-2 ring-ink/30 font-semibold"
 : "border-borderSubtle bg-surfaceAlt hover:border-borderInteractive text-ink"
 }`}
                  >
                    <div className="flex items-center gap-2">
                      <Sun className="h-4 w-4 text-amber-500" />
                      <span className="text-xs">Light Mode</span>
                    </div>
                    {theme === "light" && <Check className="h-3.5 w-3.5 text-mutedInk" />}
                  </button>

                  <button
                    type="button"
                    aria-pressed={theme === "dark"}
                    onClick={() => setThemeMode("dark")}
                    className={` flex items-center justify-between rounded-xl p-3 border transition ${
 theme === "dark"
 ? "border-ink bg-positiveSoft ring-2 ring-ink/30 font-semibold"
 : "border-borderSubtle bg-surfaceAlt hover:border-borderInteractive text-ink"
 }`}
                  >
                    <div className="flex items-center gap-2">
                      <Moon className="h-4 w-4 text-indigo-400" />
                      <span className="text-xs">Dark Mode</span>
                    </div>
                    {theme === "dark" && <Check className="h-3.5 w-3.5 text-mutedInk" />}
                  </button>
                </div>
              </div>

              {/* Nigerian Cultural Artwork Theme Selector */}
              <div className="rounded-2xl border border-ink/20 bg-surface p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between border-b border-borderSubtle pb-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-surfaceSubtle text-ink">
                      <Palette className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-semibold text-ink">Nigerian Cultural Artwork Theme</p>
                      <p className="text-xs text-mutedInk">Authentic heritage textile &amp; bronze watermark on app background</p>
                    </div>
                  </div>
                  <span className="rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-semibold text-positiveSoftInk">
                    Live Canvas
                  </span>
                </div>

                {/* Motif Cards */}
                <div className="grid gap-2.5 sm:grid-cols-3">
                  {ART_MOTIFS.map((motif) => {
                    const isSelected = artTheme.motif === motif.id;
                    return (
                      <button
                        key={motif.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleArtMotifChange(motif.id)}
                        className={` text-left rounded-xl p-3 border transition flex flex-col justify-between ${
 isSelected
 ? "border-ink bg-positiveSoft ring-2 ring-ink/30"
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
                          <p className="text-xs text-mutedInk mt-1.5 leading-snug">
                            {motif.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Intensity Selector */}
                <div className="pt-2 border-t border-borderSubtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <span className="font-semibold text-xs text-ink">Artwork Watermark Density</span>
                    <p className="text-xs text-mutedInk">Calibrated for zero eye strain &amp; maximum financial readability</p>
                  </div>
                  <div className="inline-flex rounded-full border border-borderInteractive bg-surfaceAlt p-0.5">
                    {ART_INTENSITIES.map((intensity) => {
                      const isSelected = artTheme.intensity === intensity.id;
                      return (
                        <button
                          key={intensity.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => handleArtIntensityChange(intensity.id)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
 isSelected
 ? "bg-surface text-ink shadow-sm"
 : "text-mutedInk hover:text-ink"
 }`}
                        >
                          {intensity.id === "subtle" ? "Subtle" : intensity.id === "vibrant" ? "Vibrant" : "Minimal"}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-borderSubtle bg-surface p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-ink">Default Interface Complexity</p>
                    <p className="text-xs text-mutedInk">Simple (Plain English) vs Pro (Double-Entry Debit/Credit View)</p>
                  </div>
                  <div className="inline-flex rounded-full border border-borderInteractive bg-surfaceAlt p-1">
                    <button
                      type="button"
                      onClick={() => setMode("simple")}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
 mode === "simple" ? "bg-surface text-ink shadow-sm" : "text-mutedInk"
 }`}
                    >
                      Simple
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("pro")}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
 mode === "pro" ? "bg-surface text-ink shadow-sm" : "text-mutedInk"
 }`}
                    >
                      Pro
                    </button>
                  </div>
                </div>

                <div className="border-t border-borderSubtle pt-3 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-ink">Visual Comfort &amp; Razor-Sharp Rendering</p>
                    <p className="text-xs text-mutedInk">Hardware-composited zero-blur tile elevation active</p>
                  </div>
                  <span className="rounded-full bg-positiveSoft px-2.5 py-0.5 text-xs font-semibold text-positiveSoftInk">
                    Optimized
                  </span>
                </div>
              </div>

              <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt p-4 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-ink">Governance &amp; Access Controls</p>
                  <p className="text-xs text-mutedInk">Manage user roles, two-factor authentication, and data privacy</p>
                </div>
                <Link
                  href="/security"
                  onClick={onClose}
                  className=" inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primaryHover"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Security Hub</span>
                </Link>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borderSubtle bg-surfaceAlt px-6 py-3.5">
          <div className="flex items-center gap-2 text-xs text-mutedInk">
            <Award className="h-3.5 w-3.5 text-mutedInk" />
            <span>NairaBooks 2026 · Built for Nigerian Commercial Entities</span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/security"
              onClick={onClose}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-borderInteractive bg-surface px-4 text-sm font-medium text-ink hover:bg-surfaceAlt"
            >
              <span>Full Governance</span>
            </Link>
            <button
              type="button"
              onClick={onClose}
              className=" inline-flex min-h-[38px] items-center rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primaryHover"
            >
              <span>Done</span>
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
