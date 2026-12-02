import { beforeEach, describe, expect, it } from "vitest";

import { loadActorContext } from "@/server/auth/actor";
import { prisma } from "@/server/db/client";
import { ActorNotAuthorizedError, InvalidInputError } from "@/server/errors";
import {
  getPlatformCollegeAdminsOverview,
  getPlatformClubsOverview,
  getPlatformStudentsOverview,
  sendPlatformDirectNotification,
} from "@/services/platform-oversight";
import { resetDatabase } from "@tests/helpers/db";
import { createClub, createCollege, createStudent, createUser } from "@tests/helpers/factories";

describe("platform oversight & direct messaging", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("loads students, clubs, and college admins across tenants for SUPER_ADMIN only", async () => {
    const superAdmin = await createUser({ role: "SUPER_ADMIN", collegeId: null });
    const collegeA = await createCollege({ name: "Alpha College", primaryDomain: "alpha.edu" });
    const collegeB = await createCollege({ name: "Beta College", primaryDomain: "beta.edu" });
    const adminA = await createUser({
      role: "COLLEGE_ADMIN",
      collegeId: collegeA.id,
      name: "Dean Alpha",
    });
    const studentA = await createStudent(collegeA.id, { name: "Student Alpha" });
    const studentB = await createStudent(collegeB.id, { name: "Student Beta" });
    await createClub({ collegeId: collegeA.id, createdById: adminA.id, name: "Robotics Alpha" });

    const superActor = (await loadActorContext(superAdmin.id))!;
    const collegeActor = (await loadActorContext(adminA.id))!;

    const students = await getPlatformStudentsOverview(superActor);
    expect(students.students.map((s) => s.id)).toEqual(
      expect.arrayContaining([studentA.user.id, studentB.user.id]),
    );

    const clubs = await getPlatformClubsOverview(superActor);
    expect(clubs.clubs).toHaveLength(1);
    expect(clubs.clubs[0]?.name).toBe("Robotics Alpha");

    const admins = await getPlatformCollegeAdminsOverview(superActor);
    expect(admins.admins.map((a) => a.id)).toContain(adminA.id);

    await expect(getPlatformStudentsOverview(collegeActor)).rejects.toThrow(
      ActorNotAuthorizedError,
    );
  });

  it("persists direct notifications and audit logs for student, club, and college admin scopes", async () => {
    const superAdmin = await createUser({ role: "SUPER_ADMIN", collegeId: null });
    const collegeA = await createCollege({ name: "Alpha College", primaryDomain: "alpha.edu" });
    const collegeB = await createCollege({ name: "Beta College", primaryDomain: "beta.edu" });

    const adminA = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeA.id });
    const adminB = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeB.id });
    const clubLeadA = await createUser({ role: "CLUB_ADMIN", collegeId: collegeA.id });
    const clubA = await createClub({ collegeId: collegeA.id, createdById: clubLeadA.id });
    await prisma.clubMembership.create({
      data: {
        clubId: clubA.id,
        collegeId: collegeA.id,
        userId: clubLeadA.id,
        role: "PRESIDENT",
      },
    });
    const studentA = await createStudent(collegeA.id);
    const studentB = await createStudent(collegeB.id);

    const superActor = (await loadActorContext(superAdmin.id))!;

    const studentRes = await sendPlatformDirectNotification(superActor, {
      targetType: "STUDENT_COLLEGE",
      targetCollegeId: collegeA.id,
      title: "Alpha Campus Maintenance",
      body: "Scheduled window tonight.",
    });
    expect(studentRes.sentCount).toBe(1);

    const clubRes = await sendPlatformDirectNotification(superActor, {
      targetType: "CLUB_ONE",
      targetClubId: clubA.id,
      title: "Club Compliance Reminder",
      body: "Update your roster.",
    });
    expect(clubRes.sentCount).toBe(1);

    const adminRes = await sendPlatformDirectNotification(superActor, {
      targetType: "ADMIN_ALL",
      title: "Platform Governance Notice",
      body: "Review pending approvals.",
    });
    expect(adminRes.sentCount).toBe(2);

    expect(
      await prisma.notification.count({ where: { userId: studentA.user.id, type: "SYSTEM" } }),
    ).toBe(1);
    expect(
      await prisma.notification.count({ where: { userId: studentB.user.id, type: "SYSTEM" } }),
    ).toBe(0);
    expect(
      await prisma.notification.count({ where: { userId: clubLeadA.id, type: "SYSTEM" } }),
    ).toBe(1);
    expect(
      await prisma.notification.count({
        where: { userId: { in: [adminA.id, adminB.id] }, type: "SYSTEM" },
      }),
    ).toBe(2);

    await expect(
      sendPlatformDirectNotification(superActor, {
        targetType: "STUDENT_ONE",
        title: "Missing target",
        body: "Should fail.",
      }),
    ).rejects.toThrow(InvalidInputError);
  });
});
