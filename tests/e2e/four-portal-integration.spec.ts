import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = "CampusPulse!2026";
const PLATFORM_ADMIN_EMAIL = "platform.admin@campuspulse.example";
const COLLEGE_ADMIN_EMAIL = "northfield.admin@campuspulse.example";
const CLUB_ADMIN_EMAIL = "robotics.president@campuspulse.example";
const STUDENT_EMAIL = "isha.rao@campuspulse.example";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";

function databaseUrl(): string {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }
  const envFile = readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
  const match = /^DATABASE_URL\s*=\s*"?([^"\r\n]+)"?/m.exec(envFile);
  if (!match?.[1]) {
    throw new Error("DATABASE_URL is missing from .env.local.");
  }
  return match[1];
}

async function withDatabase<T>(callback: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.end();
  }
}

async function clearDevelopmentRateLimits(): Promise<void> {
  await withDatabase(async (client) => {
    await client.query('delete from "rate_limit_entries"');
  });
}

async function cleanupEvent(eventId: string, title: string): Promise<void> {
  await withDatabase(async (client) => {
    await client.query("begin");
    try {
      await client.query('delete from attendance_credentials where "eventId" = $1', [eventId]);
      await client.query('delete from event_feedback where "eventId" = $1', [eventId]);
      await client.query('delete from event_registrations where "eventId" = $1', [eventId]);
      await client.query('delete from notifications where "title" ilike $1 or "body" ilike $1', [
        `%${title}%`,
      ]);
      await client.query('delete from audit_logs where "entityId"::text = $1', [eventId]);
      await client.query("delete from events where id = $1", [eventId]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });
}

function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

async function signIn(browser: Browser, email: string) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 960 },
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/account", { timeout: 20_000 });
  return { context, page, pageErrors };
}

