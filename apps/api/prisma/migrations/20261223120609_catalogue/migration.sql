/*
  Warnings:

  - Added the required column `purpose` to the `media_files` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "MediaPurpose" AS ENUM ('LISTING_PHOTO', 'LISTING_VIDEO', 'DOCUMENT', 'AVATAR');

-- AlterTable
ALTER TABLE "listings" ADD COLUMN     "submittedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "media_files" ADD COLUMN     "purpose" "MediaPurpose" NOT NULL,
ADD COLUMN     "rejectReason" TEXT,
ADD COLUMN     "uploadedAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "listings_status_submittedAt_idx" ON "listings"("status", "submittedAt");

-- Les documents (pièces, justificatifs) ne sont jamais publics (§14.2).
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_document_private_chk"
  CHECK ("purpose" <> 'DOCUMENT' OR "visibility" = 'PRIVATE');
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_size_chk" CHECK ("sizeBytes" > 0);
