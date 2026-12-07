import { headers } from "next/headers";
import { z } from "zod";

import { env } from "@/config/env";
import { formatDateTime } from "@/lib/format";
import { RATE_LIMITS, enforceRateLimit } from "@/server/auth/rate-limit";
import { getClientIp } from "@/server/auth/request-context";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const historyMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 4000)),
});

const querySchema = z.object({
  message: z.string().trim().min(1).max(1200),
  history: z.array(historyMessageSchema).max(12).optional(),
});

async function callGroqModel(input: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userMessage: string;
}): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify({
        model: input.model,
        temperature: 0.6,
        max_tokens: 1500,
        messages: [
          { role: "system", content: input.systemPrompt },
          ...input.history,
          { role: "user", content: input.userMessage },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const text = payload.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const CAMPUSPULSE_KNOWLEDGE_BASE = `
CampusPulse Website & Portal Guide:
- Overview: Multi-tenant campus event discovery, club publishing, college moderation, QR attendance, and analytics platform (live at https://campus-pulse-egdi.vercel.app). Each college is isolated by collegeId.
- Auth & Account Recovery:
  * Sign in (/login): Supports Email + Password (with role selector) and Google OAuth.
  * Sign up (/register) & Onboarding (/onboarding): Create a student/campus account.
  * Password / ID Recovery (/forgot-password and /reset-password): Enter your campus email on /forgot-password to request a password reset, or contact your College Admin if your account is disabled/needs email verification.
  * Account Profile & Password Change (/account or /student/profile): Manage your profile and account settings while signed in.
- Student Portal (/student):
  * Overview (/student): Upcoming registered events, saved events, and quick campus summary.
  * Discover Events (/student/discover): Search and filter published events from active clubs in the student's college by keyword, category, and date range. Draft/pending events are hidden.
  * Event Details & Registration (/student/events/[eventId]): View venue, timing, capacity, eligibility, conflict warnings, save/bookmark, 1-click Register, or Cancel registration.
  * My Events / Registrations (/student/registrations): View confirmed/waitlisted registrations and open the event-bound QR attendance pass (/student/registrations/[id]/attendance). QR passes open 2 hours before start and close 2 hours after end.
  * Calendar (/student/calendar): Month, Agenda, and Upcoming views with schedule conflict highlights and 1-click Google Calendar / .ics download (/api/calendar/events/[id], /api/calendar/registered, /api/calendar/saved).
  * Saved (/student/saved), Clubs (/student/clubs), Feedback (/student/feedback), Messages (/student/messages), Notifications (/student/notifications), Profile (/student/profile).
- Club Admin Portal (/club):
  * Scoped to clubs where the user has an active PRESIDENT or officer membership.
  * Create Event (/club/events/create): Draft events, upload posters (stored in private S3), and run Tesseract OCR to auto-extract title, date, venue, and description into editable fields before submitting for college approval.
  * Event Lifecycle: DRAFT -> PENDING_APPROVAL -> PUBLISHED -> COMPLETED (rejected events return to DRAFT/REJECTED with reason; pending/published can be CANCELLED).
  * Attendance (/club/attendance): Scan student QR passes using the live camera scanner or manual code fallback, view Registered/Present/Pending counts, and export attendance CSV.
  * Registrations (/club/registrations), Members (/club/members), Feedback (/club/feedback), Analytics (/club/analytics + CSV export), Messages (/club/messages), Club Settings (/club/settings).
- College Admin Portal (/college):
  * Approvals (/college/approvals): Review pending club event submissions and new club applications; rejections require a written reason and all decisions are recorded in Audit Logs.
  * Duplicate Detection: Advisory duplicate event suggestions (comparing title, date, venue, club) appear in Approvals for human review.
  * Events (/college/events), Attendance (/college/attendance), Clubs (/college/clubs), Users (/college/users), Student Controls (/college/student-controls), Feedback moderation (/college/feedback), Analytics (/college/analytics + CSV export), Audit Logs (/college/audit-logs), Messages (/college/messages), Settings (/college/settings).
- Platform Super Admin Portal (/platform):
  * Cross-tenant governance across all colleges: Colleges (/platform/colleges), Admins (/platform/admins), Clubs (/platform/clubs), Students (/platform/students), Users (/platform/users), Platform Analytics (/platform/analytics + CSV export), Global Audit Logs (/platform/audit-logs), Messages (/platform/messages), Settings (/platform/settings).
- Voice & Audio: The CampusPulse AI Assistant widget supports live microphone voice input (powered by Groq Whisper transcription) and text-to-speech aloud (via the speaker icon in the top-right header of the assistant window).
- Website Troubleshooting, Error & Crash Guide:
  * Unauthorized or Wrong Workspace (/unauthorized or /auth/redirect): Each account is strictly scoped by User.role (STUDENT, CLUB_ADMIN, COLLEGE_ADMIN, SUPER_ADMIN). Make sure you select the matching role on /login; /auth/redirect automatically routes you to your own portal.
  * Account Disabled (/account-disabled): Account status is SUSPENDED or DISABLED; contact your College Admin or Platform Admin to reactivate it.
  * Google OAuth Sign-In Issues: Google sign-in enforces college domain / existing-account linking rules. If Google sign-in is blocked for your email, sign in with Email + Password or contact your College Admin.
  * Event Not Showing in Student Discover (/student/discover): Only PUBLISHED events from ACTIVE clubs in the student's collegeId are shown. Events in DRAFT, PENDING_APPROVAL, REJECTED, or CANCELLED stay hidden until approved and published.
  * Registration / Capacity / Conflict Errors: Registrations use an ACID row lock to prevent overbooking. Registration fails if capacity is full, registrationDeadline has passed, or the student already registered. Overlapping events trigger a schedule conflict warning.
  * QR Pass Not Scanning or Closed (/student/registrations/[id]/attendance & /club/attendance): QR passes only open 2 hours before start and close 2 hours after end. Camera scanning requires HTTPS + browser camera permission; if camera fails, use the manual code input on /club/attendance. Repeat scans are rejected (single-use).
  * Poster Upload / OCR Failures (/club/events/create): Posters upload to private S3 (/api/posters/[posterId]). If Tesseract OCR times out or misses a field (PosterOcrStatus FAILED/AMBIGUOUS), edit the event fields manually and submit normally.
  * Rate Limits (HTTP 429) or Server Health (/api/health): PostgreSQL-backed rate limits protect login, registration, and assistant endpoints—wait ~60 seconds and retry. Live DB health is checked at /api/health.
`.trim();

async function queryGroqAssistant(input: {
  apiKey: string;
  userMessage: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  contextSummary: string;
}): Promise<string | null> {
  const systemPrompt =
    "You are the CampusPulse AI Assistant, a knowledgeable, helpful conversational assistant built into CampusPulse for students, club admins, college admins, and platform admins.\n" +
    "- Answer ANY question the user asks — whether it is about CampusPulse website workflows, registrations, QR passes, calendar exports, OCR poster uploads, approvals, audit logs, OR general topics (coding, academics, hackathons, writing, math, career advice).\n" +
    "- STRICT ACCURACY: Only mention CampusPulse routes, buttons, and features listed in the CampusPulse Website & Portal Guide or Live Context below. Never invent non-existent features (CampusPulse does NOT have a 'Forgot ID?' link, recovery phone numbers, secondary emails, or generic support@yourcollege.edu addresses — students sign in with their registered email or Google at https://campus-pulse-egdi.vercel.app/login and reset passwords at /forgot-password).\n" +
    "- Tailor your navigation guidance to the user's current role.\n" +
    "- PLAIN TEXT FORMAT: The chat bubble renders plain text, NOT Markdown. Do NOT use #, ###, **, *, backticks, or | tables. Use short paragraphs, numbered steps (1. 2. 3.), or simple '- ' lines so it reads cleanly on screen and in speech synthesis.\n\n" +
    `${CAMPUSPULSE_KNOWLEDGE_BASE}\n\n` +
    `Live CampusPulse Context:\n${input.contextSummary}`;

  for (const model of ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"]) {
    const result = await callGroqModel({
      apiKey: input.apiKey,
      model,
      systemPrompt,
      history: input.history,
      userMessage: input.userMessage,
    });
    if (result) {
      return result;
    }
  }

  return null;
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return Response.json({ error: "Authentication required" }, { status: 401 });
  }

  const hdrs = await headers();
  const ip = getClientIp(hdrs);
  await enforceRateLimit(RATE_LIMITS.registrationWriteUser, `${user.id}:${ip}`);

  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = querySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return Response.json(
      { error: "Please enter a question up to 1200 characters." },
      { status: 400 },
    );
  }

  const q = parsed.data.message.toLowerCase();
  const now = new Date();
  const dbStart = Date.now();

  const [
    unreadMessages,
    upcomingEvents,
    myRegistrations,
    savedEventsCount,
    clubMemberships,
    collegeCounts,
    platformCounts,
    failedOcrCount,
    recentAuditActions,
  ] = await Promise.all([
    prisma.portalMessage.count({ where: { recipientId: user.id, readAt: null } }),
    user.collegeId
      ? prisma.event.findMany({
          where: {
            collegeId: user.collegeId,
            status: "PUBLISHED",
            deletedAt: null,
            startsAt: { gte: now },
          },
          orderBy: { startsAt: "asc" },
          take: 5,
          select: {
            id: true,
            title: true,
            startsAt: true,
            venueName: true,
            registrationDeadline: true,
            club: { select: { name: true } },
          },
        })
      : prisma.event.findMany({
          where: { status: "PUBLISHED", deletedAt: null, startsAt: { gte: now } },
          orderBy: { startsAt: "asc" },
          take: 5,
          select: {
            id: true,
            title: true,
            startsAt: true,
            venueName: true,
            registrationDeadline: true,
            club: { select: { name: true } },
          },
        }),
    user.role === "STUDENT" && user.collegeId
      ? prisma.eventRegistration.findMany({
          where: {
            collegeId: user.collegeId,
            studentProfile: { userId: user.id },
            status: { in: ["CONFIRMED", "WAITLISTED"] },
          },
          orderBy: { event: { startsAt: "asc" } },
          take: 5,
          select: {
            status: true,
            event: { select: { id: true, title: true, startsAt: true, venueName: true } },
          },
        })
      : Promise.resolve([]),
    user.role === "STUDENT" && user.collegeId
      ? prisma.savedEvent.count({
          where: { collegeId: user.collegeId, studentProfile: { userId: user.id } },
        })
      : Promise.resolve(0),
    user.role === "CLUB_ADMIN" && user.collegeId
      ? prisma.clubMembership.findMany({
          where: { collegeId: user.collegeId, userId: user.id, status: "ACTIVE" },
          select: {
            club: { select: { name: true, status: true, _count: { select: { events: true } } } },
          },
        })
      : Promise.resolve([]),
    user.role === "COLLEGE_ADMIN" && user.collegeId
      ? Promise.all([
          prisma.event.count({
            where: { collegeId: user.collegeId, status: "PENDING_APPROVAL", deletedAt: null },
          }),
          prisma.club.count({
            where: { collegeId: user.collegeId, status: "PENDING", deletedAt: null },
          }),
          prisma.eventDuplicate.count({
            where: { collegeId: user.collegeId, status: "PENDING" },
          }),
        ])
      : Promise.resolve([0, 0, 0] as [number, number, number]),
    user.role === "SUPER_ADMIN"
      ? Promise.all([
          prisma.college.count({ where: { status: "ACTIVE", deletedAt: null } }),
          prisma.event.count({ where: { status: "PUBLISHED", deletedAt: null } }),
        ])
      : Promise.resolve([0, 0] as [number, number]),
    user.role !== "STUDENT"
      ? prisma.eventPoster.count({
          where: {
            ...(user.collegeId ? { collegeId: user.collegeId } : {}),
            ocrStatus: "FAILED",
          },
        })
      : Promise.resolve(0),
    user.role === "COLLEGE_ADMIN" || user.role === "SUPER_ADMIN"
      ? prisma.auditLog.findMany({
          where:
            user.role === "COLLEGE_ADMIN" && user.collegeId ? { collegeId: user.collegeId } : {},
          orderBy: { createdAt: "desc" },
          take: 3,
          select: { action: true, entityType: true, createdAt: true },
        })
      : Promise.resolve([]),
  ]);
  const dbLatencyMs = Date.now() - dbStart;

  const links: Array<{ label: string; href: string }> = [];
  let fallbackReply = "";

  const messagesHref =
    user.role === "SUPER_ADMIN"
      ? "/platform/messages"
      : user.role === "COLLEGE_ADMIN"
        ? "/college/messages"
        : user.role === "CLUB_ADMIN"
          ? "/club/messages"
          : "/student/messages";

  if (
    q.includes("message") ||
    q.includes("inbox") ||
    q.includes("unread") ||
    q.includes("notice")
  ) {
    fallbackReply =
      unreadMessages > 0
        ? `You have ${unreadMessages} unread message${unreadMessages === 1 ? "" : "s"} in My Messages. Open your inbox to read, mark read, or reply inline.`
        : "Your My Messages inbox is all caught up with zero unread messages.";
    links.push({ label: "Open My Messages", href: messagesHref });
  } else if (
    q.includes("password") ||
    q.includes("forgot") ||
    q.includes("reset") ||
    q.includes("recover")
  ) {
    fallbackReply =
      "To reset or recover your CampusPulse password, go to /forgot-password and enter your campus email, or visit /account while signed in. If you cannot access your email, contact your College Admin.";
    links.push({ label: "Forgot Password", href: "/forgot-password" });
    links.push({ label: "Account Settings", href: "/account" });
  } else if (
    (q.includes("my ") || q.includes("registered") || q.includes("pass") || q.includes("ticket")) &&
    user.role === "STUDENT"
  ) {
    if (myRegistrations.length) {
      const summary = myRegistrations
        .map(
          (r) =>
            `${r.event.title} (${r.status.toLowerCase()}, ${formatDateTime(r.event.startsAt)})`,
        )
        .join("; ");
      fallbackReply = `You have ${myRegistrations.length} active registration${myRegistrations.length === 1 ? "" : "s"}: ${summary}.`;
    } else {
      fallbackReply =
        "You do not have any active event registrations yet. Browse upcoming events to register.";
    }
    links.push({ label: "My Events", href: "/student/registrations" });
    links.push({ label: "Discover Events", href: "/student/discover" });
  } else if (
    q.includes("attendance") ||
    q.includes("qr") ||
    q.includes("camera") ||
    q.includes("check-in")
  ) {
    if (user.role === "CLUB_ADMIN") {
      fallbackReply =
        "Use Mark Attendance in the sidebar to open the live QR camera scanner, enter manual codes, or toggle attendee check-in status.";
      links.push({ label: "Mark Attendance", href: "/club/attendance" });
    } else if (user.role === "COLLEGE_ADMIN") {
      fallbackReply =
        "Open Mark Attendance in the College Admin sidebar to select any published college event and scan student QR passes.";
      links.push({ label: "Mark Attendance", href: "/college/attendance" });
    } else {
      fallbackReply =
        "Open My Events and select your confirmed registration to view your event-bound QR pass for check-in.";
      links.push({ label: "My Events", href: "/student/registrations" });
    }
  } else if (q.includes("calendar") || q.includes("schedule") || q.includes("deadline")) {
    if (user.role === "STUDENT") {
      fallbackReply =
        "Your Calendar page offers Month, Agenda, and Upcoming views with overlap highlights and Google Calendar / .ics exports.";
      links.push({ label: "Open Calendar", href: "/student/calendar" });
    } else {
      const nextWithDeadline = upcomingEvents.find((e) => e.registrationDeadline);
      fallbackReply = nextWithDeadline
        ? `Next registration deadline is for ${nextWithDeadline.title} on ${formatDateTime(nextWithDeadline.registrationDeadline!)}.`
        : "No upcoming registration deadlines are currently scheduled.";
    }
  } else if (q.includes("event") || q.includes("upcoming") || q.includes("club")) {
    if (upcomingEvents.length) {
      const list = upcomingEvents
        .slice(0, 3)
        .map(
          (e) => `${e.title} by ${e.club.name} on ${formatDateTime(e.startsAt)} at ${e.venueName}`,
        )
        .join("; ");
      fallbackReply = `Here are the next upcoming published events: ${list}.`;
    } else {
      fallbackReply = "There are no upcoming published events right now.";
    }
    if (user.role === "STUDENT") {
      links.push({ label: "Discover Events", href: "/student/discover" });
    } else if (user.role === "CLUB_ADMIN") {
      links.push({ label: "Club Events", href: "/club/events" });
    } else if (user.role === "COLLEGE_ADMIN") {
      links.push({ label: "College Events", href: "/college/events" });
    }
  } else if (
    q.includes("what can you do") ||
    q.includes("what you can do") ||
    q.includes("help") ||
    q.includes("capabilit")
  ) {
    fallbackReply = `I can help you check upcoming events (${upcomingEvents.length} scheduled), review unread messages (${unreadMessages} unread), navigate to attendance/approvals/calendar, and answer general questions once GROQ_API_KEY is enabled in this environment.`;
  } else if (
    q === "hi" ||
    q === "hello" ||
    q === "hey" ||
    q.startsWith("hi ") ||
    q.startsWith("hello ")
  ) {
    fallbackReply = `Hello ${user.name}! You currently have ${unreadMessages} unread message${unreadMessages === 1 ? "" : "s"} and ${upcomingEvents.length} upcoming published event${upcomingEvents.length === 1 ? "" : "s"}. How can I help today?`;
  } else {
    fallbackReply = `Hi ${user.name}! Ask me about upcoming events (${upcomingEvents.length}), your messages (${unreadMessages} unread), attendance check-in, or calendar exports.`;
  }

  const groqApiKey = process.env.GROQ_API_KEY?.trim() || env.GROQ_API_KEY?.trim();
  let reply = fallbackReply;

  if (groqApiKey) {
    const contextLines = [
      `User: ${user.name} (role: ${user.role})`,
      `Unread messages in My Messages: ${unreadMessages} (URL: ${messagesHref})`,
      `Upcoming published events (${upcomingEvents.length}): ${
        upcomingEvents.length
          ? upcomingEvents
              .map(
                (e) =>
                  `${e.title} by ${e.club.name} on ${formatDateTime(e.startsAt)} at ${e.venueName}${e.registrationDeadline ? ` (deadline ${formatDateTime(e.registrationDeadline)})` : ""}`,
              )
              .join(" | ")
          : "none"
      }`,
      user.role === "STUDENT"
        ? `Student active registrations (${myRegistrations.length}): ${
            myRegistrations.length
              ? myRegistrations
                  .map(
                    (r) => `${r.event.title} [${r.status}] on ${formatDateTime(r.event.startsAt)}`,
                  )
                  .join(" | ")
              : "none"
          } | Saved events count: ${savedEventsCount}`
        : "",
      user.role === "CLUB_ADMIN"
        ? `Managed clubs (${clubMemberships.length}): ${
            clubMemberships.length
              ? clubMemberships
                  .map((m) => `${m.club.name} [${m.club.status}, ${m.club._count.events} events]`)
                  .join(" | ")
              : "none"
          }`
        : "",
      user.role === "COLLEGE_ADMIN"
        ? `College moderation queue: ${collegeCounts[0]} pending event approvals, ${collegeCounts[1]} pending club applications, ${collegeCounts[2]} pending duplicate suggestions`
        : "",
      user.role === "SUPER_ADMIN"
        ? `Platform totals: ${platformCounts[0]} active colleges, ${platformCounts[1]} published events`
        : "",
      `Live Website Health: Database connected (query latency ${dbLatencyMs}ms), Poster S3 storage ${Boolean(process.env.S3_BUCKET || env.S3_BUCKET) ? "configured" : "not configured"}, Groq AI active`,
      user.role !== "STUDENT" ? `Failed poster OCR jobs in scope: ${failedOcrCount}` : "",
      recentAuditActions.length
        ? `Recent audit actions: ${recentAuditActions.map((a) => `${a.action} on ${a.entityType} (${formatDateTime(a.createdAt)})`).join(" | ")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const groqReply = await queryGroqAssistant({
      apiKey: groqApiKey,
      userMessage: parsed.data.message,
      history: parsed.data.history ?? [],
      contextSummary: contextLines,
    });
    if (groqReply) {
      reply = groqReply;
    }
  }

  return Response.json(
    {
      reply,
      links,
      suggestions: [
        "What are the upcoming events?",
        user.role === "STUDENT" ? "Show my registrations" : "Where do I mark attendance?",
        "Check unread messages",
      ],
    },
    { status: 200 },
  );
}
