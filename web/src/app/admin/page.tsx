import type { Metadata } from "next";
import React from "react";
import { cookies } from "next/headers";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import { AdminMaintainWorkspace } from "@/components/AdminMaintainWorkspace";
import {
  getOptionalSessionFromToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth-bff";

import {
  ADMIN_MODULES,
  type AdminModuleId,
} from "@/components/admin/admin-maintain-data";
import { companyDefaultsFromSignup } from "@/lib/company-profile";
import { resolveEmailConfig } from "@/lib/email";
import { requireSignIn } from "@/lib/require-sign-in";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Maintain & Admin Studio | NairaBooks",
  description:
    "Manage customers, vendors, employees, Chart of Accounts, budgets, stock items, job costs, fixed assets, company defaults, taxes, and team roles.",
};

export default async function AdminMaintainPage({
  searchParams,
}: {
  searchParams?: Promise<{ module?: string }>;
}) {
  await requireSignIn();
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const activeSession = getOptionalSessionFromToken(token);

  const resolvedParams = searchParams ? await searchParams : undefined;
  const requestedModule = resolvedParams?.module;
  const initialModule: AdminModuleId | undefined = ADMIN_MODULES.some(
    (m) => m.id === requestedModule,
  )
    ? (requestedModule as AdminModuleId)
    : undefined;

  const workspaceName =
    activeSession?.workspace?.legalName ?? "Lagos Trading & Hospitality Ltd";
  const workspaceRc = activeSession?.workspace?.rcNumber ?? "RC 1482910";
  // Company Information starts from what was typed at sign-up, not made-up values.
  const signup = activeSession?.workspace?.id
    ? companyDefaultsFromSignup(activeSession.workspace.id)
    : undefined;
  const companyDefaults = signup
    ? {
        tinNumber: signup.tinNumber,
        address: signup.address,
        replyToEmail: signup.replyToEmail,
        signatories: signup.signatories,
      }
    : undefined;

  return (
    <>
      <TopNavCapsule activeTab="admin" />
      <AdminMaintainWorkspace
        workspaceId={activeSession?.workspace?.id}
        workspaceName={workspaceName}
        workspaceRc={workspaceRc}
        businessType={activeSession?.workspace?.businessType}
        initialModule={initialModule}
        companyDefaults={companyDefaults}
        emailProvider={resolveEmailConfig().provider}
      />
    </>
  );
}
