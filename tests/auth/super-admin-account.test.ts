import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5434/campuspulse_test";
  process.env.DIRECT_URL ??= "postgresql://postgres:postgres@127.0.0.1:5434/campuspulse_test";
  process.env.NEXT_PUBLIC_APP_URL ??= "http://127.0.0.1:3000";
  process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3000";
  process.env.BETTER_AUTH_SECRET ??= "test-only-secret-at-least-32-characters-long";
});

import { ActorNotAuthorizedError } from "@/server/errors";

const mockRequireAuthenticatedUser = vi.fn();
const mockAssertSameOrigin = vi.fn();
const mockRevalidatePath = vi.fn();
const mockCollegeFindUnique = vi.fn();
const mockSessionFindMany = vi.fn();
const mockAccountFindMany = vi.fn();
const mockNotificationPreferenceFindUnique = vi.fn();
const mockNotificationPreferenceUpsert = vi.fn();
const mockAuditLogCreate = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("@/server/auth/csrf", () => ({
  assertSameOrigin: () => mockAssertSameOrigin(),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children?: ReactNode;
    className?: string;
  }) => createElement("a", { href, ...props }, children),
}));

vi.mock("@/server/auth/session", () => ({
  requireAuthenticatedUser: () => mockRequireAuthenticatedUser(),
}));

vi.mock("@/server/db/client", () => {
  const tx = {
    notificationPreference: {
      upsert: (...args: unknown[]) => mockNotificationPreferenceUpsert(...args),
    },
    auditLog: {
      create: (...args: unknown[]) => mockAuditLogCreate(...args),
    },
  };
  return {
    prisma: {
      college: { findUnique: (...args: unknown[]) => mockCollegeFindUnique(...args) },
      session: { findMany: (...args: unknown[]) => mockSessionFindMany(...args) },
      account: { findMany: (...args: unknown[]) => mockAccountFindMany(...args) },
      notificationPreference: {
        findUnique: (...args: unknown[]) => mockNotificationPreferenceFindUnique(...args),
        upsert: (...args: unknown[]) => mockNotificationPreferenceUpsert(...args),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    },
  };
});

vi.mock("@/components/theme-toggle", () => ({
  ThemeToggle: () => createElement("div", { "data-testid": "theme-toggle" }),
}));

vi.mock("@/features/auth/components/active-sessions-card", () => ({
  ActiveSessionsCard: ({ sessions }: { sessions: unknown[] }) =>
    createElement("div", { "data-testid": "active-sessions", "data-count": sessions.length }),
}));

vi.mock("@/features/auth/components/change-password-form", () => ({
  ChangePasswordForm: () => createElement("form", { "data-testid": "change-password-form" }),
}));

vi.mock("@/features/dashboards/components/notification-preference-form", () => ({
  NotificationPreferenceForm: ({
    initial,
  }: {
    initial: { registrationUpdates: boolean; attendanceUpdates: boolean; feedbackUpdates: boolean };
  }) =>
    createElement("form", {
      "data-testid": "notification-preference-form",
      "data-registration": String(initial.registrationUpdates),
    }),
}));

import AccountPage from "@/app/account/page";
import { updateNotificationPreferencesAction } from "@/features/dashboards/actions";
import { initialDashboardActionState } from "@/features/dashboards/types";
import type { requireAuthenticatedUser } from "@/server/auth/session";
import {
  getNotificationPreferences,
  updateNotificationPreferences,
} from "@/services/notifications";

type SessionUser = Awaited<ReturnType<typeof requireAuthenticatedUser>>;

function makeSessionUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: "user-1",
    email: "user@campuspulse.example",
    emailVerified: false,
    name: "Test User",
    role: "STUDENT",
    status: "ACTIVE",
    collegeId: "college-1",
    deletedAt: null,
    clubMemberships: [],
    sessionId: "session-1",
    sessionExpiresAt: new Date("2026-12-31T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAssertSameOrigin.mockResolvedValue(undefined);
  mockCollegeFindUnique.mockResolvedValue({
    name: "Lovely Professional University",
    shortName: "LPU",
  });
  mockSessionFindMany.mockResolvedValue([
    {
      id: "session-1",
      createdAt: new Date("2026-11-30T00:00:00Z"),
      expiresAt: new Date("2026-12-31T00:00:00Z"),
      ipAddress: "127.0.0.1",
      userAgent: "Vitest",
    },
  ]);
  mockAccountFindMany.mockResolvedValue([{ providerId: "credential" }]);
  mockNotificationPreferenceFindUnique.mockResolvedValue({
    registrationUpdates: true,
    attendanceUpdates: false,
    feedbackUpdates: true,
  });
  mockNotificationPreferenceUpsert.mockResolvedValue({
    registrationUpdates: true,
    attendanceUpdates: false,
    feedbackUpdates: true,
  });
  mockAuditLogCreate.mockResolvedValue({ id: "audit-1" });
});

