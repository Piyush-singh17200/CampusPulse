import "server-only";

import { randomUUID } from "node:crypto";

import type { AuthenticatedActor } from "@/server/auth/types";
import { writeAuditLog } from "@/server/db/audit";
import { prisma } from "@/server/db/client";
import { runInTransaction } from "@/server/db/transactions";
import {
  ActorNotAuthorizedError,
  DomainError,
  InvalidInputError,
  TenantIsolationError,
} from "@/server/errors";
import { getPosterStorage } from "@/server/storage/poster-storage";

export const MAX_CLUB_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_CLUB_ATTACHMENTS_PER_CLUB = 5;

const ALLOWED_MIME_MAP: Record<string, { ext: "pdf" | "png" | "jpg" | "webp" | "txt" }> = {
  "application/pdf": { ext: "pdf" },
  "image/png": { ext: "png" },
  "image/jpeg": { ext: "jpg" },
  "image/webp": { ext: "webp" },
  "text/plain": { ext: "txt" },
};

function sanitizeFileName(raw: string): string {
  const base = raw.replace(/[^\w.\- ]+/g, "_").trim();
  return (base || "attachment").slice(0, 200);
}

function verifyMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "application/pdf") {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    );
  }
  if (mimeType === "image/png") {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  if (mimeType === "text/plain") {
    return !bytes.includes(0);
  }
  return false;
}

export type PreparedClubAttachment = {
  storageKey: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  bytes: Uint8Array;
};

export async function prepareClubAttachments(files: File[]): Promise<PreparedClubAttachment[]> {
  const nonEmpty = files.filter((file) => file && file.size > 0);
  if (!nonEmpty.length) {
    return [];
  }

  if (nonEmpty.length > MAX_CLUB_ATTACHMENTS_PER_CLUB) {
    throw new InvalidInputError(
      `Attach at most ${MAX_CLUB_ATTACHMENTS_PER_CLUB} supporting files per submission.`,
    );
  }

  const prepared: PreparedClubAttachment[] = [];
  for (const file of nonEmpty) {
    if (file.size > MAX_CLUB_ATTACHMENT_BYTES) {
      throw new InvalidInputError(
        `"${file.name}" exceeds the ${Math.round(MAX_CLUB_ATTACHMENT_BYTES / (1024 * 1024))} MB limit.`,
      );
    }

    const mimeSpec = ALLOWED_MIME_MAP[file.type];
    if (!mimeSpec) {
      throw new InvalidInputError(
        `Unsupported file type for "${file.name}". Allowed: PDF, PNG, JPEG, WebP, or TXT.`,
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!verifyMagicBytes(bytes, file.type)) {
      throw new InvalidInputError(`"${file.name}" does not match its declared file format.`);
    }

    prepared.push({
      storageKey: `club-${randomUUID()}.${mimeSpec.ext}`,
      fileName: sanitizeFileName(file.name),
      mimeType: file.type,
      byteSize: bytes.byteLength,
      bytes,
    });
  }

  return prepared;
}

export async function uploadClubAttachments(
  actor: AuthenticatedActor,
  clubId: string,
  files: File[],
  prevalidated?: PreparedClubAttachment[],
) {
  const prepared = prevalidated ?? (await prepareClubAttachments(files));
  if (!prepared.length) {
    return [];
  }

  const club = await prisma.club.findFirst({
    where: { id: clubId, deletedAt: null },
    select: {
      id: true,
      collegeId: true,
      createdById: true,
      memberships: {
        where: { userId: actor.id, status: "ACTIVE", role: { in: ["PRESIDENT", "OFFICER"] } },
        select: { id: true },
      },
    },
  });

  if (!club) {
    throw new DomainError("NOT_FOUND", "Club not found.", 404);
  }

  const isCollegeAdmin = actor.role === "COLLEGE_ADMIN" && actor.collegeId === club.collegeId;
  const isCreatorOrManager =
    actor.collegeId === club.collegeId &&
    (club.createdById === actor.id || club.memberships.length > 0);

  if (actor.role !== "SUPER_ADMIN" && !isCollegeAdmin && !isCreatorOrManager) {
    throw new ActorNotAuthorizedError("You are not authorized to attach files to this club.");
  }

  const existingCount = await prisma.clubAttachment.count({
    where: { clubId: club.id, deletedAt: null },
  });
  if (existingCount + prepared.length > MAX_CLUB_ATTACHMENTS_PER_CLUB) {
    throw new InvalidInputError(
      `A club can have at most ${MAX_CLUB_ATTACHMENTS_PER_CLUB} active attachments.`,
    );
  }

  const storage = getPosterStorage();

  const storedKeys: string[] = [];
  try {
    for (const item of prepared) {
      await storage.put(item.storageKey, item.bytes);
      storedKeys.push(item.storageKey);
    }

    return await runInTransaction(prisma, async (tx) => {
      const created = [];
      for (const item of prepared) {
        const record = await tx.clubAttachment.create({
          data: {
            collegeId: club.collegeId,
            clubId: club.id,
            uploadedById: actor.id,
            storageKey: item.storageKey,
            fileName: item.fileName,
            mimeType: item.mimeType,
            byteSize: item.byteSize,
          },
        });
        created.push(record);
      }

      await writeAuditLog(tx, {
        collegeId: club.collegeId,
        actorUserId: actor.id,
        action: "CLUB_ATTACHMENT_UPLOADED",
        entityType: "Club",
        entityId: club.id,
        metadata: {
          count: created.length,
          files: created.map((c) => ({ id: c.id, fileName: c.fileName, mimeType: c.mimeType })),
        },
      });

      return created;
    });
  } catch (error) {
    await Promise.all(storedKeys.map((key) => storage.delete(key).catch(() => undefined)));
    throw error;
  }
}

export async function getClubAttachmentBinary(actor: AuthenticatedActor, attachmentId: string) {
  const attachment = await prisma.clubAttachment.findFirst({
    where: { id: attachmentId, deletedAt: null },
    include: {
      club: {
        select: {
          id: true,
          collegeId: true,
          createdById: true,
          memberships: {
            where: { userId: actor.id, status: "ACTIVE", role: { in: ["PRESIDENT", "OFFICER"] } },
            select: { id: true },
          },
        },
      },
    },
  });

  if (!attachment) {
    throw new DomainError("NOT_FOUND", "Attachment not found.", 404);
  }

  const sameCollege = actor.collegeId === attachment.collegeId;
  const isAuthorized =
    actor.role === "SUPER_ADMIN" ||
    (actor.role === "COLLEGE_ADMIN" && sameCollege) ||
    (sameCollege &&
      (attachment.club.createdById === actor.id || attachment.club.memberships.length > 0));

  if (!isAuthorized) {
    throw new TenantIsolationError();
  }

  const bytes = await getPosterStorage().get(attachment.storageKey);
  if (!bytes) {
    throw new DomainError("NOT_FOUND", "Attachment binary could not be retrieved.", 404);
  }

  return { attachment, bytes };
}
