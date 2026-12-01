import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = "CampusPulse!2026";
const COLLEGE_ADMIN_EMAIL = "northfield.admin@campuspulse.example";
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

async function cleanupWorkflow(input: { emails: string[]; clubNamePrefix: string }): Promise<void> {
  await withDatabase(async (client) => {
    await client.query("begin");
    try {
      const users = await client.query<{ id: string }>(
        "select id from users where email = any($1::text[])",
        [input.emails],
      );
      const userIds = users.rows.map((row) => row.id);
      const clubs = await client.query<{ id: string }>(
        `select id from clubs
         where "createdById" = any($1::uuid[]) or name ilike $2`,
        [userIds, `${input.clubNamePrefix}%`],
      );
      const clubIds = clubs.rows.map((row) => row.id);

      await client.query(
        `delete from notifications
         where "userId" = any($1::uuid[]) or body ilike $2 or title ilike $2`,
        [userIds, `%${input.clubNamePrefix}%`],
      );
      await client.query(
        `delete from audit_logs
         where "actorUserId" = any($1::uuid[]) or "entityId"::text = any($2::text[])`,
        [userIds, clubIds],
      );
      await client.query(
        `delete from club_memberships
         where "userId" = any($1::uuid[]) or "clubId" = any($2::uuid[])`,
        [userIds, clubIds],
      );
      await client.query("delete from clubs where id = any($1::uuid[])", [clubIds]);
      await client.query('delete from student_profiles where "userId" = any($1::uuid[])', [
        userIds,
      ]);
      await client.query('delete from auth_audit_events where "userId" = any($1::uuid[])', [
        userIds,
      ]);
      await client.query('delete from password_reset_tokens where "userId" = any($1::uuid[])', [
        userIds,
      ]);
      await client.query('delete from sessions where "userId" = any($1::uuid[])', [userIds]);
      await client.query('delete from accounts where "userId" = any($1::uuid[])', [userIds]);
      await client.query("delete from users where id = any($1::uuid[])", [userIds]);
      await client.query("delete from rate_limit_entries");
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/account");
  await expect(page.getByRole("heading", { name: /account & settings/i })).toBeVisible();
}

async function registerStudent(
  page: Page,
  input: { name: string; email: string; collegeLabel: string },
): Promise<void> {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(input.name);
  await page.getByLabel("Email address").fill(input.email);
  await page.getByLabel("College").selectOption({ label: input.collegeLabel });
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="confirmPassword"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Create student account" }).click();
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

test("club application rejection, resubmission, approval, roster roles, and student visibility", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  await clearDevelopmentRateLimits();

  const stamp = Date.now();
  const applicantEmail = `club.applicant.${stamp}@campuspulse.example`;
  const memberEmail = `club.member.${stamp}@campuspulse.example`;
  const applicantName = `Applicant ${stamp}`;
  const memberName = `Member ${stamp}`;
  const clubNamePrefix = `Workflow Club ${stamp}`;
  const rejectedName = `${clubNamePrefix} Draft`;
  const approvedName = `${clubNamePrefix} Approved`;
  const collegeLabel = "Northfield University (Demo) (Northfield)";

  let adminContext: BrowserContext | null = null;
  let applicantContext: BrowserContext | null = null;
  let memberContext: BrowserContext | null = null;

  try {
    const admin = await newLoggedInPage(browser, COLLEGE_ADMIN_EMAIL);
    adminContext = admin.context;
    const adminPage = admin.page;

    applicantContext = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 1000 },
    });
    const applicantPage = await applicantContext.newPage();
    await registerStudent(applicantPage, {
      name: applicantName,
      email: applicantEmail,
      collegeLabel,
    });

    // Student application.
    await applicantPage.goto("/student/clubs");
    await expect(
      applicantPage.getByRole("heading", { name: "Start something students want to join." }),
    ).toBeVisible();
    await applicantPage.getByLabel("Club name").fill(rejectedName);
    await applicantPage
      .getByLabel("What will the club do?")
      .fill("Weekly build sessions, peer learning, and a public demo day.");
    await applicantPage.getByRole("button", { name: "Submit club application" }).click();
    await expect(applicantPage.getByText(rejectedName, { exact: true }).first()).toBeVisible();
    await expect(
      applicantPage.getByText("Application in review", { exact: true }).first(),
    ).toBeVisible();

    // College administrator rejects with a required reason.
    await adminPage.goto("/college/approvals");
    const pendingClub = adminPage
      .locator("li")
      .filter({ has: adminPage.getByText(rejectedName, { exact: true }) });
    await expect(pendingClub).toBeVisible();
    await pendingClub
      .getByLabel("Rejection reason")
      .fill("Add a faculty advisor and describe the meeting cadence.");
    await pendingClub.getByRole("button", { name: "Reject club" }).click();
    await expect(adminPage.getByText(rejectedName, { exact: true })).toHaveCount(0);

    // Applicant sees the reason and can resubmit.
    await applicantPage.reload();
    await expect(
      applicantPage.getByText(/Add a faculty advisor and describe the meeting cadence\./),
    ).toBeVisible();
    await applicantPage.getByText("Revise and resubmit", { exact: true }).click();
    const resubmitForm = applicantPage
      .locator("li")
      .filter({ has: applicantPage.getByText(rejectedName, { exact: true }) })
      .locator("details");
    await resubmitForm.getByLabel("Club name").fill(approvedName);
    await resubmitForm
      .getByLabel("Description")
      .fill("Weekly build sessions with a faculty advisor and a public demo day.");
    await resubmitForm.getByRole("button", { name: "Resubmit for review" }).click();
    await expect(applicantPage.getByText(approvedName, { exact: true }).first()).toBeVisible();
    await expect(
      applicantPage.getByText("Application in review", { exact: true }).first(),
    ).toBeVisible();

    // Approved application promotes the applicant into the club workspace.
    await adminPage.reload();
    const resubmittedClub = adminPage
      .locator("li")
      .filter({ has: adminPage.getByText(approvedName, { exact: true }) });
    await expect(resubmittedClub).toBeVisible();
    await resubmittedClub.getByRole("button", { name: "Approve club" }).click();
    await expect(adminPage.getByText(approvedName, { exact: true })).toHaveCount(0);

    await applicantPage.goto("/club/members");
    await expect(
      applicantPage.getByRole("heading", { name: "A roster with clear responsibility." }),
    ).toBeVisible();
    await expect(applicantPage.getByText(approvedName, { exact: true }).first()).toBeVisible();
    await expect(applicantPage.getByText(applicantName, { exact: true }).first()).toBeVisible();

    memberContext = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 1000 },
    });
    const memberPage = await memberContext.newPage();
    await registerStudent(memberPage, {
      name: memberName,
      email: memberEmail,
      collegeLabel,
    });

    // A plain student cannot open the club workspace.
    await memberPage.goto("/club/members");
    await memberPage.waitForURL("**/student");
    await expect(memberPage).toHaveURL(/\/student$/);

    // Add the second student by email and verify student-side visibility.
    await applicantPage.getByLabel("Campus email").fill(memberEmail);
    await applicantPage.getByRole("button", { name: "Add member" }).click();
    await expect(applicantPage.getByText("Member added to the club roster.")).toBeVisible();
    await expect(applicantPage.getByText(memberName, { exact: true }).first()).toBeVisible();

    await memberPage.goto("/student/clubs");
    await expect(memberPage.getByRole("heading", { name: /clubs you belong to/i })).toBeVisible();
    await expect(memberPage.getByText(approvedName, { exact: true }).first()).toBeVisible();
    await expect(memberPage.getByText("Member", { exact: true }).first()).toBeVisible();

    await memberPage.goto("/student/notifications");
    await expect(memberPage.getByText("Added to a club", { exact: true })).toBeVisible();

    // Promote the member to officer, then verify the club workspace opens.
    const memberRow = applicantPage
      .locator("li")
      .filter({ has: applicantPage.getByText(memberName, { exact: true }) });
    await memberRow.getByLabel("Club role").selectOption("OFFICER");
    await memberRow.getByRole("button", { name: "Update role" }).click();
    await expect(applicantPage.getByText("Club membership updated.")).toBeVisible();
    await expect(memberRow.getByText("Officer", { exact: true }).first()).toBeVisible();

    await memberPage.goto("/club/members");
    await expect(
      memberPage.getByRole("heading", { name: "A roster with clear responsibility." }),
    ).toBeVisible();
    await expect(memberPage.getByText(memberName, { exact: true }).first()).toBeVisible();
    await expect(memberPage.getByText("Officer", { exact: true }).first()).toBeVisible();

    // Duplicate and cross-tenant roster attempts are rejected server-side.
    await applicantPage.getByLabel("Campus email").fill(memberEmail);
    await applicantPage.getByRole("button", { name: "Add member" }).click();
    await expect(applicantPage.getByText(/already a member of this club/i)).toBeVisible();

    await memberPage.goto("/college/approvals");
    await memberPage.waitForURL("**/club");
    await expect(memberPage).toHaveURL(/\/club$/);
  } finally {
    await applicantContext?.close();
    await memberContext?.close();
    await adminContext?.close();
    await cleanupWorkflow({
      emails: [applicantEmail, memberEmail],
      clubNamePrefix,
    });
  }
});