describe("/account page and notification authorization", () => {
  it("renders /account cleanly for SUPER_ADMIN with collegeId: null without throwing", async () => {
    const superAdmin = makeSessionUser({
      id: "super-1",
      email: "demo.super@campuspulse.example",
      name: "Demo Super Admin",
      role: "SUPER_ADMIN",
      collegeId: null,
    });
    mockRequireAuthenticatedUser.mockResolvedValue(superAdmin);

    const html = renderToStaticMarkup(await AccountPage());

    expect(html).toContain("Account &amp; Settings");
    expect(html).toContain("Platform-wide access");
    expect(html).toContain("Platform-level governance scope");
    expect(html).toContain('href="/platform"');
    expect(html).toContain("Open Platform admin workspace");
    expect(html).not.toContain('data-testid="notification-preference-form"');
    expect(mockNotificationPreferenceFindUnique).not.toHaveBeenCalled();
    expect(mockCollegeFindUnique).not.toHaveBeenCalled();
  });

  it.each([
    { role: "STUDENT" as const, expectedWorkspace: "/student" },
    { role: "CLUB_ADMIN" as const, expectedWorkspace: "/club" },
    { role: "COLLEGE_ADMIN" as const, expectedWorkspace: "/college" },
  ])(
    "preserves college-scoped notification preferences on /account for $role",
    async ({ role, expectedWorkspace }) => {
      const user = makeSessionUser({
        role,
        collegeId: "college-1",
      });
      mockRequireAuthenticatedUser.mockResolvedValue(user);

      const html = renderToStaticMarkup(await AccountPage());

      expect(html).toContain("Account &amp; Settings");
      expect(html).toContain(`href="${expectedWorkspace}"`);
      expect(html).toContain('data-testid="notification-preference-form"');
      expect(html).toContain('data-registration="true"');
      expect(mockNotificationPreferenceFindUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: user.id } }),
      );
    },
  );

  it("shows campus-setup onboarding message when a STUDENT has collegeId: null", async () => {
    const onboardingStudent = makeSessionUser({
      id: "student-onboarding",
      role: "STUDENT",
      collegeId: null,
    });
    mockRequireAuthenticatedUser.mockResolvedValue(onboardingStudent);

    const html = renderToStaticMarkup(await AccountPage());

    expect(html).toContain("Campus selection required");
    expect(html).toContain('href="/onboarding"');
    expect(html).toContain("Complete campus setup");
    expect(html).not.toContain('data-testid="notification-preference-form"');
    expect(mockNotificationPreferenceFindUnique).not.toHaveBeenCalled();
  });

  it("propagates authentication failure when requireAuthenticatedUser rejects", async () => {
    mockRequireAuthenticatedUser.mockRejectedValue(new Error("REDIRECT:/login"));

    await expect(AccountPage()).rejects.toThrow("REDIRECT:/login");
    expect(mockNotificationPreferenceFindUnique).not.toHaveBeenCalled();
  });

  it("keeps notificationScope strict: getNotificationPreferences rejects collegeId: null", async () => {
    const superAdmin = makeSessionUser({
      id: "super-1",
      role: "SUPER_ADMIN",
      collegeId: null,
    });

    await expect(getNotificationPreferences(superAdmin)).rejects.toThrow(ActorNotAuthorizedError);
  });

  it("keeps notificationScope strict: updateNotificationPreferences rejects collegeId: null", async () => {
    const superAdmin = makeSessionUser({
      id: "super-1",
      role: "SUPER_ADMIN",
      collegeId: null,
    });

    await expect(
      updateNotificationPreferences(superAdmin, {
        registrationUpdates: true,
        attendanceUpdates: true,
        feedbackUpdates: false,
      }),
    ).rejects.toThrow(ActorNotAuthorizedError);
    expect(mockNotificationPreferenceUpsert).not.toHaveBeenCalled();
  });

  it("derives actor identity from session and ignores tampered userId/collegeId in FormData", async () => {
    const authenticatedStudent = makeSessionUser({
      id: "student-auth-1",
      role: "STUDENT",
      collegeId: "college-auth-1",
    });
    mockRequireAuthenticatedUser.mockResolvedValue(authenticatedStudent);

    const formData = new FormData();
    formData.set("userId", "victim-user-999");
    formData.set("collegeId", "other-college-999");
    formData.set("registrationUpdates", "on");
    formData.set("feedbackUpdates", "true");

    const result = await updateNotificationPreferencesAction(initialDashboardActionState, formData);

    expect(result.status).toBe("success");
    expect(mockAssertSameOrigin).toHaveBeenCalledTimes(1);
    expect(mockNotificationPreferenceUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "student-auth-1" },
        create: expect.objectContaining({
          userId: "student-auth-1",
          collegeId: "college-auth-1",
          registrationUpdates: true,
          attendanceUpdates: false,
          feedbackUpdates: true,
        }),
      }),
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/account");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/student/notifications");
  });
});
