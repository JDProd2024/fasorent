-- AlterEnum
ALTER TYPE "MediaPurpose" ADD VALUE 'EVIDENCE';

-- AlterEnum
ALTER TYPE "OtpPurpose" ADD VALUE 'CONTRACT_SIGNATURE';

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "latePenaltyAmount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "renterMessage" TEXT;

-- Preuves (constats, remises, paiements directs, litiges) : privées comme les documents.
-- Comparaison en texte : la nouvelle valeur d'enum n'est pas utilisable dans la même transaction.
ALTER TABLE "media_files" DROP CONSTRAINT "media_files_document_private_chk";
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_document_private_chk"
  CHECK ("purpose"::text NOT IN ('DOCUMENT', 'EVIDENCE') OR "visibility" = 'PRIVATE');

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_late_penalty_chk" CHECK ("latePenaltyAmount" >= 0);

