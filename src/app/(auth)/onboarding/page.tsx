import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { AuthShell } from "@/features/auth/components/auth-shell";
import { OnboardingCollegeForm } from "@/features/auth/components/onboarding-college-form";
import { dashboardPathForRole } from "@/lib/roles";
import {
  getPendingGoogleOnboarding,
  GOOGLE_ONBOARDING_COOKIE_NAME,
} from "@/server/auth/google-oauth";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db/client";

export const metadata: Metadata = {
  title: "Select your campus",
  robots: { index: false, follow: false },
};

export default async function OnboardingPage() {
  const user = await getCurrentUser();

  if (user) {
    redirect(dashboardPathForRole(user.role));
  }

  const cookieStore = await cookies();
  const pendingToken = cookieStore.get(GOOGLE_ONBOARDING_COOKIE_NAME)?.value;
  const pending = await getPendingGoogleOnboarding(pendingToken);

  if (!pending) {
    redirect("/login?error=onboarding_expired");
  }

  const colleges = await prisma.college.findMany({
    where: { status: "ACTIVE", deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, shortName: true },
  });

  return (
    <AuthShell
      eyebrow="Campus setup"
      title="Choose your campus."
      description={`Verified with Google as ${pending.email}. Select your active college once to create your student workspace.`}
      asideTitle="Tenant-scoped access by design."
      asideDescription="CampusPulse keeps clubs, events, and attendance strictly isolated per campus. Your account is provisioned with a student role."
    >
      <OnboardingCollegeForm colleges={colleges} />
    </AuthShell>
  );
}
