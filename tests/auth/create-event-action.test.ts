import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://postgres:postgres@127.0.0.1:5434/campuspulse_test";
  process.env.DIRECT_URL ??= "postgresql://postgres:postgres@127.0.0.1:5434/campuspulse_test";
  process.env.NEXT_PUBLIC_APP_URL ??= "http://127.0.0.1:3000";
  process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3000";
  process.env.BETTER_AUTH_SECRET ??= "test-only-secret-at-least-32-characters-long";
});

const mockAssertSameOrigin = vi.fn();
const mockRequireAuthenticatedUser = vi.fn();
const mockEnforceRateLimit = vi.fn();
const mockRevalidatePath = vi.fn();
const mockRedirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
const mockCreateEventDraft = vi.fn();
const mockTransitionEvent = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
}));

vi.mock("@/server/auth/csrf", () => ({
  assertSameOrigin: () => mockAssertSameOrigin(),
}));

vi.mock("@/server/auth/session", () => ({
  requireAuthenticatedUser: () => mockRequireAuthenticatedUser(),
}));

vi.mock("@/server/auth/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/auth/rate-limit")>();
  return {
    ...actual,
    enforceRateLimit: (...args: unknown[]) => mockEnforceRateLimit(...args),
  };
});

vi.mock("@/services/events", () => ({
  createEventDraft: (...args: unknown[]) => mockCreateEventDraft(...args),
  transitionEvent: (...args: unknown[]) => mockTransitionEvent(...args),
  updateEvent: vi.fn(),
}));

import { createEventAction } from "@/features/dashboards/actions";
import { initialDashboardActionState } from "@/features/dashboards/types";

function makeBaseFormData(): FormData {
  const fd = new FormData();
  fd.set("clubId", "club-1");
  fd.set("title", "Robotics Expo 2026");
  fd.set("startsAt", "2026-12-10T10:00");
  fd.set("endsAt", "2026-12-10T13:00");
  fd.set("venueName", "Main Auditorium");
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAssertSameOrigin.mockResolvedValue(undefined);
  mockEnforceRateLimit.mockResolvedValue(undefined);
  mockRequireAuthenticatedUser.mockResolvedValue({
    id: "club-admin-1",
    role: "CLUB_ADMIN",
    status: "ACTIVE",
    collegeId: "college-1",
    deletedAt: null,
    clubMemberships: [{ clubId: "club-1", role: "PRESIDENT", status: "ACTIVE" }],
  });
  mockCreateEventDraft.mockResolvedValue({ id: "event-1", clubId: "club-1" });
  mockTransitionEvent.mockResolvedValue({ id: "event-1", status: "PENDING_APPROVAL" });
});

describe("createEventAction", () => {
  it("submits created event for college approval by default and revalidates /college/approvals", async () => {
    const fd = makeBaseFormData();
    fd.set("intent", "submit");

    await expect(createEventAction(initialDashboardActionState, fd)).rejects.toThrow(
      "REDIRECT:/club/events/event-1?club=club-1",
    );

    expect(mockCreateEventDraft).toHaveBeenCalledTimes(1);
    expect(mockTransitionEvent).toHaveBeenCalledWith(
      expect.objectContaining({ id: "club-admin-1" }),
      { eventId: "event-1", to: "PENDING_APPROVAL" },
    );
    expect(mockRevalidatePath).toHaveBeenCalledWith("/college/approvals");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/college");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/club/events");
  });

  it("keeps event in DRAFT when intent is draft", async () => {
    const fd = makeBaseFormData();
    fd.set("intent", "draft");

    await expect(createEventAction(initialDashboardActionState, fd)).rejects.toThrow(
      "REDIRECT:/club/events/event-1?club=club-1",
    );

    expect(mockCreateEventDraft).toHaveBeenCalledTimes(1);
    expect(mockTransitionEvent).not.toHaveBeenCalled();
  });

  it("converts naive datetime-local values using tzOffsetMinutes so Asia/Kolkata matches UTC", async () => {
    const fd = makeBaseFormData();
    fd.set("intent", "draft");
    fd.set("tzOffsetMinutes", "-330"); // Asia/Kolkata (UTC+5:30)

    await expect(createEventAction(initialDashboardActionState, fd)).rejects.toThrow(
      "REDIRECT:/club/events/event-1?club=club-1",
    );

    expect(mockCreateEventDraft).toHaveBeenCalledWith(
      expect.objectContaining({ id: "club-admin-1" }),
      expect.objectContaining({
        startsAt: "2026-12-10T04:30:00.000Z",
        endsAt: "2026-12-10T07:30:00.000Z",
      }),
    );
  });
});
