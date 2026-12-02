import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { isGoogleOAuthConfigured } from "@/config/env";
import { AuthShell } from "@/features/auth/components/auth-shell";
import { LoginForm } from "@/features/auth/components/login-form";
import { getCurrentUser } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  access_denied: "Google sign-in was cancelled. You can try again or sign in with your password.",
  account_not_linked:
    "An account with this email already exists, but its email is not yet verified for automatic Google sign-in. Sign in with your email and password first, then link Google from Account Settings.",
  email_not_verified: "Your Google account must have a verified email address to sign in.",
  email_not_found: "Google did not return an email address for this account.",
  account_disabled: "This CampusPulse account is disabled. Contact your administrator for help.",
  college_inactive: "Your college tenant is currently suspended or archived.",
  google_not_configured:
    "Google sign-in is not configured in this environment yet. Sign in with your email and password.",
  rate_limited: "Too many sign-in attempts. Please wait a few minutes and try again.",
  state_not_found: "Your sign-in session expired. Please try signing in with Google again.",
  state_mismatch: "We could not verify your Google sign-in request. Please try again.",
  invalid_code: "The Google authorization code was invalid or expired. Please try again.",
  onboarding_expired: "Your Google sign-up session expired. Please continue with Google again.",
};

function getNotice(params: { [key: string]: string | string[] | undefined }): string | undefined {
  if (params.registered === "1") {
    return "Your account was created. Sign in to continue.";
  }

  if (params.loggedOut === "1") {
    return "You have been signed out.";
  }

  if (params.reset === "success") {
    return "Your password was updated. Sign in with your new password.";
  }

  return undefined;
}

function getOAuthError(params: {
  [key: string]: string | string[] | undefined;
}): string | undefined {
  const rawError = typeof params.error === "string" ? params.error : undefined;
  if (!rawError) {
    return undefined;
  }

  const normalized = rawError.trim().toLowerCase();
  return (
    OAUTH_ERROR_MESSAGES[normalized] ??
    "Google sign-in could not be completed. Please try again or use your email and password."
  );
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const user = await getCurrentUser();

  if (user) {
    redirect("/account");
  }

  const params = await searchParams;
  if (
    typeof params.error === "string" &&
    params.error.trim().toLowerCase() === "onboarding_required"
  ) {
    redirect("/onboarding");
  }

  const googleConfigured = isGoogleOAuthConfigured();

  return (
    <AuthShell
      eyebrow="Account access"
      title="Welcome back."
      description="Sign in with Google or the email and password attached to your CampusPulse account."
      asideTitle="Pick up where your campus left off."
      asideDescription="Events, clubs, and the people who make them happen are waiting behind one secure sign-in."
    >
      <LoginForm
        notice={getNotice(params)}
        oauthError={getOAuthError(params)}
        googleConfigured={googleConfigured}
      />
    </AuthShell>
  );
}
