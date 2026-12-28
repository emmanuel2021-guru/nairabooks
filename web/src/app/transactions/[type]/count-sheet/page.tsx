import type { Metadata } from "next";
import React from "react";
import { notFound } from "next/navigation";
import { BlankCountSheetRouteClient } from "@/components/transactions/BlankCountSheetRouteClient";
import { requireSignIn } from "@/lib/require-sign-in";
import { STOCK_COUNT_TYPE } from "@/lib/stock-count-posting";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stock count sheet | NairaBooks" };

/** A blank stock count sheet: ?items=<ids>&date=<yyyy-mm-dd>&place=<where>. Every active item when none are given. */
export default async function BlankCountSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSignIn();
  if ((await params).type !== STOCK_COUNT_TYPE) notFound();
  const query = await searchParams;
  const one = (key: string) => {
    const v = query[key];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  return (
    <main id="main-content">
      <BlankCountSheetRouteClient itemIds={one("items").split(",").filter(Boolean)} date={one("date")} place={one("place")} />
    </main>
  );
}
