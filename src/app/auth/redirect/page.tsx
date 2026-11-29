import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/server/auth/auth";
import { resolvePostAuthRedirectPath } from "@/server/auth/google-oauth";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db/client";

export const dynamic = "force-dynamic";

/**
 * Post-authentication landing page used by OAuth callbacks.
 * Resolves the user's authoritative role and college from PostgreSQL via
 * getCurrentUser() and routes them to their role workspace.
 */
export default async function AuthRedirectPage() {
  const user = await getCurrentUser();

  if (!user) {
    let hasSession = false;

    try {
      const session = await auth.api.getSession({
        headers: await headers(),
        query: { disableCookieCache: true },
      });
      hasSession = Boolean(session?.user);
    } catch {
      hasSession = false;
    }

    redirect(hasSession ? "/account-disabled" : "/login?error=oauth_failed");
  }

  if (user.role === "STUDENT" && user.collegeId) {
    await prisma.studentProfile.upsert({
      where: {
        userId_collegeId: {
          userId: user.id,
          collegeId: user.collegeId,
        },
      },
      update: {},
      create: {
        userId: user.id,
        collegeId: user.collegeId,
      },
    });
  }

  redirect(resolvePostAuthRedirectPath(user));
}
