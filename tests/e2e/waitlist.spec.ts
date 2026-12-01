import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = "CampusPulse!2026";
const CLUB_ADMIN_EMAIL = "robotics.president@campuspulse.example";
const COLLEGE_ADMIN_EMAIL = "northfield.admin@campuspulse.example";
const FIRST_STUDENT_EMAIL = "isha.rao@campuspulse.example";
const SECOND_STUDENT_EMAIL = "dev.shah@campuspulse.example";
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
      const feedback = await client.query<{ id: string }>(
        'select id from event_feedback where "eventId" = $1',
        [eventId],
      );
      const entityIds = [
        eventId,
        ...registrations.rows.map((row) => row.id),
        ...credentials.rows.map((row) => row.id),
        ...feedback.rows.map((row) => row.id),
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

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/account");
  await expect(page.getByRole("heading", { name: /account & settings/i })).toBeVisible();
}

async function newLoggedInPage(browser: Browser, email: string) {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  await login(page, email);
  return { context, page };
}

async function createCapacityOneEvent(
  page: Page,
  title: string,
): Promise<{ eventId: string; clubId: string }> {
  const startsAt = new Date(Date.now() + 60 * 60 * 1000);
  const endsAt = new Date(startsAt.getTime() + 90 * 60 * 1000);
  const registrationOpensAt = new Date(Date.now() - 60 * 60 * 1000);
  const registrationDeadline = new Date(Date.now() + 30 * 60 * 1000);

  await page.goto("/club/events/create");
  await page.getByLabel("Event title").fill(title);
  await page.getByLabel("Short summary").fill(`Waitlist workflow for ${title}.`);
  await page
    .getByLabel("Full description")
    .fill("A capacity-one event created by the automated waitlist workflow.");
  await page.getByLabel("Starts at").fill(localDateTime(startsAt));
  await page.getByLabel("Ends at").fill(localDateTime(endsAt));
  await page.getByLabel("Registration opens").fill(localDateTime(registrationOpensAt));
  await page.getByLabel("Registration deadline").fill(localDateTime(registrationDeadline));
  await page.getByLabel("Venue name").fill("Northfield Innovation Hall");
  await page.getByLabel("Venue address").fill("Northfield campus");
  await page.getByLabel("Capacity").fill("1");
  await page.getByRole("checkbox", { name: "Technology", exact: true }).check();
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/club\/events\/[0-9a-f-]+\?club=/);

  const url = new URL(page.url());
  const eventId = url.pathname.split("/")[3] ?? "";
  const clubId = url.searchParams.get("club") ?? "";
  expect(eventId).toMatch(/^[0-9a-f-]{36}$/);
  expect(clubId).toMatch(/^[0-9a-f-]{36}$/);
  return { eventId, clubId };
}

test("event capacity creates a waitlist and promotes the first student after cancellation", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  await clearDevelopmentRateLimits();

  const title = `Waitlist Workflow ${Date.now()}`;
  let eventId = "";
  let clubContext: Awaited<ReturnType<typeof newLoggedInPage>>["context"] | null = null;
  let collegeContext: Awaited<ReturnType<typeof newLoggedInPage>>["context"] | null = null;
  let firstStudentContext: Awaited<ReturnType<typeof newLoggedInPage>>["context"] | null = null;
  let secondStudentContext: Awaited<ReturnType<typeof newLoggedInPage>>["context"] | null = null;

  try {
    const club = await newLoggedInPage(browser, CLUB_ADMIN_EMAIL);
    clubContext = club.context;
    const created = await createCapacityOneEvent(club.page, title);
    eventId = created.eventId;

    await club.page.goto(`/club/events/${eventId}?club=${created.clubId}`);
    await club.page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(club.page.getByRole("button", { name: "Withdraw event" })).toBeVisible();

    const college = await newLoggedInPage(browser, COLLEGE_ADMIN_EMAIL);
    collegeContext = college.context;
    await college.page.goto(`/college/events/${eventId}`);
    await college.page.getByRole("button", { name: "Approve and publish" }).click();
    await expect(college.page.getByText("Published", { exact: true }).first()).toBeVisible();

    const firstStudent = await newLoggedInPage(browser, FIRST_STUDENT_EMAIL);
    firstStudentContext = firstStudent.context;
    await firstStudent.page.goto(`/student/events/${eventId}`);
    await firstStudent.page.getByRole("button", { name: "Register for this event" }).click();
    await expect(firstStudent.page.getByText("You are registered.")).toBeVisible();

    const secondStudent = await newLoggedInPage(browser, SECOND_STUDENT_EMAIL);
    secondStudentContext = secondStudent.context;
    await secondStudent.page.goto(`/student/events/${eventId}`);
    await expect(
      secondStudent.page.getByText("This event has reached capacity.", { exact: false }),
    ).toBeVisible();
    await secondStudent.page.getByRole("button", { name: "Join waitlist" }).click();
    await expect(secondStudent.page.getByText("You are on the waitlist.")).toBeVisible();
    await expect(secondStudent.page.getByText("Waitlisted", { exact: true }).first()).toBeVisible();

    await secondStudent.page.goto("/student/registrations");
    await expect(
      secondStudent.page.getByRole("heading", { name: /registrations, past and upcoming/i }),
    ).toBeVisible();
    await expect(secondStudent.page.getByText("Waitlisted", { exact: true }).first()).toBeVisible();
    await expect(secondStudent.page.getByText(title, { exact: true }).first()).toBeVisible();

    await firstStudent.page.goto(`/student/events/${eventId}`);
    await firstStudent.page.getByRole("button", { name: "Cancel registration" }).click();
    await expect(
      firstStudent.page.getByText("Your previous registration was cancelled."),
    ).toBeVisible();

    await secondStudent.page.goto(`/student/events/${eventId}`);
    await expect(secondStudent.page.getByText("You are registered.")).toBeVisible();
    await expect(secondStudent.page.getByText("Confirmed", { exact: true }).first()).toBeVisible();

    await secondStudent.page.goto("/student/notifications");
    await expect(secondStudent.page.getByText("A place opened up", { exact: true })).toBeVisible();
    await expect(secondStudent.page.getByText(title, { exact: false }).first()).toBeVisible();
  } finally {
    await firstStudentContext?.close();
    await secondStudentContext?.close();
    await collegeContext?.close();
    await clubContext?.close();
    if (eventId) {
      await cleanupEvent(eventId, title);
    }
  }
});
