import { beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/server/db/client";
import { ActorNotAuthorizedError, DomainError } from "@/server/errors";
import {
  addClubMember,
  decideClub,
  manageClubMember,
  resubmitClubApplication,
  submitClubApplication,
  updateClubProfile,
} from "@/services/clubs";
import { resetDatabase } from "@tests/helpers/db";
import {
  actorForUser,
  createCollege,
  createCollegeAdmin,
  createStudent,
  createUser,
} from "@tests/helpers/factories";

beforeEach(async () => {
  await resetDatabase();
});

async function expectDomainCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ code });
}

async function createApplicationFixture() {
  const college = await createCollege();
  const collegeAdmin = await createCollegeAdmin(college.id);
  const applicant = await createStudent(college.id);
  const applicantActor = await actorForUser(applicant.user.id);
  const adminActor = await actorForUser(collegeAdmin.id);

  const application = await submitClubApplication(applicantActor, {
    name: "Campus Robotics Collective",
    description: "Build and race small robots.",
  });

  return {
    college,
    collegeAdmin,
    adminActor,
    applicant,
    applicantActor,
    application,
  };
}

async function createApprovedClubFixture() {
  const fixture = await createApplicationFixture();
  await decideClub(fixture.adminActor, {
    clubId: fixture.application.id,
    decision: "APPROVE",
  });

  const presidentActor = await actorForUser(fixture.applicant.user.id);
  return { ...fixture, presidentActor };
}

describe("club application service", () => {
  it("creates a pending application and notifies the applicant and college admins", async () => {
    const { applicant, application, collegeAdmin } = await createApplicationFixture();

    expect(application.status).toBe("PENDING");
    expect(application.slug).toContain("campus-robotics");

    const stored = await prisma.club.findUniqueOrThrow({ where: { id: application.id } });
    expect(stored.createdById).toBe(applicant.user.id);
    expect(stored.collegeId).toBe(applicant.user.collegeId);

    const applicantNotification = await prisma.notification.findFirst({
      where: { userId: applicant.user.id, title: "Club application submitted" },
    });
    expect(applicantNotification?.actionUrl).toBe("/student/clubs");

    const adminNotification = await prisma.notification.findFirst({
      where: { userId: collegeAdmin.id, title: "New club application" },
    });
    expect(adminNotification?.actionUrl).toBe("/college/approvals");

    const audit = await prisma.auditLog.findFirst({
      where: {
        entityType: "Club",
        entityId: application.id,
        action: "CLUB_APPLICATION_SUBMITTED",
      },
    });
    expect(audit?.metadata).toMatchObject({ resubmission: false, status: "PENDING" });
  });

  it("prevents a second pending application from the same student", async () => {
    const { applicantActor } = await createApplicationFixture();

    await expectDomainCode(
      submitClubApplication(applicantActor, { name: "Another Club" }),
      "ALREADY_APPLIED",
    );
  });

  it("promotes the applicant and creates a president membership on approval", async () => {
    const { application, applicant, adminActor } = await createApplicationFixture();

    await decideClub(adminActor, { clubId: application.id, decision: "APPROVE" });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: applicant.user.id } });
    expect(user.role).toBe("CLUB_ADMIN");

    const membership = await prisma.clubMembership.findUniqueOrThrow({
      where: { clubId_userId: { clubId: application.id, userId: applicant.user.id } },
    });
    expect(membership.role).toBe("PRESIDENT");
    expect(membership.status).toBe("ACTIVE");

    const club = await prisma.club.findUniqueOrThrow({ where: { id: application.id } });
    expect(club.status).toBe("ACTIVE");
    expect(club.approvedAt).not.toBeNull();

    const notification = await prisma.notification.findFirst({
      where: { userId: applicant.user.id, title: "Club approved" },
    });
    expect(notification?.actionUrl).toBe("/club");
  });

  it("keeps the student role on rejection and carries the reason back", async () => {
    const { application, applicant, adminActor } = await createApplicationFixture();

    await decideClub(adminActor, {
      clubId: application.id,
      decision: "REJECT",
      reason: "Add a faculty advisor and resubmit.",
    });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: applicant.user.id } });
    expect(user.role).toBe("STUDENT");

    const club = await prisma.club.findUniqueOrThrow({ where: { id: application.id } });
    expect(club.status).toBe("REJECTED");
    expect(club.statusReason).toBe("Add a faculty advisor and resubmit.");

    const notification = await prisma.notification.findFirst({
      where: { userId: applicant.user.id, title: "Club application needs changes" },
    });
    expect(notification?.body).toContain("faculty advisor");
    expect(notification?.actionUrl).toBe("/student/clubs");
  });

  it("allows a rejected application to be revised and resubmitted", async () => {
    const { application, applicantActor, adminActor, collegeAdmin } =
      await createApplicationFixture();

    await decideClub(adminActor, {
      clubId: application.id,
      decision: "REJECT",
      reason: "More detail is needed.",
    });

    const resubmitted = await resubmitClubApplication(applicantActor, {
      clubId: application.id,
      name: "Campus Robotics and Automation",
      description: "Robotics, automation, and outreach workshops.",
    });

    expect(resubmitted.status).toBe("PENDING");
    expect(resubmitted.statusReason).toBeNull();
    expect(resubmitted.name).toBe("Campus Robotics and Automation");

    const notification = await prisma.notification.findFirst({
      where: { userId: collegeAdmin.id, title: "Club application resubmitted" },
    });
    expect(notification).not.toBeNull();
  });

  it("rejects approval by an administrator from another college", async () => {
    const { application } = await createApplicationFixture();
    const otherCollege = await createCollege();
    const otherAdmin = await createCollegeAdmin(otherCollege.id);
    const otherAdminActor = await actorForUser(otherAdmin.id);

    await expect(
      decideClub(otherAdminActor, { clubId: application.id, decision: "APPROVE" }),
    ).rejects.toBeInstanceOf(ActorNotAuthorizedError);
  });

  it("does not let another student resubmit someone else's application", async () => {
    const { application, adminActor, college } = await createApplicationFixture();
    const other = await createStudent(college.id);
    const otherActor = await actorForUser(other.user.id);

    await decideClub(adminActor, {
      clubId: application.id,
      decision: "REJECT",
      reason: "Needs changes.",
    });

    await expectDomainCode(
      resubmitClubApplication(otherActor, {
        clubId: application.id,
        name: "Stolen Club",
      }),
      "NOT_FOUND",
    );
  });
});

