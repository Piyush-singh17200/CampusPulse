import { beforeEach, describe, expect, it } from "vitest";

import { loadActorContext } from "@/server/auth/actor";
import { prisma } from "@/server/db/client";
import { ActorNotAuthorizedError, TenantIsolationError } from "@/server/errors";
import {
  getMyMessagesInbox,
  markAllPortalMessagesRead,
  markPortalMessageRead,
  replyToPortalMessage,
  sendPortalMessage,
} from "@/services/portal-messages";
import { resetDatabase } from "@tests/helpers/db";
import { createClub, createCollege, createStudent, createUser } from "@tests/helpers/factories";

describe("portal messages & unified inbox", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("delivers student queries, inline replies, and respects tenant boundaries", async () => {
    const collegeA = await createCollege({ name: "Alpha", primaryDomain: "alpha.edu" });
    const collegeB = await createCollege({ name: "Beta", primaryDomain: "beta.edu" });
    const adminA = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeA.id });
    const clubLeadA = await createUser({ role: "CLUB_ADMIN", collegeId: collegeA.id });
    const clubA = await createClub({ collegeId: collegeA.id, createdById: clubLeadA.id });
    await prisma.clubMembership.create({
      data: { clubId: clubA.id, collegeId: collegeA.id, userId: clubLeadA.id, role: "PRESIDENT" },
    });
    const clubB = await createClub({
      collegeId: collegeB.id,
      createdById: (await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeB.id })).id,
    });
    const studentA = await createStudent(collegeA.id);

    const studentActor = (await loadActorContext(studentA.user.id))!;
    const clubActor = (await loadActorContext(clubLeadA.id))!;
    const adminActor = (await loadActorContext(adminA.id))!;

    // Student sends query to Club A
    const sent = await sendPortalMessage(studentActor, {
      scope: "CLUB_LEADS",
      targetId: clubA.id,
      category: "QUERY",
      subject: "Question about workshop",
      body: "Can first-year students join?",
    });
    expect(sent.sentCount).toBe(1);

    // Cross-college club target is rejected
    await expect(
      sendPortalMessage(studentActor, {
        scope: "CLUB_LEADS",
        targetId: clubB.id,
        category: "QUERY",
        subject: "Cross tenant",
        body: "Should fail.",
      }),
    ).rejects.toThrow(TenantIsolationError);

    // Club lead sees unread message and replies inline
    const clubInbox = await getMyMessagesInbox(clubActor);
    expect(clubInbox.unreadCount).toBe(1);
    const receivedId = clubInbox.received[0]!.id;

    await replyToPortalMessage(clubActor, {
      parentId: receivedId,
      body: "Yes, all students are welcome!",
    });

    const clubInboxAfterReply = await getMyMessagesInbox(clubActor);
    expect(clubInboxAfterReply.unreadCount).toBe(0);

    const studentInbox = await getMyMessagesInbox(studentActor);
    expect(studentInbox.unreadCount).toBe(1);
    expect(studentInbox.received[0]?.category).toBe("REPLY");

    await markPortalMessageRead(studentActor, studentInbox.received[0]!.id);
    expect((await getMyMessagesInbox(studentActor)).unreadCount).toBe(0);

    // College admin broadcasts to college students
    const broadcast = await sendPortalMessage(adminActor, {
      scope: "COLLEGE_STUDENTS",
      category: "NOTICE",
      subject: "Campus Notice",
      body: "Midterm schedule posted.",
    });
    expect(broadcast.sentCount).toBe(1);

    await markAllPortalMessagesRead(studentActor);
    expect((await getMyMessagesInbox(studentActor)).unreadCount).toBe(0);

    // Unauthorized role trying to send college-wide notice
    await expect(
      sendPortalMessage(studentActor, {
        scope: "COLLEGE_STUDENTS",
        category: "NOTICE",
        subject: "Spam",
        body: "Not allowed.",
      }),
    ).rejects.toThrow(ActorNotAuthorizedError);
  });
});
