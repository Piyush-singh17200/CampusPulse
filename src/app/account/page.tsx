import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Bell, KeyRound, Monitor, Shield, UserRound } from "lucide-react";

import { isGoogleOAuthConfigured } from "@/config/env";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { ActiveSessionsCard } from "@/features/auth/components/active-sessions-card";
import { ChangePasswordForm } from "@/features/auth/components/change-password-form";
import { LinkGoogleButton } from "@/features/auth/components/link-google-button";
import { logoutAction } from "@/features/auth/actions";
import { NotificationPreferenceForm } from "@/features/dashboards/components/notification-preference-form";
import { dashboardPathForRole } from "@/lib/roles";
import { prisma } from "@/server/db/client";
import { requireAuthenticatedUser } from "@/server/auth/session";
import { getNotificationPreferences } from "@/services/notifications";

export const metadata: Metadata = {
  title: "Account Settings",
  robots: { index: false, follow: false },
};

const roleLabels = {
  STUDENT: "Student",
  CLUB_ADMIN: "Club admin",
  COLLEGE_ADMIN: "College admin",
  SUPER_ADMIN: "Platform admin",
} as const;

export default async function AccountPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const user = await requireAuthenticatedUser();
  const params = searchParams ? await searchParams : {};
  const roleMismatch = params.roleNotice === "mismatch";
  const intendedRole =
    typeof params.intended === "string" && params.intended in roleLabels
      ? roleLabels[params.intended as keyof typeof roleLabels]
      : null;

  let college: { name: string; shortName: string | null } | null = null;
  if (user.collegeId) {
    try {
      college = await prisma.college.findUnique({
        where: { id: user.collegeId },
        select: { name: true, shortName: true },
      });
    } catch (error) {
      console.error("Failed to load college details for account:", error);
    }
  }

  // Load active sessions and linked auth providers from the database
  const [rawSessions, userAccounts] = await Promise.all([
    prisma.session.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        ipAddress: true,
        userAgent: true,
      },
    }),
    prisma.account.findMany({
      where: { userId: user.id },
      select: { providerId: true },
    }),
  ]);

  const hasPasswordAccount = userAccounts.some((acc) => acc.providerId === "credential");
  const hasGoogleAccount = userAccounts.some((acc) => acc.providerId === "google");
  const workspaceHref =
    user.role === "STUDENT" && !user.collegeId ? "/onboarding" : dashboardPathForRole(user.role);
  const workspaceLabel =
    user.role === "STUDENT" && !user.collegeId
      ? "Complete campus setup"
      : `Open ${roleLabels[user.role]} workspace`;

  const sessions = rawSessions.map((s) => ({
    ...s,
    isCurrent: s.id === user.sessionId,
  }));

  // College-scoped notification preferences only apply to accounts bound to a college tenant.
  // SUPER_ADMIN accounts operate platform-wide (collegeId: null).
  const supportsCollegeNotifications = user.role !== "SUPER_ADMIN" && Boolean(user.collegeId);
  const notificationPreferences = supportsCollegeNotifications
    ? await getNotificationPreferences(user)
    : null;

  const sessionExpiry = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(user.sessionExpiresAt);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="forest">Active account</Badge>
            <Badge variant="outline">{roleLabels[user.role]}</Badge>
          </div>
          <h1 className="mt-3 font-display text-[2.6rem] leading-[1] tracking-[-0.03em] text-ink">
            Account & Settings
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
            Manage your personal profile, credentials, security sessions, and preferences across
            CampusPulse.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <ButtonLink href={workspaceHref} variant="primary" size="sm">
            {workspaceLabel}
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </ButtonLink>
          <form action={logoutAction}>
            <button
              type="submit"
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-paper px-3 text-xs font-semibold text-ink transition-colors hover:bg-canvas"
            >
              Switch account
            </button>
          </form>
          <ButtonLink href="/" variant="outline" size="sm">
            Back to home
          </ButtonLink>
        </div>
      </div>

      {roleMismatch ? (
        <div
          role="alert"
          className="rounded-xl border border-signal/40 bg-signal-soft/75 px-4 py-3 text-xs leading-5 text-ink"
        >
          You selected <strong>{intendedRole ?? "a different role"}</strong> on sign-in, but{" "}
          <span className="font-mono">{user.email}</span> holds the{" "}
          <strong>{roleLabels[user.role]}</strong> role in CampusPulse. Click{" "}
          <strong>Switch account</strong> above to sign in with a different account, or open your{" "}
          <strong>{roleLabels[user.role]}</strong> workspace.
        </div>
      ) : null}

      {/* Account & Profile Summary */}
      <section className="rounded-xl border border-line bg-paper p-6 shadow-card">
        <div className="flex items-center gap-2 border-b border-line pb-4">
          <UserRound className="size-4 text-forest" aria-hidden="true" />
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
            Profile & Tenant
          </h2>
        </div>
        <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs font-medium text-muted">Full name</dt>
            <dd className="mt-1 text-sm font-bold text-ink">{user.name}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Email address</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-1.5 break-all text-sm font-semibold text-ink">
              <span>{user.email}</span>
              {user.emailVerified ? (
                <Badge variant="forest" className="text-[10px] py-0 px-1.5">
                  Verified
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-signal/40 text-[10px] py-0 px-1.5 text-signal-dark dark:text-signal"
                >
                  Unverified
                </Badge>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">Assigned role</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">{roleLabels[user.role]}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-muted">College tenant</dt>
            <dd className="mt-1 text-sm font-semibold text-ink">
              {user.role === "SUPER_ADMIN"
                ? "Platform-wide access"
                : (college?.name ?? "Campus selection pending")}
            </dd>
          </div>
        </div>
        {user.role === "STUDENT" ? (
          <div className="mt-5 border-t border-line pt-4 text-xs text-muted">
            Need to update department, graduation year, or interests?{" "}
            <Link
              href="/student/profile"
              className="font-bold text-forest underline decoration-forest underline-offset-4 hover:text-signal-dark"
            >
              Edit student profile →
            </Link>
          </div>
        ) : null}
      </section>

      {/* Password & Security */}
      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-xl border border-line bg-paper p-6 shadow-card">
          <div className="flex items-center gap-2 border-b border-line pb-4">
            <KeyRound className="size-4 text-forest" aria-hidden="true" />
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
              {hasPasswordAccount ? "Change Password" : "Sign-in Method"}
            </h2>
          </div>
          {hasPasswordAccount ? (
            <>
              <p className="mt-3 text-xs leading-5 text-muted">
                Update your account password securely. Changing your password uses Argon2id
                encryption.
                {hasGoogleAccount ? " Google sign-in is also linked to this account." : ""}
              </p>
              {!hasGoogleAccount && isGoogleOAuthConfigured() ? (
                <div className="mt-4 rounded-lg border border-line bg-paper-dim/50 p-3.5">
                  <p className="text-xs font-semibold text-ink">Link Google Sign-In</p>
                  <p className="mt-1 text-xs leading-5 text-muted">
                    Connect your verified Google account ({user.email}) so you can sign in with
                    either Google or your password.
                  </p>
                  <div className="mt-3">
                    <LinkGoogleButton />
                  </div>
                </div>
              ) : null}
              <div className="mt-5">
                <ChangePasswordForm />
              </div>
            </>
          ) : (
            <div className="mt-4 space-y-3 text-xs leading-5 text-muted">
              <p>
                This account authenticates via <strong className="text-ink">Google OAuth</strong>.
                Password sign-in is not configured on this account.
              </p>
              <p>
                Your session and role authorization remain verified directly against CampusPulse on
                every request.
              </p>
            </div>
          )}
        </section>

        {/* Appearance & Themes */}
        <section className="rounded-xl border border-line bg-paper p-6 shadow-card">
          <div className="flex items-center gap-2 border-b border-line pb-4">
            <Monitor className="size-4 text-forest" aria-hidden="true" />
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">Appearance</h2>
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Choose your preferred theme. Your choice is saved locally and applies across all
            dashboards.
          </p>
          <div className="mt-5">
            <ThemeToggle />
          </div>

          <div className="mt-8 border-t border-line pt-5">
            <div className="flex items-center gap-2">
              <Shield className="size-4 text-forest" aria-hidden="true" />
              <h3 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
                Current Session
              </h3>
            </div>
            <dl className="mt-3 space-y-2 text-xs text-muted">
              <div className="flex justify-between">
                <span>Expires:</span>
                <span className="font-semibold text-ink">{sessionExpiry}</span>
              </div>
              <div className="flex justify-between">
                <span>Protection:</span>
                <span className="font-semibold text-ink">HttpOnly, SameSite Lax</span>
              </div>
            </dl>
          </div>
        </section>
      </div>

      {/* Active Sessions */}
      <section className="rounded-xl border border-line bg-paper p-6 shadow-card">
        <div className="flex items-center justify-between border-b border-line pb-4">
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-forest" aria-hidden="true" />
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
              Active Sessions ({sessions.length})
            </h2>
          </div>
          <span className="text-xs text-muted">Database-verified sessions</span>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted">
          Devices and browsers that currently hold a valid session token for your account. You can
          revoke any remote session at any time.
        </p>
        <div className="mt-5">
          <ActiveSessionsCard sessions={sessions} />
        </div>
      </section>

      {/* Notification Preferences */}
      <section className="rounded-xl border border-line bg-paper p-6 shadow-card">
        <div className="flex items-center gap-2 border-b border-line pb-4">
          <Bell className="size-4 text-forest" aria-hidden="true" />
          <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">
            In-App Notifications
          </h2>
        </div>
        {notificationPreferences ? (
          <>
            <p className="mt-3 text-xs leading-5 text-muted">
              Control which categories of in-app activity notifications are generated for your
              account.
            </p>
            <div className="mt-5">
              <NotificationPreferenceForm initial={notificationPreferences} />
            </div>
          </>
        ) : user.role === "SUPER_ADMIN" ? (
          <div className="mt-4 space-y-2 text-xs leading-5 text-muted">
            <p className="font-semibold text-ink">Platform-level governance scope</p>
            <p>
              Super Administrator accounts operate across all colleges without a single college
              tenant, so college-scoped registration, attendance, and feedback notifications do not
              apply.
            </p>
            <p>
              Review platform-wide activity and audit trails in the{" "}
              <Link
                href="/platform"
                className="font-bold text-forest underline decoration-forest underline-offset-4 hover:text-signal-dark"
              >
                Platform Administration workspace
              </Link>
              .
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-2 text-xs leading-5 text-muted">
            <p className="font-semibold text-ink">Campus selection required</p>
            <p>
              Notification preferences become available once your account is associated with a
              college campus.{" "}
              <Link
                href="/onboarding"
                className="font-bold text-forest underline decoration-forest underline-offset-4 hover:text-signal-dark"
              >
                Complete campus setup →
              </Link>
            </p>
          </div>
        )}
      </section>

      {/* Privacy & Account Boundaries */}
      <section className="rounded-xl border border-line bg-paper-dim/60 p-6">
        <h2 className="text-sm font-semibold text-ink">Privacy & Security Policies</h2>
        <ul className="mt-3 space-y-2 text-xs leading-6 text-muted">
          <li>
            • <strong>Tenant Data Isolation:</strong> Your registrations, attendance records, and
            feedback are strictly partitioned to your college tenant.
          </li>
          <li>
            • <strong>No Unencrypted Passwords:</strong> Credentials are never stored or logged in
            plaintext. We use modern Argon2id password hashing.
          </li>
          <li>
            • <strong>No Secret Tracking:</strong> CampusPulse does not use external tracking or
            advertising cookies.
          </li>
          <li>
            • <strong>Forgotten Password:</strong> If you forget your password, you can request a
            secure reset link from the{" "}
            <Link
              href="/forgot-password"
              className="font-bold text-forest underline decoration-forest underline-offset-4 hover:text-signal-dark"
            >
              Password Reset Page
            </Link>
            .
          </li>
        </ul>
      </section>
    </div>
  );
}