describe("club member management", () => {
  it("adds a same-college member by email and notifies them", async () => {
    const { application, college, presidentActor } = await createApprovedClubFixture();
    const member = await createStudent(college.id);

    const membership = await addClubMember(presidentActor, {
      clubId: application.id,
      email: member.user.email,
    });

    expect(membership.role).toBe("MEMBER");
    expect(membership.status).toBe("ACTIVE");
    expect(membership.joinedAt).not.toBeNull();

    const notification = await prisma.notification.findFirst({
      where: { userId: member.user.id, title: "Added to a club" },
    });
    expect(notification?.body).toContain("Campus Robotics Collective");

    await expectDomainCode(
      addClubMember(presidentActor, {
        clubId: application.id,
        email: member.user.email,
      }),
      "ALREADY_MEMBER",
    );
  });

  it("does not add an account from another college or a college administrator", async () => {
    const { application, college, presidentActor } = await createApprovedClubFixture();
    const otherCollege = await createCollege();
    const outsider = await createStudent(otherCollege.id);
    const admin = await createCollegeAdmin(college.id);

    await expectDomainCode(
      addClubMember(presidentActor, {
        clubId: application.id,
        email: outsider.user.email,
      }),
      "NOT_FOUND",
    );

    await expect(
      addClubMember(presidentActor, {
        clubId: application.id,
        email: admin.email,
      }),
    ).rejects.toBeInstanceOf(ActorNotAuthorizedError);
  });

  it("promotes a member to officer and updates the platform role", async () => {
    const { application, college, presidentActor } = await createApprovedClubFixture();
    const member = await createStudent(college.id);
    await addClubMember(presidentActor, {
      clubId: application.id,
      email: member.user.email,
    });

    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: member.user.id,
      operation: "SET_ROLE",
      role: "OFFICER",
    });

    const stored = await prisma.clubMembership.findUniqueOrThrow({
      where: { clubId_userId: { clubId: application.id, userId: member.user.id } },
    });
    expect(stored.role).toBe("OFFICER");

    const user = await prisma.user.findUniqueOrThrow({ where: { id: member.user.id } });
    expect(user.role).toBe("CLUB_ADMIN");

    const notification = await prisma.notification.findFirst({
      where: { userId: member.user.id, title: "Club role updated" },
    });
    expect(notification?.body).toContain("officer");
  });

  it("demotes a member back to student when no manager membership remains", async () => {
    const { application, college, presidentActor } = await createApprovedClubFixture();
    const member = await createStudent(college.id);
    await addClubMember(presidentActor, {
      clubId: application.id,
      email: member.user.email,
    });

    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: member.user.id,
      operation: "SET_ROLE",
      role: "OFFICER",
    });
    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: member.user.id,
      operation: "SET_ROLE",
      role: "MEMBER",
    });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: member.user.id } });
    expect(user.role).toBe("STUDENT");
  });

  it("suspends, restores, and removes a regular member", async () => {
    const { application, college, presidentActor } = await createApprovedClubFixture();
    const member = await createStudent(college.id);
    await addClubMember(presidentActor, {
      clubId: application.id,
      email: member.user.email,
    });

    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: member.user.id,
      operation: "SUSPEND",
    });

    let stored = await prisma.clubMembership.findUniqueOrThrow({
      where: { clubId_userId: { clubId: application.id, userId: member.user.id } },
    });
    expect(stored.status).toBe("SUSPENDED");

    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: member.user.id,
      operation: "RESTORE",
    });

    stored = await prisma.clubMembership.findUniqueOrThrow({
      where: { clubId_userId: { clubId: application.id, userId: member.user.id } },
    });
    expect(stored.status).toBe("ACTIVE");

    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: member.user.id,
      operation: "REMOVE",
    });

    stored = await prisma.clubMembership.findUniqueOrThrow({
      where: { clubId_userId: { clubId: application.id, userId: member.user.id } },
    });
    expect(stored.status).toBe("LEFT");

    const notification = await prisma.notification.findFirst({
      where: { userId: member.user.id, title: "Club membership removed" },
    });
    expect(notification).not.toBeNull();
  });

  it("prevents a member from changing their own membership", async () => {
    const { application, presidentActor, applicant } = await createApprovedClubFixture();

    await expectDomainCode(
      manageClubMember(presidentActor, {
        clubId: application.id,
        userId: applicant.user.id,
        operation: "REMOVE",
      }),
      "CONFLICT",
    );
  });

  it("prevents an officer from managing another manager", async () => {
    const { application, college, presidentActor, applicant } = await createApprovedClubFixture();
    const officer = await createStudent(college.id);
    await addClubMember(presidentActor, {
      clubId: application.id,
      email: officer.user.email,
    });
    await manageClubMember(presidentActor, {
      clubId: application.id,
      userId: officer.user.id,
      operation: "SET_ROLE",
      role: "OFFICER",
    });

    const officerActor = await actorForUser(officer.user.id);

    await expect(
      manageClubMember(officerActor, {
        clubId: application.id,
        userId: applicant.user.id,
        operation: "SUSPEND",
      }),
    ).rejects.toBeInstanceOf(ActorNotAuthorizedError);
  });

  it("does not let a manager from another club edit this roster", async () => {
    const { presidentActor } = await createApprovedClubFixture();
    const outsideCollege = await createCollege();
    const outsider = await createUser({
      collegeId: outsideCollege.id,
      role: "CLUB_ADMIN",
    });
    const outsiderActor = await actorForUser(outsider.id);

    await expect(
      addClubMember(outsiderActor, {
        clubId: (await prisma.club.findFirstOrThrow()).id,
        email: outsider.email,
      }),
    ).rejects.toBeInstanceOf(ActorNotAuthorizedError);

    expect(presidentActor.clubMemberships).toHaveLength(1);
  });
});

describe("club profile boundaries", () => {
  it("prevents a non-manager from editing an approved club profile", async () => {
    const { application, college } = await createApprovedClubFixture();
    const outsider = await createStudent(college.id);
    const outsiderActor = await actorForUser(outsider.user.id);

    await expect(
      updateClubProfile(outsiderActor, {
        clubId: application.id,
        name: "Hijacked Club",
      }),
    ).rejects.toBeInstanceOf(ActorNotAuthorizedError);
  });

  it("returns a domain error instead of a raw database error for a missing club", async () => {
    const { presidentActor } = await createApprovedClubFixture();

    await expect(
      updateClubProfile(presidentActor, {
        clubId: "00000000-0000-4000-8000-000000000000",
        name: "Missing Club",
      }),
    ).rejects.toBeInstanceOf(DomainError);
  });
});
