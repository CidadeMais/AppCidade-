-- CreateEnum
CREATE TYPE "ReportTarget" AS ENUM ('OCCURRENCE', 'COMMENT');

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('FALSE', 'DUPLICATE', 'WRONG_LOCATION', 'INAPPROPRIATE');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('OPEN', 'UPHELD', 'REJECTED');

-- CreateEnum
CREATE TYPE "HiddenReason" AS ENUM ('REPORTS', 'MODERATOR');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ContributionType" ADD VALUE 'REPORT_UPHELD';
ALTER TYPE "ContributionType" ADD VALUE 'OCCURRENCE_INVALIDATED';

-- AlterTable
ALTER TABLE "occurrences" ADD COLUMN     "hiddenAt" TIMESTAMP(3),
ADD COLUMN     "hiddenReason" "HiddenReason";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "blockedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "comments" (
    "id" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" VARCHAR(500) NOT NULL,
    "situationVoteId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "hiddenAt" TIMESTAMP(3),
    "hiddenReason" "HiddenReason",

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_reports" (
    "id" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "targetType" "ReportTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "reason" "ReportReason" NOT NULL,
    "note" VARCHAR(300),
    "status" "ReportStatus" NOT NULL DEFAULT 'OPEN',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comments_occurrenceId_createdAt_idx" ON "comments"("occurrenceId", "createdAt");

-- CreateIndex
CREATE INDEX "comments_userId_idx" ON "comments"("userId");

-- CreateIndex
CREATE INDEX "content_reports_targetType_targetId_status_idx" ON "content_reports"("targetType", "targetId", "status");

-- CreateIndex
CREATE INDEX "content_reports_status_createdAt_idx" ON "content_reports"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "content_reports_reporterId_targetType_targetId_key" ON "content_reports"("reporterId", "targetType", "targetId");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------
-- Dados (D-037): avaliações "incorreta" antigas → denúncia "falsa" aberta. A do autor na
-- própria ocorrência não vira denúncia (não faz sentido) e fica em "evaluations".
-- ---------------------------------------------------------------------------------------
INSERT INTO "content_reports" ("id", "reporterId", "targetType", "targetId", "reason", "status", "createdAt")
SELECT gen_random_uuid()::text, e."userId", 'OCCURRENCE'::"ReportTarget", e."occurrenceId", 'FALSE'::"ReportReason", 'OPEN'::"ReportStatus", e."createdAt"
FROM "evaluations" e
JOIN "occurrences" o ON o."id" = e."occurrenceId"
WHERE e."type" = 'INCORRETA' AND e."userId" <> o."userId";

DELETE FROM "evaluations" e
USING "occurrences" o
WHERE o."id" = e."occurrenceId" AND e."type" = 'INCORRETA' AND e."userId" <> o."userId";

-- Mesma regra da aplicação: 3 denúncias abertas de pessoas diferentes ocultam até a revisão.
UPDATE "occurrences" o
SET "hiddenAt" = CURRENT_TIMESTAMP, "hiddenReason" = 'REPORTS'::"HiddenReason"
WHERE (
  SELECT COUNT(DISTINCT r."reporterId") FROM "content_reports" r
  WHERE r."targetType" = 'OCCURRENCE' AND r."targetId" = o."id" AND r."status" = 'OPEN'
) >= 3;
