import type { Metadata } from "next";
import React from "react";
import { notFound } from "next/navigation";
import {
  isPrintableDocumentType,
  PRINTABLE_DOCUMENT_TITLES,
} from "@/components/transactions/print/print-documents";
import { PrintableInvoiceRouteClient } from "@/components/transactions/PrintableInvoiceRouteClient";
import { requireSignIn } from "@/lib/require-sign-in";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ type: string; id: string }>;
}): Promise<Metadata> {
  const { type } = await params;
  const title = isPrintableDocumentType(type) ? PRINTABLE_DOCUMENT_TITLES[type] : "Document";
  return { title: `${title} | NairaBooks` };
}

export default async function PrintableInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string; id: string }>;
  searchParams?: Promise<{ doc?: string | string[] }>;
}) {
  await requireSignIn();
  const { type, id } = await params;
  const doc = (await searchParams)?.doc;
  const variant = doc === "wht-certificate" && type === "payments" ? "wht-certificate" : undefined;
  if (!isPrintableDocumentType(type)) notFound();
  return (
    <main id="main-content">
      <PrintableInvoiceRouteClient typeId={type} recordId={decodeURIComponent(id)} variant={variant} />
    </main>
  );
}
