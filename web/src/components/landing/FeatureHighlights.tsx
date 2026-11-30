"use client";

import React, { useRef } from "react";
import { motion } from "framer-motion";
import {
  BarChart3,
  BookOpenText,
  FileSpreadsheet,
  Landmark,
  Percent,
  ReceiptText,
  Scale,
  Users,
  type LucideIcon,
} from "lucide-react";
import { riseIn, staggerChildren } from "@/lib/motion";
import { useRevealState } from "@/components/landing/SectionMotion";

interface Feature {
  readonly icon: LucideIcon;
  readonly tone: string;
  readonly title: string;
  readonly body: string;
  readonly chip: string;
}

interface FeatureBlock {
  readonly id: string;
  readonly kicker: string;
  readonly kickerIcon: LucideIcon;
  readonly kickerTone: string;
  readonly title: string;
  readonly body: string;
  readonly features: readonly [Feature, Feature, Feature];
}

const BLOCKS: readonly FeatureBlock[] = [
  {
    id: "bookkeeping",
    kicker: "Bookkeeping",
    kickerIcon: BookOpenText,
    kickerTone: "text-accentRed",
    title: "Every naira lands in the right place",
    body: "Pick what happened (a sale, a bill, a salary) and NairaBooks writes the balanced double entry against your own chart of accounts. Edit or delete safely; nothing is ever counted twice.",
    features: [
      {
        icon: ReceiptText,
        tone: "text-accentGreen",
        title: "Sales & invoices",
        body: "Invoice customers and receive payments. 7.5% VAT is added and set aside for you.",
        chip: "VAT 7.5%",
      },
      {
        icon: Percent,
        tone: "text-accentBlue",
        title: "Bills & withholding tax",
        body: "Record supplier bills and payments. WHT is held back and tracked until you remit it.",
        chip: "WHT 5% / 10%",
      },
      {
        icon: Users,
        tone: "text-accentRed",
        title: "Payroll in one step",
        body: "Each payslip posts gross pay, PAYE, PenCom 8% + 10% and NHF, and pays the net.",
        chip: "PAYE · PenCom · NHF",
      },
    ],
  },
  {
    id: "reports-preview",
    kicker: "Reports",
    kickerIcon: BarChart3,
    kickerTone: "text-accentGreen",
    title: "Reports your accountant will trust",
    body: "Trial balance, profit and loss, balance sheet and FRCN statements update the moment you save. Export to Excel or PDF whenever you need them.",
    features: [
      {
        icon: Scale,
        tone: "text-accentBlue",
        title: "Books that always balance",
        body: "Debits equal credits on every voucher, checked before anything is saved.",
        chip: "Trial balance",
      },
      {
        icon: Landmark,
        tone: "text-accentYellow",
        title: "Who owes you, who you owe",
        body: "Aged receivables and payables settle the oldest invoice first, just like your bank does.",
        chip: "Aging 30 · 60 · 90",
      },
      {
        icon: FileSpreadsheet,
        tone: "text-accentRed",
        title: "Statements for the FRCN",
        body: "Statement of value added and five-year summary, ready for your annual filing.",
        chip: "IFRS · CAMA 2020",
      },
    ],
  },
];

function Block({ block }: { readonly block: FeatureBlock }) {
  const ref = useRef<HTMLElement | null>(null);
  const state = useRevealState(ref);
  const Kicker = block.kickerIcon;
  return (
    <motion.section
      ref={ref}
      id={block.id}
      aria-labelledby={`${block.id}-title`}
      initial={false}
      animate={state}
      variants={staggerChildren(0.08)}
      className="mx-auto max-w-7xl scroll-mt-20 px-4 pt-20 sm:px-6 md:pt-[140px]"
    >
      <motion.div variants={riseIn} className="max-w-2xl">
        <p className="flex items-center gap-2 text-[17px] font-semibold text-ink">
          <Kicker aria-hidden="true" className={`h-5 w-5 ${block.kickerTone}`} strokeWidth={2.4} />
          {block.kicker}
        </p>
        <h2
          id={`${block.id}-title`}
          className="mt-4 text-[32px] font-semibold leading-[1.15] text-ink sm:text-[40px] sm:leading-[48px]"
        >
          {block.title}
        </h2>
        <p className="mt-4 text-base font-medium leading-6 text-inkBody">{block.body}</p>
      </motion.div>

      <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
        {block.features.map((feature) => {
          const Icon = feature.icon;
          return (
            <motion.article
              key={feature.title}
              variants={riseIn}
              className="flex flex-col justify-between gap-10 rounded-2xl bg-surfaceAlt p-6 md:p-8"
            >
              <div className="flex items-center justify-between">
                <span
                  className={`inline-flex h-12 w-12 items-center justify-center rounded-full border-2 border-current ${feature.tone}`}
                  aria-hidden="true"
                >
                  <Icon className="h-5 w-5" strokeWidth={2.4} />
                </span>
                <span className="rounded-full bg-surfaceSubtle px-2.5 py-1 text-xs font-medium text-mutedInk">
                  {feature.chip}
                </span>
              </div>
              <div>
                <h3 className="text-[17px] font-semibold text-ink">{feature.title}</h3>
                <p className="mt-1.5 text-base font-medium leading-6 text-inkBody">{feature.body}</p>
              </div>
            </motion.article>
          );
        })}
      </div>
    </motion.section>
  );
}

export function FeatureHighlights() {
  return (
    <>
      {BLOCKS.map((block) => (
        <Block key={block.id} block={block} />
      ))}
    </>
  );
}
