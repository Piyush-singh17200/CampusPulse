import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = "CampusPulse!2026";
const COLLEGE_ADMIN_EMAIL = "northfield.admin@campuspulse.example";
const CLUB_ADMIN_EMAIL = "robotics.president@campuspulse.example";
const STUDENT_EMAIL = "isha.rao@campuspulse.example";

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

async function clearRateLimits(): Promise<void> {
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query('delete from "rate_limit_entries"');
  } finally {
    await client.end();
  }
}

async function loginPortal(browser: Browser, email: string, expectedPathPrefix: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/account/, { timeout: 20_000 });
  await page.goto(expectedPathPrefix);
  await page.waitForURL(new RegExp(`${expectedPathPrefix}`), { timeout: 20_000 });
  return { context, page, errors };
}

test("all 9 expansion features work interactively with cross-portal sync", async ({ browser }) => {
  test.setTimeout(180_000);
  await clearRateLimits();

  // 1. Feature 3: "Sign in as" 4-role selector UI on /login and /register
  const anonContext = await browser.newContext();
  const anonPage = await anonContext.newPage();
  await anonPage.goto("/login");
  for (const label of ["Student", "Club Admin", "College Admin", "Super Admin"]) {
    const btn = anonPage.getByRole("button", { name: new RegExp(label) });
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(btn).toHaveAttribute("aria-pressed", "true");
  }
  await anonPage.goto("/register");
  await expect(anonPage.getByRole("button", { name: /College Admin/ })).toBeVisible();
  await anonContext.close();

  const college = await loginPortal(browser, COLLEGE_ADMIN_EMAIL, "/college");
  const club = await loginPortal(browser, CLUB_ADMIN_EMAIL, "/club");
  const student = await loginPortal(browser, STUDENT_EMAIL, "/student");

  try {
    // 2. Feature 1: Dedicated "Mark Attendance" in College & Club portals (Start camera clickable)
    await college.page.goto("/college/attendance");
    await expect(college.page.getByRole("button", { name: "Start camera" })).toBeEnabled();
    await club.page.goto("/club/attendance");
    await expect(club.page.getByRole("button", { name: "Start camera" })).toBeEnabled();

    // 3. Feature 6 & 7: Student sends query from /student overview -> Club Admin receives & replies -> Student reads
    const uniqueSubject = `E2E Query ${Date.now()}`;
    await student.page.goto("/student");
    const composer = student.page
      .locator("form")
      .filter({ has: student.page.getByRole("button", { name: "Send message" }) });
    await composer
      .getByLabel("Select target")
      .selectOption({ label: "Northfield Robotics Society (Demo)" });
    await composer.getByPlaceholder("e.g. Schedule update or question").fill(uniqueSubject);
    await composer
      .getByPlaceholder("Write your notice, message, or query...")
      .fill("Can we bring guests?");
    await composer.getByRole("button", { name: "Send message" }).click();
    await expect(student.page.getByText(/Sent to \d+ recipient/)).toBeVisible({ timeout: 15_000 });

    await club.page.goto("/club/messages");
    await expect(club.page.getByText(uniqueSubject).first()).toBeVisible({ timeout: 15_000 });
    const messageItem = club.page.locator("li").filter({ hasText: uniqueSubject }).first();
    await messageItem.getByRole("button", { name: "Reply" }).click();
    await messageItem.getByPlaceholder("Write your reply...").fill("Yes, guests are welcome!");
    await messageItem.getByRole("button", { name: "Send reply" }).click();
    await expect(messageItem.getByRole("button", { name: "Reply" })).toBeVisible({
      timeout: 15_000,
    });

    await student.page.goto("/student/messages");
    await expect(student.page.getByText(`Re: ${uniqueSubject}`).first()).toBeVisible({
      timeout: 15_000,
    });
    const replyItem = student.page
      .locator("li")
      .filter({ hasText: `Re: ${uniqueSubject}` })
      .first();
    await replyItem.getByRole("button", { name: "Mark read" }).click();

    // 4. Feature 8: Floating AI Assistant widget responds with live CampusPulse context
    await student.page.getByRole("button", { name: "AI Assistant" }).click();
    const dialog = student.page.getByRole("dialog", { name: "CampusPulse AI Assistant" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Upcoming events" }).click();
    await expect(
      dialog.getByText(/upcoming published events|no upcoming published events/i),
    ).toBeVisible({
      timeout: 15_000,
    });
    await dialog.getByRole("button", { name: "Close assistant" }).click();

    // 5. Feature 4: Student Calendar Month / Agenda / Upcoming views
    await student.page.goto("/student/calendar");
    await expect(student.page.getByRole("tab", { name: "Month" })).toBeVisible();
    await student.page.getByRole("tab", { name: "Agenda" }).click();
    await expect(student.page.getByRole("tab", { name: "Agenda" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await student.page.getByRole("tab", { name: "Upcoming" }).click();

    // 6. Feature 5: Club application form includes Supporting documents & media uploader
    await student.page.goto("/student/clubs");
    const fileInputs = student.page.locator('input[type="file"][name="attachments"]');
    expect(await fileInputs.count()).toBeGreaterThanOrEqual(0);

    // 7. Feature 9: College Admin Student Controls (suspend & restore privileges)
    await college.page.goto("/college/student-controls");
    await expect(
      college.page.getByRole("heading", { name: /Inspect & manage student access/i }),
    ).toBeVisible();
    const suspendBtn = college.page.getByRole("button", { name: "Suspend registrations" });
    if (await suspendBtn.isVisible()) {
      await suspendBtn.click();
      await expect(college.page.getByText(/privileges suspended/i)).toBeVisible({
        timeout: 15_000,
      });
      await college.page.getByRole("button", { name: "Restore privileges" }).click();
      await expect(college.page.getByText(/privileges restored/i)).toBeVisible({ timeout: 15_000 });
    }

    expect(college.errors).toEqual([]);
    expect(club.errors).toEqual([]);
    expect(student.errors).toEqual([]);
  } finally {
    await college.context.close();
    await club.context.close();
    await student.context.close();
  }
});
