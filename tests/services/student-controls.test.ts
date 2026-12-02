import { beforeEach, describe, expect, it } from "vitest";

import { loadActorContext } from "@/server/auth/actor";
import { prisma } from "@/server/db/client";
import { ActorNotAuthorizedError, TenantIsolationError } from "@/server/errors";
import { registerForEvent } from "@/services/registrations";
import {
  adminOverrideStudentRegistration,
  getAdminStudentControlDetail,
  toggleStudentRegistrationPrivilege,
} from "@/services/student-controls";
import { resetDatabase } from "@tests/helpers/db";
import {
  createClub,
  createCollege,
  createEvent,
  createStudent,
  createUser,
} from "@tests/helpers/factories";

describe("admin student dashboard controls", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("suspends/restores registration privileges and supports manual enrollment overrides", async () => {
    const collegeA = await createCollege({ primaryDomain: "alpha.edu" });
    const collegeB = await createCollege({ primaryDomain: "beta.edu" });
    const adminA = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeA.id });
    const adminB = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeB.id });
    const studentA = await createStudent(collegeA.id);
    const clubA = await createClub({
      collegeId: collegeA.id,
      createdById: adminA.id,
      status: "ACTIVE",
    });
    const eventA = await createEvent({
      collegeId: collegeA.id,
      clubId: clubA.id,
      createdById: adminA.id,
      status: "PUBLISHED",
      startsAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
      endsAt: new Date(Date.now() + 50 * 60 * 60 * 1000),
    });

    const adminActorA = (await loadActorContext(adminA.id))!;
    const adminActorB = (await loadActorContext(adminB.id))!;
    const studentActorA = (await loadActorContext(studentA.user.id))!;

    // Suspend student registration privileges
    await toggleStudentRegistrationPrivilege(adminActorA, {
      studentUserId: studentA.user.id,
      suspend: true,
      reason: "Pending disciplinary review",
    });

    await expect(registerForEvent(studentActorA, { eventId: eventA.id })).rejects.toThrow(
      ActorNotAuthorizedError,
    );

    // Cross-tenant admin cannot inspect or override Student A
    expect(await getAdminStudentControlDetail(adminActorB, studentA.user.id)).toBeNull();
    await expect(
      adminOverrideStudentRegistration(adminActorB, {
        studentUserId: studentA.user.id,
        eventId: eventA.id,
        action: "ENROLL",
      }),
    ).rejects.toThrow(TenantIsolationError);

    // Admin A manually enrolls Student A, then restores privileges
    const reg = await adminOverrideStudentRegistration(adminActorA, {
      studentUserId: studentA.user.id,
      eventId: eventA.id,
      action: "ENROLL",
    });
    expect(reg.status).toBe("CONFIRMED");

    await toggleStudentRegistrationPrivilege(adminActorA, {
      studentUserId: studentA.user.id,
      suspend: false,
    });

    const profile = await prisma.studentProfile.findUniqueOrThrow({
      where: { id: studentA.profile.id },
    });
    expect(profile.registrationSuspended).toBe(false);
  });
});
