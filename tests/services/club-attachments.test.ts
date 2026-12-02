import { beforeEach, describe, expect, it } from "vitest";

import { loadActorContext } from "@/server/auth/actor";
import { InvalidInputError, TenantIsolationError } from "@/server/errors";
import { getClubAttachmentBinary, uploadClubAttachments } from "@/services/club-attachments";
import { resetDatabase } from "@tests/helpers/db";
import { createClub, createCollege, createStudent, createUser } from "@tests/helpers/factories";

describe("club attachments service", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("validates magic bytes, stores attachments, and enforces tenant isolation", async () => {
    const collegeA = await createCollege({ primaryDomain: "alpha.edu" });
    const collegeB = await createCollege({ primaryDomain: "beta.edu" });
    const adminA = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeA.id });
    const adminB = await createUser({ role: "COLLEGE_ADMIN", collegeId: collegeB.id });
    const studentA = await createStudent(collegeA.id);
    const club = await createClub({
      collegeId: collegeA.id,
      createdById: studentA.user.id,
      status: "PENDING",
    });

    const studentActor = (await loadActorContext(studentA.user.id))!;
    const adminActorA = (await loadActorContext(adminA.id))!;
    const adminActorB = (await loadActorContext(adminB.id))!;

    const validPdf = new File(["%PDF-1.4\n%CampusPulse proposal\n"], "proposal.pdf", {
      type: "application/pdf",
    });
    const fakePdf = new File(["not-really-a-pdf"], "fake.pdf", {
      type: "application/pdf",
    });

    await expect(uploadClubAttachments(studentActor, club.id, [fakePdf])).rejects.toThrow(
      InvalidInputError,
    );

    const created = await uploadClubAttachments(studentActor, club.id, [validPdf]);
    expect(created).toHaveLength(1);

    const downloaded = await getClubAttachmentBinary(adminActorA, created[0]!.id);
    expect(downloaded.attachment.fileName).toBe("proposal.pdf");
    expect(downloaded.bytes.byteLength).toBeGreaterThan(0);

    await expect(getClubAttachmentBinary(adminActorB, created[0]!.id)).rejects.toThrow(
      TenantIsolationError,
    );
  });
});
