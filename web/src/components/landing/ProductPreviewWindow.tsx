"use client";

import React, { useEffect, useState } from "react";
import {
  motion,
  useReducedMotion,
} from "framer-motion";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Lock,
  Percent,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";

export type ScenarioId = "shop" | "contractor" | "hotel";

interface LedgerLine {
  readonly id: string;
  readonly plainLabel: string;
  readonly accountCode: string;
  readonly direction: "in" | "out" | "tax";
  readonly side: "DR" | "CR";
  readonly amountNaira: number;
}

interface BusinessScenario {
  readonly id: ScenarioId;
  readonly label: string;
  readonly bankLabel: string;
  readonly summaryText: string;
  readonly grossNaira: number;
  readonly netCashNaira: number;
  readonly taxPotNaira: number;
  readonly feeLabel: string;
  readonly lines: readonly LedgerLine[];
  readonly receiptNumber: string;
  readonly customerName: string;
}

const SCENARIOS: readonly [BusinessScenario, ...BusinessScenario[]] = [
  {
    id: "shop",
    label: "Shop Sale",
    bankLabel: "Moniepoint POS -> Zenith Bank",
    summaryText: "18 walk-in POS & transfer sales closed today in Lagos.",
    grossNaira: 420000,
    netCashNaira: 413700,
    taxPotNaira: 29302.33,
    feeLabel: "POS charges: ₦6,300",
    receiptNumber: "NB-INV-4092",
    customerName: "Walk-in Shop Customers (POS Batch)",
    lines: [
      {
        id: "shop-bank",
        plainLabel: "Money landing in Zenith Bank",
        accountCode: "1120 Zenith Clearing",
        direction: "in",
        side: "DR",
        amountNaira: 413700,
      },
      {
        id: "shop-fee",
        plainLabel: "POS fee taken by Moniepoint",
        accountCode: "6210 Payment Fees",
        direction: "out",
        side: "DR",
        amountNaira: 6300,
      },
      {
        id: "shop-rev",
        plainLabel: "Your real shop earnings",
        accountCode: "4100 Retail Sales",
        direction: "in",
        side: "CR",
        amountNaira: 390697.67,
      },
      {
        id: "shop-vat",
        plainLabel: "7.5% VAT set aside safely",
        accountCode: "2130 VAT Payable",
        direction: "tax",
        side: "CR",
        amountNaira: 29302.33,
      },
    ],
  },
  {
    id: "contractor",
    label: "Abuja Invoice",
    bankLabel: "Corporate Transfer -> GTBank",
    summaryText: "Client paid milestone invoice after holding back 2% tax.",
    grossNaira: 2500000,
    netCashNaira: 2637500,
    taxPotNaira: 187500,
    feeLabel: "WHT tax credit saved: ₦50,000",
    receiptNumber: "NB-BILL-8814",
    customerName: "Federal Logistics & Works Abuja",
    lines: [
      {
        id: "con-bank",
        plainLabel: "Cash paid into GTBank",
        accountCode: "1120 GTBank Operating",
        direction: "in",
        side: "DR",
        amountNaira: 2637500,
      },
      {
        id: "con-wht",
        plainLabel: "Tax held back by client (WHT)",
        accountCode: "1125 WHT Tax Credit",
        direction: "tax",
        side: "DR",
        amountNaira: 50000,
      },
      {
        id: "con-rev",
        plainLabel: "Contract work earned",
        accountCode: "4100 Project Income",
        direction: "in",
        side: "CR",
        amountNaira: 2500000,
      },
      {
        id: "con-vat",
        plainLabel: "7.5% VAT included on invoice",
        accountCode: "2130 VAT Payable",
        direction: "tax",
        side: "CR",
        amountNaira: 187500,
      },
    ],
  },
  {
    id: "hotel",
    label: "Hotel & Diner",
    bankLabel: "Paystack + Room Bookings -> Access Bank",
    summaryText: "Room stays and restaurant meals recorded under one roof.",
    grossNaira: 1150000,
    netCashNaira: 1132750,
    taxPotNaira: 80232.56,
    feeLabel: "Rooms + Kitchen tracked together",
    receiptNumber: "NB-STAY-2219",
    customerName: "Weekend Room Stays & Kitchen Bills",
    lines: [
      {
        id: "htl-bank",
        plainLabel: "Cash cleared into Access Bank",
        accountCode: "1120 Access Bank Main",
        direction: "in",
        side: "DR",
        amountNaira: 1132750,
      },
      {
        id: "htl-fee",
        plainLabel: "Card & Paystack processing",
        accountCode: "6210 Gateway Charges",
        direction: "out",
        side: "DR",
        amountNaira: 17250,
      },
      {
        id: "htl-rooms",
        plainLabel: "Room stays & diner food earned",
        accountCode: "4200 Rooms & Kitchen",
        direction: "in",
        side: "CR",
        amountNaira: 1069767.44,
      },
      {
        id: "htl-vat",
        plainLabel: "7.5% VAT set aside",
        accountCode: "2130 VAT Payable",
        direction: "tax",
        side: "CR",
        amountNaira: 80232.56,
      },
    ],
  },
];

