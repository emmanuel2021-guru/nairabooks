import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getOptionalSessionFromToken, SESSION_COOKIE_NAME } from "@/lib/auth-bff";
import { resolveAuthRuntimeConfig } from "@/lib/auth-config";
import { ensureHydrated } from "@/lib/persistence";

/**
 * First line of every workspace page. On the live site a visitor without a valid session goes
 * to the sign-in page; in local development they keep seeing the demo company.
 */
export async function requireSignIn(): Promise<void> {
  await ensureHydrated();
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (getOptionalSessionFromToken(token)) return;
  if (!resolveAuthRuntimeConfig().allowAnonymousDemoContext) redirect("/login");
}