test("four-portal route audit, rejected-event resubmission, and cross-college isolation", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  await clearDevelopmentRateLimits();

  const title = `Resubmit E2E ${Date.now()}`;
  let eventId = "";

  const platform = await signIn(browser, PLATFORM_ADMIN_EMAIL);
  const college = await signIn(browser, COLLEGE_ADMIN_EMAIL);
  const club = await signIn(browser, CLUB_ADMIN_EMAIL);
  const student = await signIn(browser, STUDENT_EMAIL);

  try {
    // 1. Audit all core routes across all 4 portals (HTTP 200, zero page errors).
    const portalRoutes: Array<{ page: typeof platform.page; routes: string[] }> = [
      {
        page: platform.page,
        routes: [
          "/platform",
          "/platform/colleges",
          "/platform/admins",
          "/platform/clubs",
          "/platform/students",
          "/platform/messages",
          "/platform/users",
          "/platform/analytics",
          "/platform/audit-logs",
          "/platform/settings",
        ],
      },
      {
        page: college.page,
        routes: [
          "/college",
          "/college/approvals",
          "/college/attendance",
          "/college/events",
          "/college/clubs",
          "/college/users",
          "/college/student-controls",
          "/college/messages",
          "/college/analytics",
          "/college/feedback",
          "/college/audit-logs",
          "/college/settings",
        ],
      },
      {
        page: club.page,
        routes: [
          "/club",
          "/club/events",
          "/club/events/create",
          "/club/registrations",
          "/club/attendance",
          "/club/members",
          "/club/messages",
          "/club/feedback",
          "/club/analytics",
          "/club/settings",
        ],
      },
      {
        page: student.page,
        routes: [
          "/student",
          "/student/discover",
          "/student/clubs",
          "/student/registrations",
          "/student/saved",
          "/student/calendar",
          "/student/notifications",
          "/student/messages",
          "/student/feedback",
          "/student/profile",
        ],
      },
    ];

    for (const group of portalRoutes) {
      for (const route of group.routes) {
        const res = await group.page.goto(route);
        expect(res?.status(), `Route ${route} should return 200`).toBe(200);
        await expect(group.page.locator("main h1").first()).toBeVisible();
      }
    }

    // 2. Role authorization boundaries: Student cannot access /college, /club, or /platform;
    //    SUPER_ADMIN is strictly isolated to /platform/* and redirects from /college, /club, /student.
    for (const forbidden of ["/platform", "/college", "/club"]) {
      await student.page.goto(forbidden);
      expect(student.page.url()).not.toContain(forbidden);
      expect(student.page.url()).toMatch(/\/(student|unauthorized)/);
    }

    for (const portalPath of ["/college", "/club", "/student"]) {
      await platform.page.goto(portalPath);
      expect(platform.page.url()).toContain("/platform");
      await expect(platform.page.locator("main h1").first()).toBeVisible();
    }

    // 3. Workflow 2: Club Admin creates & submits -> College Admin rejects -> Club edits & resubmits -> College approves.
    await club.page.goto("/club/events/create");
    const startsAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
    const regOpens = new Date(Date.now() - 60 * 60 * 1000);
    const regDeadline = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);

    await club.page.getByLabel("Event title").fill(title);
    await club.page.getByLabel("Short summary").fill("Initial summary before review.");
    await club.page.getByLabel("Full description").fill("Initial description.");
    await club.page.getByLabel("Starts at").fill(localDateTime(startsAt));
    await club.page.getByLabel("Ends at").fill(localDateTime(endsAt));
    await club.page.getByLabel("Registration opens").fill(localDateTime(regOpens));
    await club.page.getByLabel("Registration deadline").fill(localDateTime(regDeadline));
    await club.page.getByLabel("Venue name").fill("Engineering Auditorium");
    await club.page.getByLabel("Capacity").fill("40");
    await club.page.getByRole("button", { name: "Submit for approval" }).click();

    await club.page.waitForURL(/\/club\/events\/([0-9a-f-]+)\?club=/, { timeout: 20_000 });
    eventId = new URL(club.page.url()).pathname.split("/")[3] ?? "";
    expect(eventId).toMatch(/^[0-9a-f-]{36}$/);

    // Verify pending event appears in College Admin approvals and reject with a reason.
    await college.page.goto("/college/approvals");
    await expect(college.page.getByText(title).first()).toBeVisible();
    await college.page.goto(`/college/events/${eventId}`);
    await college.page
      .getByLabel("Reason for rejection")
      .fill("Need clear agenda and speaker list.");
    await college.page.getByRole("button", { name: "Reject event" }).click();
    await expect(college.page.getByText("Rejected", { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });

    // Verify Club Admin sees rejection reason, edits, and resubmits directly from REJECTED -> PENDING_APPROVAL.
    await club.page.goto(`/club/events/${eventId}`);
    await expect(club.page.getByText("Need clear agenda and speaker list.")).toBeVisible();
    await club.page.getByRole("link", { name: "Edit draft" }).click();
    await club.page.getByLabel("Short summary").fill("Updated summary with full speaker agenda.");
    await club.page.getByRole("button", { name: "Save changes" }).click();
    await expect(club.page.getByText(/saved|updated/i).first()).toBeVisible({ timeout: 15_000 });

    await club.page.goto(`/club/events/${eventId}`);
    await club.page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(club.page.getByRole("button", { name: "Withdraw event" })).toBeVisible({
      timeout: 15_000,
    });

    // College Admin sees resubmitted event and approves it.
    await college.page.goto("/college/approvals");
    await expect(college.page.getByText(title).first()).toBeVisible();
    await college.page.goto(`/college/events/${eventId}`);
    await college.page.getByRole("button", { name: "Approve and publish" }).click();
    await expect(college.page.getByText("Published", { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });

    // Student discovers the published event.
    await student.page.goto("/student/discover");
    await expect(student.page.getByText(title).first()).toBeVisible();

    // 4. Cross-college isolation: find another college's event (if seeded) and verify not-found boundary.
    const otherCollegeEvent = await withDatabase(async (client) => {
      const res = await client.query<{ id: string; title: string }>(
        `select e.id, e.title from events e
         join colleges c on c.id = e."collegeId"
         where c.slug <> 'northfield' and e."deletedAt" is null
         limit 1`,
      );
      return res.rows[0] ?? null;
    });
    if (otherCollegeEvent) {
      await college.page.goto(`/college/events/${otherCollegeEvent.id}`);
      await expect(college.page.getByText(otherCollegeEvent.title)).toHaveCount(0);
      await expect(
        college.page.getByText(/404|could not be found|not found/i).first(),
      ).toBeVisible();

      await student.page.goto(`/student/events/${otherCollegeEvent.id}`);
      await expect(student.page.getByText(otherCollegeEvent.title)).toHaveCount(0);
      await expect(
        student.page.getByText(/404|could not be found|not found/i).first(),
      ).toBeVisible();
    }

    expect(platform.pageErrors).toEqual([]);
    expect(college.pageErrors).toEqual([]);
    expect(club.pageErrors).toEqual([]);
    expect(student.pageErrors).toEqual([]);
  } finally {
    await platform.context.close();
    await college.context.close();
    await club.context.close();
    await student.context.close();
    if (eventId) {
      await cleanupEvent(eventId, title);
    }
  }
});
