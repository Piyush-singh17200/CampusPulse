-- CreateEnum
CREATE TYPE "PortalMessageCategory" AS ENUM ('NOTICE', 'QUERY', 'REPLY');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'CLUB_ATTACHMENT_UPLOADED';
ALTER TYPE "AuditAction" ADD VALUE 'CLUB_ATTACHMENT_REMOVED';
ALTER TYPE "AuditAction" ADD VALUE 'PORTAL_MESSAGE_SENT';
ALTER TYPE "AuditAction" ADD VALUE 'STUDENT_PRIVILEGES_UPDATED';
ALTER TYPE "AuditAction" ADD VALUE 'STUDENT_REGISTRATION_OVERRIDDEN';

-- AlterTable
ALTER TABLE "student_profiles" ADD COLUMN     "registrationSuspended" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "registrationSuspendedReason" VARCHAR(500);

-- CreateTable
CREATE TABLE "club_attachments" (
    "id" UUID NOT NULL,
    "collegeId" UUID NOT NULL,
    "clubId" UUID NOT NULL,
    "uploadedById" UUID NOT NULL,
    "storageKey" VARCHAR(500) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(120) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "club_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portal_messages" (
    "id" UUID NOT NULL,
    "collegeId" UUID,
    "senderId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "parentId" UUID,
    "category" "PortalMessageCategory" NOT NULL DEFAULT 'NOTICE',
    "subject" VARCHAR(160) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "actionUrl" VARCHAR(500),
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "club_attachments_storageKey_key" ON "club_attachments"("storageKey");

-- CreateIndex
CREATE INDEX "club_attachments_collegeId_clubId_createdAt_idx" ON "club_attachments"("collegeId", "clubId", "createdAt");

-- CreateIndex
CREATE INDEX "portal_messages_recipientId_readAt_createdAt_idx" ON "portal_messages"("recipientId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "portal_messages_senderId_createdAt_idx" ON "portal_messages"("senderId", "createdAt");

-- CreateIndex
CREATE INDEX "portal_messages_collegeId_createdAt_idx" ON "portal_messages"("collegeId", "createdAt");

-- AddForeignKey
ALTER TABLE "club_attachments" ADD CONSTRAINT "club_attachments_clubId_collegeId_fkey" FOREIGN KEY ("clubId", "collegeId") REFERENCES "clubs"("id", "collegeId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "club_attachments" ADD CONSTRAINT "club_attachments_collegeId_fkey" FOREIGN KEY ("collegeId") REFERENCES "colleges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "club_attachments" ADD CONSTRAINT "club_attachments_uploadedById_collegeId_fkey" FOREIGN KEY ("uploadedById", "collegeId") REFERENCES "users"("id", "collegeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_messages" ADD CONSTRAINT "portal_messages_collegeId_fkey" FOREIGN KEY ("collegeId") REFERENCES "colleges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_messages" ADD CONSTRAINT "portal_messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_messages" ADD CONSTRAINT "portal_messages_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_messages" ADD CONSTRAINT "portal_messages_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "portal_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;
