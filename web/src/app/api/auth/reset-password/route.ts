import { NextRequest, NextResponse } from "next/server";
import { completePasswordResetViaBff, requestPasswordResetViaBff } from "@/lib/auth-bff";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

/**
 * `{ "email" }` emails a one-time reset link; `{ "token", "password" }` sets the new
 * password from that link (or from an invite link).
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const rawBody = await request.text();
  let hasToken = false;
  try {
    hasToken = typeof (JSON.parse(rawBody) as { token?: unknown }).token === "string";
  } catch {
    // Malformed JSON is reported by the handlers below.
  }
  const result = hasToken
    ? completePasswordResetViaBff(rawBody)
    : await requestPasswordResetViaBff(rawBody, request.nextUrl.origin);
  return NextResponse.json(result.body, { status: result.status });
}

export const POST = withPersistence(handlePOST);
