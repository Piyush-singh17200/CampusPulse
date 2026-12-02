import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = "CampusPulse!2026";
const CLUB_ADMIN_EMAIL = "robotics.president@campuspulse.example";
const COLLEGE_ADMIN_EMAIL = "northfield.admin@campuspulse.example";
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
      const registrations = await client.query<{ id: string }>(
        'select id from event_registrations where "eventId" = $1',
        [eventId],
      );
      const credentials = await client.query<{ id: string }>(
        'select id from attendance_credentials where "eventId" = $1',
        [eventId],
      );
      const entityIds = [
        eventId,
        ...registrations.rows.map((r) => r.id),
        ...credentials.rows.map((r) => r.id),
      ];
      await client.query('delete from attendance_credentials where "eventId" = $1', [eventId]);
      await client.query('delete from event_feedback where "eventId" = $1', [eventId]);
      await client.query('delete from event_registrations where "eventId" = $1', [eventId]);
      await client.query('delete from notifications where "title" ilike $1 or "body" ilike $1', [
        `%${title}%`,
      ]);
      await client.query('delete from audit_logs where "entityId"::text = any($1::text[])', [
        entityIds,
      ]);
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
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/account", { timeout: 20_000 });
  return { context, page };
}

test("cross-portal synchronization propagates automatically across three independent browser contexts", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  await clearDevelopmentRateLimits();

  const title = `Sync E2E Event ${Date.now()}`;
  let eventId: string | null = null;

  const club = await signIn(browser, CLUB_ADMIN_EMAIL);
  const college = await signIn(browser, COLLEGE_ADMIN_EMAIL);
  const student = await signIn(browser, STUDENT_EMAIL);

  try {
    // Open each portal in its own isolated BrowserContext (no shared BroadcastChannel/cookies).
    await college.page.goto(`${BASE_URL}/college/approvals`);
    await expect(college.page.getByRole("heading", { name: /trustworthy/i })).toBeVisible();

    await student.page.goto(`${BASE_URL}/student/discover`);
    await expect(student.page.getByText(title)).toHaveCount(0);

    // 1. Club Admin creates and submits an event.
    await club.page.goto("/club/events/create");
    const startsAt = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
    const registrationOpensAt = new Date(Date.now() - 60 * 60 * 1000);
    const registrationDeadline = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    await club.page.getByLabel("Event title").fill(title);
    await club.page.getByLabel("Short summary").fill(`Sync workflow for ${title}.`);
    await club.page
      .getByLabel("Full description")
      .fill("Automated multi-context synchronization verification event.");
    await club.page.getByLabel("Starts at").fill(localDateTime(startsAt));
    await club.page.getByLabel("Ends at").fill(localDateTime(endsAt));
    await club.page.getByLabel("Registration opens").fill(localDateTime(registrationOpensAt));
    await club.page.getByLabel("Registration deadline").fill(localDateTime(registrationDeadline));
    await club.page.getByLabel("Venue name").fill("Sync Hall 101");
    await club.page.getByLabel("Venue address").fill("Northfield campus");
    await club.page.getByLabel("Capacity").fill("25");
    await club.page.getByRole("checkbox", { name: "Technology", exact: true }).check();
    await club.page.getByRole("button", { name: "Save draft" }).click();

    await club.page.waitForURL(/\/club\/events\/[0-9a-f-]+\?club=/, { timeout: 20_000 });
    eventId = new URL(club.page.url()).pathname.split("/")[3] ?? null;
    expect(eventId).toMatch(/^[0-9a-f-]{36}$/);

    const submitStart = Date.now();
    await club.page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(club.page.getByRole("button", { name: "Withdraw event" })).toBeVisible({
      timeout: 15_000,
    });

    // 2. College Admin (Context B) automatically sees the pending event WITHOUT manual reload.
    await expect(college.page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
    const submitToCollegeLatencyMs = Date.now() - submitStart;

    // Move Club Admin to /club/events so it watches for approval.
    await club.page.goto("/club/events");
    await expect(club.page.getByText(title).first()).toBeVisible();

    // 3. College Admin approves the event.
    await college.page.goto(`/college/events/${eventId}`);
    const approveStart = Date.now();
    await college.page.getByRole("button", { name: "Approve and publish" }).click();
    await expect(college.page.getByText("Published", { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });

    // 4. Student (Context C) automatically sees the published event on /student/discover WITHOUT manual reload.
    await expect(student.page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
    const approveToStudentLatencyMs = Date.now() - approveStart;

    // 5. Student registers for the event.
    await student.page.goto(`/student/events/${eventId}`);
    const registerStart = Date.now();
    await student.page.getByRole("button", { name: "Register for this event" }).click();
    await expect(student.page.getByText("You are registered.")).toBeVisible({ timeout: 15_000 });

    // 6. Club Admin (Context A) sees updated registration count without manual reload.
    await club.page.goto(`/club/events/${eventId}`);
    await expect(club.page.getByText("1", { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });
    const registerToClubLatencyMs = Date.now() - registerStart;

    // 7. Student receives confirmation notification.
    await student.page.goto("/student/notifications");
    await expect(student.page.getByText(title).first()).toBeVisible({ timeout: 15_000 });

    console.info(
      `SYNC_LATENCIES_MS submit_to_college=${submitToCollegeLatencyMs} approve_to_student=${approveToStudentLatencyMs} register_to_club=${registerToClubLatencyMs}`,
    );
  } finally {
    await club.context.close();
    await college.context.close();
    await student.context.close();
    if (eventId) {
      await cleanupEvent(eventId, title);
    }
  }
});
