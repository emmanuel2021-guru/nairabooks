"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { NairaBooksLoader } from "@/components/NairaBooksLoader";
import { Button } from "@/components/ui/button";
import {
  AuthSplitCard,
  onboardItem,
  type PanelTone,
  PreviewWindow,
  StepCounter,
} from "@/components/onboarding/AuthSplitCard";
import {
  CompanyWizardStepOne,
  CompanyWizardStepOnePreview,
} from "@/components/onboarding/CompanyWizardStepOne";
import {
  CompanyWizardStepFour,
  CompanyWizardStepFourPreview,
  CompanyWizardStepThree,
  CompanyWizardStepThreePreview,
  CompanyWizardStepTwo,
  CompanyWizardStepTwoPreview,
  type WizardFormState,
} from "@/components/onboarding/CompanyWizardStepsTwoThreeFour";

const STEP_COUNT = 4;

/** Per-step copy, preview tint and preview window title (tints follow the reference: blue, violet, peach). */
const STEP_META: Record<1 | 2 | 3 | 4, { tone: PanelTone; window: string; description: string }> = {
  1: {
    tone: "blue",
    window: "Chart of Accounts",
    description: "Pick a setup and watch your Nigerian IFRS Chart of Accounts build itself on the right.",
  },
  2: {
    tone: "violet",
    window: "Company profile",
    description: "Built around Nigerian business records. You can update addresses or RC/TIN details anytime later.",
  },
  3: {
    tone: "peach",
    window: "Books & tax",
    description: "Four core accounting rules in one place, with your Nigeria Tax Act 2025 tier worked out live.",
  },
  4: {
    tone: "green",
    window: "Overview",
    description: "Review your setup or edit any part. Launching creates your ledger and signs you in as Managing Director.",
  },
};