function formatNaira(amount: number): string {
  return `₦${amount.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function AnimatedNairaNumber({ value }: { readonly value: number }) {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (prefersReduced) {
      setDisplay(value);
      return;
    }

    const startValue = display;
    const diff = value - startValue;
    if (Math.abs(diff) < 1) {
      setDisplay(value);
      return;
    }

    let frame = 0;
    const totalFrames = 22;
    let rafId = 0;

    const step = () => {
      frame += 1;
      const progress = 1 - Math.pow(1 - frame / totalFrames, 3);
      setDisplay(startValue + diff * progress);
      if (frame < totalFrames) {
        rafId = window.requestAnimationFrame(step);
      } else {
        setDisplay(value);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, prefersReduced]);

  return <span>{formatNaira(display)}</span>;
}

export function ProductPreviewWindow() {
  const prefersReduced = useReducedMotion();
  const [scenarioId, setScenarioId] = useState<ScenarioId>("shop");
  const [accountantMode, setAccountantMode] = useState(false);

  const activeScenario =
    SCENARIOS.find((item) => item.id === scenarioId) ?? SCENARIOS[0];

  return (
    <div className="relative">
      <motion.div>
        <Card
          data-testid="product-preview-window"
          className="relative overflow-hidden rounded-xl border-ink/10 bg-surface shadow-window"
        >
          {/* Apple iPadOS / macOS Toolbar Header */}
          <CardHeader className="space-y-4 border-b border-borderSubtle bg-surfaceAlt p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl bg-night text-white shadow-sm">
                  <Wallet className="h-5 w-5" strokeWidth={2.1} aria-hidden="true" />
                  <motion.span
                    aria-hidden="true"
                    animate={
                      prefersReduced
                        ? undefined
                        : { scale: [1, 1.8, 1], opacity: [0.9, 0, 0.9] }
                    }
                    transition={{ duration: 2.4, repeat: Infinity, ease: "easeOut" }}
                    className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-[#34D399]"
                  />
                  <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[#10B981]" />
                </div>
                <div>
                  <CardTitle className="text-[15px] font-semibold tracking-[-0.02em] text-ink">
                    Live Books · Ikeja &amp; Wuse
                  </CardTitle>
                  <CardDescription className="text-xs text-mutedInk">
                    Switch businesses, or view the accounting lines
                  </CardDescription>
                </div>
              </div>

              {/* Apple UISegmentedControl Switcher */}
              <div
                className="inline-flex items-center rounded-xl bg-surfaceSubtle/90 p-1"
                role="group"
                aria-label="Preview view style"
              >
                <button
                  type="button"
                  onClick={() => setAccountantMode(false)}
                  aria-pressed={!accountantMode}
                  className={`relative min-h-[36px] rounded-[9px] px-3 text-xs font-semibold transition-colors ${
                    !accountantMode
                      ? "text-ink"
                      : "text-mutedInk hover:text-ink"
                  }`}
                >
                  {!accountantMode && (
                    <motion.span
                      layoutId="preview-mode-pill"
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                      className="absolute inset-0 rounded-[9px] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.12)]"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    <Eye className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    Plain English
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAccountantMode(true)}
                  aria-pressed={accountantMode}
                  className={`relative min-h-[36px] rounded-[9px] px-3 text-xs font-semibold transition-colors ${
                    accountantMode
                      ? "text-ink"
                      : "text-mutedInk hover:text-ink"
                  }`}
                >
                  {accountantMode && (
                    <motion.span
                      layoutId="preview-mode-pill"
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                      className="absolute inset-0 rounded-[9px] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.12)]"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    Accountant View
                  </span>
                </button>
              </div>
            </div>

            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Try a Nigerian business example"
            >
              {SCENARIOS.map((item) => {
                const isActive = item.id === activeScenario.id;
                return (
                  <motion.button
                    key={item.id}
                    type="button"
                    whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                    onClick={() => setScenarioId(item.id)}
                    aria-pressed={isActive}
                    className={`relative min-h-[38px] rounded-full px-4 text-xs font-semibold transition-colors ${
                      isActive
                        ? "text-white"
                        : "border border-borderInteractive bg-white text-mutedInk hover:text-ink"
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="scenario-pill"
                        transition={{ type: "spring", stiffness: 380, damping: 30 }}
                        className="absolute inset-0 rounded-full bg-night"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </motion.button>
                );
              })}
            </div>
          </CardHeader>

          <CardContent className="space-y-4 p-5">
            {/* iOS Wallet Summary Tile */}
            <div className="rounded-2xl border border-borderSubtle bg-surfaceAlt/75 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-mutedInk">
                    {activeScenario.bankLabel}
                  </p>
                  <p className="mt-1 nb-money-cell text-left text-2xl font-semibold tracking-normal text-ink sm:text-3xl">
                    <AnimatedNairaNumber value={activeScenario.netCashNaira} />
                  </p>
                </div>
                <Badge variant="emerald">
                  <CheckCircle2 className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                  Balanced
                </Badge>
              </div>
              <p className="mt-2 text-xs text-mutedInk">
                {activeScenario.summaryText} ·{" "}
                <span className="font-semibold text-ink">
                  {activeScenario.feeLabel}
                </span>
              </p>
            </div>

            {/* iOS InsetGrouped Transaction List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1 text-xs font-semibold text-mutedInk">
                <span>
                  {accountantMode ? "Journal Lines" : "Where the money went"}
                </span>
                <span className="tabular-nums">Amount (₦)</span>
              </div>

              <ul className="divide-y divide-borderSubtle overflow-hidden rounded-2xl border border-borderSubtle bg-white">
                {activeScenario.lines.map((line, index) => (
                  <motion.li
                    key={`${activeScenario.id}-${accountantMode ? "acc" : "plain"}-${line.id}`}
                    initial={prefersReduced ? false : { x: -10, scale: 0.98 }}
                    animate={{ x: 0, scale: 1 }}
                    transition={{
                      type: "spring",
                      stiffness: 360,
                      damping: 26,
                      delay: prefersReduced ? 0 : index * 0.05,
                    }}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] ${
                          line.direction === "in"
                            ? "bg-positiveSoft text-positive"
                            : line.direction === "tax"
                              ? "bg-warningSoft text-warningSoftInk"
                              : "bg-surfaceSubtle text-ink"
                        }`}
                      >
                        {accountantMode ? (
                          <span className="tabular-nums text-[11px] font-bold">
                            {line.side}
                          </span>
                        ) : line.direction === "in" ? (
                          <ArrowDownLeft className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                        ) : line.direction === "tax" ? (
                          <Percent className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <Building2 className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">
                          {accountantMode
                            ? `${line.side} ${line.accountCode}`
                            : line.plainLabel}
                        </p>
                        {accountantMode && (
                          <p className="truncate text-xs text-mutedInk">
                            {line.plainLabel}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="nb-money-cell shrink-0 whitespace-nowrap text-sm font-semibold text-ink">
                      {formatNaira(line.amountNaira)}
                    </span>
                  </motion.li>
                ))}
              </ul>
            </div>
          </CardContent>

          <Separator className="bg-surfaceSubtle" />

          <CardFooter className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="flex items-center gap-2 text-xs text-mutedInk">
              <Building2 className="h-3.5 w-3.5 text-positive" strokeWidth={2.2} aria-hidden="true" />
              <span>Nigeria Tax Act 2025 ready</span>
            </div>

            <Dialog>
              <DialogTrigger asChild>
                <Button type="button" variant="outline" size="sm">
                  <ReceiptText className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                  See Sample Receipt
                </Button>
              </DialogTrigger>
              <DialogContent className="rounded-2xl sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-ink">
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-positiveSoft text-positive">
                      <Lock className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                    </span>
                    Saved Receipt Record
                  </DialogTitle>
                  <DialogDescription className="text-mutedInk">
                    Every entry keeps a clear record showing who entered it, the
                    date, and the tax set aside.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-3 rounded-2xl border border-borderSubtle bg-surfaceAlt/75 p-4 text-sm">
                  <div className="flex items-center justify-between border-b border-borderSubtle pb-2">
                    <span className="text-mutedInk">Receipt Number</span>
                    <span className="tabular-nums font-semibold text-ink">
                      {activeScenario.receiptNumber}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-borderSubtle pb-2">
                    <span className="text-mutedInk">Customer / Batch</span>
                    <span className="font-semibold text-ink">
                      {activeScenario.customerName}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-borderSubtle pb-2">
                    <span className="text-mutedInk">Total Received</span>
                    <span className="nb-money-cell font-semibold text-ink">
                      {formatNaira(activeScenario.netCashNaira)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-mutedInk">7.5% VAT Pot</span>
                    <span className="nb-money-cell font-semibold text-positive">
                      {formatNaira(activeScenario.taxPotNaira)}
                    </span>
                  </div>
                </div>

                <DialogFooter className="gap-2">
                  <DialogClose asChild>
                    <Button type="button" variant="outline">
                      Close
                    </Button>
                  </DialogClose>
                  <Button type="button" variant="emerald" asChild>
                    <a href="/books/journal">
                      Open Full Journal
                      <ArrowUpRight className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                    </a>
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </CardFooter>
        </Card>
      </motion.div>
    </div>
  );
}
