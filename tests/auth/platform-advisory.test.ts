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
import { assertSuperAdmin } from "@/services/authorization";

const mockRequireDashboardRole = vi.fn();

vi.mock("@/server/auth/page-guard", () => ({
  requireDashboardRole: (...args: unknown[]) => mockRequireDashboardRole(...args),
}));

vi.mock("@/components/dashboard/dashboard-shell", () => ({
  DashboardShell: ({ children }: { children?: ReactNode }) =>
    createElement("div", { "data-testid": "dashboard-shell" }, children),
}));

import PlatformLayout from "@/app/platform/layout";

function makeSuperAdmin(overrides: Record<string, unknown> = {}) {
  return {
    id: "super-1",
    email: "admin@university.edu",
    emailVerified: false,
    name: "Platform Admin",
    role: "SUPER_ADMIN" as const,
    status: "ACTIVE" as const,
    collegeId: null,
    deletedAt: null,
    clubMemberships: [],
    sessionId: "session-1",
    sessionExpiresAt: new Date("2026-12-31T00:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PlatformLayout Super Admin advisory", () => {
  it("shows neutral Demo Environment Notice for unverified demo.super@campuspulse.example", async () => {
    mockRequireDashboardRole.mockResolvedValue(
      makeSuperAdmin({
        email: "demo.super@campuspulse.example",
        name: "Demo Super Admin",
        emailVerified: false,
      }),
    );

    const html = renderToStaticMarkup(
      await PlatformLayout({ children: createElement("div", null, "Platform body") }),
    );

    expect(mockRequireDashboardRole).toHaveBeenCalledWith("SUPER_ADMIN");
    expect(html).toContain("Demo Environment Notice:");
    expect(html).toContain("demo.super@campuspulse.example");
    expect(html).toContain("Email verification and outbound email delivery are disabled");
    expect(html).toContain("Demo Mode");
    expect(html).not.toContain("Super Admin Security Advisory");
    expect(html).not.toContain("Unverified Email");
  });

  it("keeps Super Admin Security Advisory visible for unverified non-demo Super Admin accounts", async () => {
    mockRequireDashboardRole.mockResolvedValue(
      makeSuperAdmin({
        email: "real.admin@lpu.in",
        emailVerified: false,
      }),
    );

    const html = renderToStaticMarkup(
      await PlatformLayout({ children: createElement("div", null, "Platform body") }),
    );

    expect(html).toContain("Super Admin Security Advisory:");
    expect(html).toContain("real.admin@lpu.in");
    expect(html).toContain("Unverified Email");
    expect(html).not.toContain("Demo Environment Notice");
  });

  it("shows neither banner when Super Admin email is verified", async () => {
    mockRequireDashboardRole.mockResolvedValue(
      makeSuperAdmin({
        email: "verified.admin@lpu.in",
        emailVerified: true,
      }),
    );

    const html = renderToStaticMarkup(
      await PlatformLayout({ children: createElement("div", null, "Platform body") }),
    );

    expect(html).toContain("Platform body");
    expect(html).not.toContain("Demo Environment Notice");
    expect(html).not.toContain("Super Admin Security Advisory");
  });

  it("preserves assertSuperAdmin authorization checks for non-super-admin roles", () => {
    expect(() =>
      assertSuperAdmin(
        makeSuperAdmin({
          role: "STUDENT",
          collegeId: "college-1",
        }),
      ),
    ).toThrow(ActorNotAuthorizedError);
  });
});