export function SignupWorkspace() {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);

  // Move focus to the new step's heading after a step change (not on first load).
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    headingRef.current?.focus();
  }, [step]);
  const [showGlCodes, setShowGlCodes] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [formState, setFormState] = useState<WizardFormState>({
    setupMethod: "INDUSTRY_TEMPLATE",
    businessType: "CONSTRUCTION_CONTRACTING",
    customModules: ["hotel", "diner"],
    legalStructure: "LIMITED_COMPANY",
    workspaceName: "",
    rcNumber: "",
    tinNumber: "",
    state: "Lagos",
    address: "",
    fullName: "",
    email: "",
    password: "",
    accountingMethod: "ACCRUAL",
    postingMethod: "REAL_TIME",
    periodStructure: "MONTHLY_12",
    fiscalStartMonth: "January",
    fiscalYear: 2026,
    turnoverBand: "BETWEEN_25M_100M",
  });

  function updateField<K extends keyof WizardFormState>(
    field: K,
    value: WizardFormState[K],
  ) {
    setFormState((prev) => ({ ...prev, [field]: value }));
    setErrorMessage(null);
  }

  function handleToggleModule(moduleId: string) {
    setFormState((prev) => {
      const exists = prev.customModules.includes(moduleId);
      const next = exists
        ? prev.customModules.filter((m) => m !== moduleId)
        : [...prev.customModules, moduleId];
      return { ...prev, customModules: next };
    });
  }

  function handleFillDemo() {
    setFormState((prev) => ({
      ...prev,
      workspaceName: "Lekki Palms Construction Ltd",
      rcNumber: "RC 4092817",
      tinNumber: "24108291-0001",
      state: "Lagos",
      address: "14 Admiralty Way, Lekki Phase 1",
      fullName: "Kemi Adeyemi",
      email: "kemi@lekkipalms.ng",
      password: prev.password.length >= 8 ? prev.password : "NairaBooks#2026",
    }));
    setErrorMessage(null);
  }

  function validateStepTwo(): string | null {
    if (formState.workspaceName.trim().length < 2) {
      return "Please enter your company legal name before moving to Step 3.";
    }
    if (formState.fullName.trim().length < 2) {
      return "Please enter the owner or founder full name.";
    }
    if (!formState.email.includes("@")) {
      return "Please enter a valid work email address.";
    }
    if (formState.password.length < 8) {
      return "Password must be at least 8 characters long.";
    }
    return null;
  }

  function goToStep(target: 1 | 2 | 3 | 4) {
    setErrorMessage(null);
    if (target > step && step === 2) {
      const issue = validateStepTwo();
      if (issue) {
        setErrorMessage(issue);
        return;
      }
    }
    if (target === 4 && (formState.workspaceName.trim().length < 2 || formState.password.length < 8)) {
      const issue = validateStepTwo();
      if (issue) {
        setStep(2);
        setErrorMessage(issue);
        return;
      }
    }
    setStep(target);
  }

  function handleNext() {
    if (step === 1) {
      goToStep(2);
    } else if (step === 2) {
      goToStep(3);
    } else if (step === 3) {
      goToStep(4);
    }
  }

  function handleBack() {
    setErrorMessage(null);
    if (step === 4) setStep(3);
    else if (step === 3) setStep(2);
    else if (step === 2) setStep(1);
  }

  async function handleLaunchCompany(e: React.FormEvent) {
    e.preventDefault();
    const stepTwoIssue = validateStepTwo();
    if (stepTwoIssue) {
      setStep(2);
      setErrorMessage(stepTwoIssue);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);

    let redirecting = false;
    try {
      const startedAt = Date.now();
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: formState.fullName,
          email: formState.email,
          password: formState.password,
          workspaceName: formState.workspaceName,
          rcNumber: formState.rcNumber,
          tinNumber: formState.tinNumber,
          legalStructure: formState.legalStructure,
          state: formState.state,
          address: formState.address,
          businessType: formState.businessType,
          setupMethod: formState.setupMethod,
          customModules: formState.customModules,
          accountingMethod: formState.accountingMethod,
          postingMethod: formState.postingMethod,
          periodStructure: formState.periodStructure,
          fiscalStartMonth: formState.fiscalStartMonth,
          fiscalYear: formState.fiscalYear,
          turnoverBand: formState.turnoverBand,
        }),
      });
      const body = (await res.json()) as {
        message?: string;
        field?: string | null;
        workspace?: { id?: string; legalName: string };
      };
      if (!res.ok) {
        setErrorMessage(body.message ?? "Unable to create business account.");
        if (body.field === "email" || body.field === "password" || body.field === "fullName") {
          // Show the owner details step, where the email and password can be fixed.
          setStep(2);
        }
        return;
      }
      redirecting = true;
      if (typeof window !== "undefined") {
        try {
          if (body.workspace?.id) {
            window.localStorage.setItem("nairabooks_active_workspace", body.workspace.id);
            window.localStorage.setItem(`nairabooks_workspace_business_type_${body.workspace.id}`, formState.businessType);
            window.sessionStorage.setItem(`nairabooks_workspace_business_type_${body.workspace.id}`, formState.businessType);
          }
          // Clear legacy un-scoped session storage keys
          window.sessionStorage.removeItem("nairabooks_transactions_v1");
          window.sessionStorage.removeItem("nairabooks_admin_records_v1");
          window.sessionStorage.removeItem("nairabooks_admin_company_v1");
        } catch {
          // Ignore storage restrictions
        }
      }
      setStatusMessage(
        `Created ${body.workspace?.legalName ?? formState.workspaceName} with Nigerian IFRS & Tax Act 2025 defaults.`,
      );
      const remaining = Math.max(0, 1600 - (Date.now() - startedAt));
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining));
      }
      if (formState.businessType === "CUSTOM_COMPOSABLE") {
        window.location.assign("/packs");
      } else {
        window.location.assign("/overview");
      }
    } catch {
      setErrorMessage("Network error while creating workspace.");
    } finally {
      if (!redirecting) {
        setSubmitting(false);
      }
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    if (step < STEP_COUNT) {
      e.preventDefault();
      handleNext();
      return;
    }
    void handleLaunchCompany(e);
  }

  const meta = STEP_META[step];
  const heading =
    step === 1
      ? "What kind of business do you run?"
      : step === 2
        ? "Tell us about your company and owner login."
        : step === 3
          ? "Set how your books record money and year-end dates."
          : `Everything is lined up. Ready to launch ${formState.workspaceName || "your company"}?`;

  const preview =
    step === 1 ? (
      <CompanyWizardStepOnePreview
        setupMethod={formState.setupMethod}
        selectedSector={formState.businessType}
        selectedModules={formState.customModules}
        showGlCodes={showGlCodes}
        onToggleGlCodes={setShowGlCodes}
      />
    ) : step === 2 ? (
      <CompanyWizardStepTwoPreview state={formState} />
    ) : step === 3 ? (
      <CompanyWizardStepThreePreview state={formState} />
    ) : (
      <CompanyWizardStepFourPreview state={formState} />
    );

  const form = (
    <form onSubmit={handleFormSubmit} noValidate className="flex flex-1 flex-col gap-5">
      <div {...onboardItem(0)}>
        <StepCounter step={step} total={STEP_COUNT} />
      </div>

      <div {...onboardItem(1, "space-y-1.5")}>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="font-heading text-2xl font-semibold tracking-tight text-ink focus:outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {heading}
        </h1>
        <p className="text-sm leading-relaxed text-mutedInk">{meta.description}</p>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-xl border border-destructive/35 bg-destructiveSoft px-4 py-3 text-sm font-medium text-destructiveSoftInk"
        >
          {errorMessage}
        </div>
      ) : null}

      {statusMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-ink/25 bg-positiveSoft px-4 py-3 text-sm font-medium text-positiveSoftInk"
        >
          {statusMessage}
        </div>
      ) : null}

      {step === 1 && (
        <div {...onboardItem(2)}>
          <CompanyWizardStepOne
            setupMethod={formState.setupMethod}
            onSetupMethodChange={(m) => updateField("setupMethod", m)}
            selectedSector={formState.businessType}
            onSelectSector={(s) => updateField("businessType", s)}
            selectedModules={formState.customModules}
            onToggleModule={handleToggleModule}
          />
        </div>
      )}
      {step === 2 && <CompanyWizardStepTwo state={formState} onChange={updateField} onFillDemo={handleFillDemo} />}
      {step === 3 && <CompanyWizardStepThree state={formState} onChange={updateField} />}
      {step === 4 && <CompanyWizardStepFour state={formState} onJumpToStep={goToStep} />}

      <div {...onboardItem(6, "mt-auto flex flex-wrap items-center gap-3 pt-2")}>
        {step > 1 ? (
          <Button type="button" variant="outline" onClick={handleBack} disabled={submitting}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Button>
        ) : null}
        <Button type="submit" variant="emerald" className="min-w-[12rem] flex-1" disabled={submitting}>
          <span>
            {step < STEP_COUNT
              ? `Continue to Step ${step + 1}`
              : submitting
                ? "Creating Nigerian Company..."
                : "Create Company & Launch Workspace"}
          </span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {step === 1 ? (
        <p className="text-xs text-mutedInk">
          Already registered?{" "}
          <Link href="/login" className="font-semibold text-ink underline-offset-4 hover:underline">
            Sign in instead
          </Link>
        </p>
      ) : null}
    </form>
  );

  return (
    <div className="min-h-screen bg-surfaceAlt text-ink">
      <header className="nb-ios-glass sticky top-0 z-30 border-b border-borderSubtle">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/" className="inline-flex min-h-[44px] items-center gap-2 text-[15px] font-semibold text-ink">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand text-xs font-semibold text-white">
              ₦
            </span>
            <span>nairabooks</span>
          </Link>
          <Button variant="outline" size="sm" asChild>
            <Link href="/login">Sign In</Link>
          </Button>
        </div>
      </header>

      {submitting ? (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-surfaceAlt">
          <NairaBooksLoader heading={`Launching ${formState.workspaceName || "your Nigerian company"}...`} />
        </div>
      ) : null}

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-8 pb-sticky-clearance sm:px-6 sm:py-12">
        <AuthSplitCard
          stepKey={step}
          tone={meta.tone}
          form={form}
          previewLabel={step === 1 ? "Live chart of accounts preview" : undefined}
          preview={<PreviewWindow title={meta.window}>{preview}</PreviewWindow>}
        />
      </main>
    </div>
  );
}
