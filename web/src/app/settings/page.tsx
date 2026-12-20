import React from "react";
import { TopNavCapsule } from "@/components/TopNavCapsule";
import { SettingsWorkspace } from "@/components/settings/SettingsWorkspace";
import { requireSignIn } from "@/lib/require-sign-in";

export const metadata = {
  title: "Settings — NairaBooks",
  description: "Company profile, statutory standards, file operations, and workspace preferences.",
};

export default async function SettingsPage() {
  await requireSignIn();
  return (
    <div className="min-h-screen bg-canvas">
      <TopNavCapsule activeTab="settings" />
      <SettingsWorkspace />
    </div>
  );
}
