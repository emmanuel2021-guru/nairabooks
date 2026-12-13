import { NextRequest, NextResponse } from "next/server";
import {
  authorizeApiRequest,
  manageOwnMfaViaBff,
  resetMemberMfaViaBff,
  startSignInSecondStepViaBff,
} from "@/lib/auth-bff";
import { appBaseUrl } from "@/lib/email";
import { withPersistence } from "@/lib/persistence";

export const dynamic = "force-dynamic";

/** Your own second-step setup (needs a real signed-in session). */
async function handleGET(request: NextRequest): Promise<NextResponse> {
  const auth = await authorizeApiRequest(request, "LEDGER_READ");
  if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status });
  if (!auth.ctx.isAuthenticatedCookie) {
    return NextResponse.json({ signedIn: false }, { status: 200 });
  }
  const result = await manageOwnMfaViaBff(auth.ctx, JSON.stringify({ action: "status" }), appBaseUrl(request.nextUrl.origin));
  return NextResponse.json({ signedIn: true, ...result.body }, { status: result.status });
}

/**
 * - Before sign-in (email + password in the body): passkey-signin, passkey-setup, email-code.
 * - Signed in: totp-start, totp-confirm, passkey-start, passkey-finish, remove-totp,
 *   remove-passkey, recovery-regenerate.
 * - Signed in with MEMBERS_MANAGE: reset (clears another member's factors).
 */
async function handlePOST(request: NextRequest): Promise<NextResponse> {
  const rawBody = await request.text();
  const origin = appBaseUrl(request.nextUrl.origin);
  let action = "";
  try {
    action = String((JSON.parse(rawBody) as { action?: unknown }).action ?? "");
  } catch {
    return NextResponse.json({ __typename: "ValidationError", code: "VALIDATION_ERROR", message: "Malformed JSON.", field: "body" }, { status: 400 });
  }

  if (action === "passkey-signin" || action === "passkey-setup" || action === "email-code") {
    const result = await startSignInSecondStepViaBff(rawBody, origin);
    return NextResponse.json(result.body, { status: result.status });
  }

  const auth = await authorizeApiRequest(request, action === "reset" ? "MEMBERS_MANAGE" : "LEDGER_READ");
  if (!auth.ok) return NextResponse.json(auth.body, { status: auth.status });
  if (!auth.ctx.isAuthenticatedCookie) {
    return NextResponse.json(
      { __typename: "AuthenticationError", code: "AUTHENTICATION_ERROR", message: "Sign in with your own account first." },
      { status: 401 },
    );
  }
  const result = action === "reset" ? resetMemberMfaViaBff(auth.ctx, rawBody) : await manageOwnMfaViaBff(auth.ctx, rawBody, origin);
  return NextResponse.json(result.body, { status: result.status });
}

export const GET = withPersistence(handleGET);
export const POST = withPersistence(handlePOST);
