import { NextRequest, NextResponse } from "next/server";
import { authorizeApiRequest } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";
import { lastIssuedNumber } from "@/lib/reference-allocator";

export const dynamic = "force-dynamic";

/**
 * GET ?typeId=general-journal&year=2027: the highest number already given out, removed documents
 * included, so the number suggested on a new document is the one the server will issue.
 * Reading it uses nothing up.
 */
async function handleGET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) {
    return NextResponse.json(auth.body, { status: auth.status });
  }
  const typeId = request.nextUrl.searchParams.get("typeId")?.trim() ?? "";
  const year = Number(request.nextUrl.searchParams.get("year"));
  if (!typeId || !Number.isInteger(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ code: "VALIDATION_ERROR", message: "Give the document type and the year." }, { status: 400 });
  }
  return NextResponse.json({ lastIssued: await lastIssuedNumber(auth.ctx.workspaceId, typeId, year) }, { status: 200 });
}

export const GET = withPersistence(handleGET);
