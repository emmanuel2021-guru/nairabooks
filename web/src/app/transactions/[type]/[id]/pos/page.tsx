import type { Metadata } from "next";
import React from "react";
import { notFound } from "next/navigation";
import { supportsPosReceipt } from "@/components/transactions/print/print-documents";
import { PosReceiptRouteClient } from "@/components/transactions/PosReceiptRouteClient";
import { requireSignIn } from "@/lib/require-sign-in";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "POS receipt | NairaBooks" };

export default async function PosReceiptPage({
  params,
}: {
  params: Promise<{ type: string; id: string }>;
}) {
  await requireSignIn();
  const { type, id } = await params;
  if (!supportsPosReceipt(type)) notFound();
  return (
    <main id="main-content">
      <PosReceiptRouteClient typeId={type} recordId={decodeURIComponent(id)} />
    </main>
  );
}
