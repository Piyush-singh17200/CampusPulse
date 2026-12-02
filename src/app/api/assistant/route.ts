import { z } from "zod";

import { formatDateTime } from "@/lib/format";
import { RATE_LIMITS, enforceRateLimit } from "@/server/auth/rate-limit";
import { getCurrentUser } from "@/server/auth/session";
import { prisma } from "@/server/db/client";
import { getClientIp } from "@/server/auth/request-context";
import { headers } from "next/headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  message: z.string().trim().min(1).max(600),
});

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
      { error: "Please enter a question up to 600 characters." },
      { status: 400 },
    );
  }

  const q = parsed.data.message.toLowerCase();
  const now = new Date();

  const [unreadMessages, upcomingEvents, myRegistrations] = await Promise.all([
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
  ]);

  const links: Array<{ label: string; href: string }> = [];
  let reply = "";

  if (
    q.includes("message") ||
    q.includes("inbox") ||
    q.includes("unread") ||
    q.includes("notice")
  ) {
    const base =
      user.role === "SUPER_ADMIN"
        ? "/platform/messages"
        : user.role === "COLLEGE_ADMIN"
          ? "/college/messages"
          : user.role === "CLUB_ADMIN"
            ? "/club/messages"
            : "/student/messages";
    reply =
      unreadMessages > 0
        ? `You have ${unreadMessages} unread message${unreadMessages === 1 ? "" : "s"} in My Messages. Open your inbox to read, mark read, or reply inline.`
        : "Your My Messages inbox is all caught up with zero unread messages.";
    links.push({ label: "Open My Messages", href: base });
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
      reply = `You have ${myRegistrations.length} active registration${myRegistrations.length === 1 ? "" : "s"}: ${summary}.`;
    } else {
      reply =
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
      reply =
        "Use Mark Attendance in the sidebar to open the live QR camera scanner, enter manual codes, or toggle attendee check-in status.";
      links.push({ label: "Mark Attendance", href: "/club/attendance" });
    } else if (user.role === "COLLEGE_ADMIN") {
      reply =
        "Open Mark Attendance in the College Admin sidebar to select any published college event and scan student QR passes.";
      links.push({ label: "Mark Attendance", href: "/college/attendance" });
    } else {
      reply =
        "Open My Events and select your confirmed registration to view your event-bound QR pass for check-in.";
      links.push({ label: "My Events", href: "/student/registrations" });
    }
  } else if (q.includes("calendar") || q.includes("schedule") || q.includes("deadline")) {
    if (user.role === "STUDENT") {
      reply =
        "Your Calendar page offers Month, Agenda, and Upcoming views with overlap highlights and one-click .ics exports.";
      links.push({ label: "Open Calendar", href: "/student/calendar" });
    } else {
      const nextWithDeadline = upcomingEvents.find((e) => e.registrationDeadline);
      reply = nextWithDeadline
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
      reply = `Here are the next upcoming published events: ${list}.`;
    } else {
      reply = "There are no upcoming published events right now.";
    }
    if (user.role === "STUDENT") {
      links.push({ label: "Discover Events", href: "/student/discover" });
    } else if (user.role === "CLUB_ADMIN") {
      links.push({ label: "Club Events", href: "/club/events" });
    } else if (user.role === "COLLEGE_ADMIN") {
      links.push({ label: "College Events", href: "/college/events" });
    }
  } else {
    reply = `Hi ${user.name}! Ask me about upcoming events, your registrations, deadlines, attendance QR check-in, calendar exports, or unread messages (${unreadMessages} unread).`;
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
