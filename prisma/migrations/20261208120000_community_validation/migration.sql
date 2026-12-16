
-- CreateEnum
CREATE TYPE "CommunityState" AS ENUM ('NONE', 'CONFIRMED', 'CHECKING', 'MAYBE_RESOLVED', 'COMMUNITY_RESOLVED', 'REOPENED');

-- CreateEnum
CREATE TYPE "SituationKind" AS ENUM ('STILL_THERE', 'RESOLVED');

-- CreateEnum
CREATE TYPE "DistanceBucket" AS ENUM ('NEAR', 'MID', 'FAR', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "CommunityActor" AS ENUM ('SYSTEM');

-- CreateEnum
CREATE TYPE "ContributionType" AS ENUM ('OCCURRENCE_CREATED', 'SITUATION_STILL_THERE', 'SITUATION_RESOLVED', 'COVERAGE_BONUS');

-- CreateEnum
CREATE TYPE "ContributionStatus" AS ENUM ('PENDING', 'GRANTED', 'REVERSED');

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "cpf" DROP NOT NULL;

-- AlterTable
ALTER TABLE "occurrences" ADD COLUMN     "communityState" "CommunityState" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "communityStateAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "lastSituationAt" TIMESTAMP(3),
ADD COLUMN     "reopenCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "resolvedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "stillThereCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "supportCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "situation_votes" (
    "id" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "SituationKind" NOT NULL,
    "distanceBucket" "DistanceBucket" NOT NULL DEFAULT 'UNKNOWN',
    "suspicious" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "situation_votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "occurrence_supports" (
    "occurrenceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "occurrence_supports_pkey" PRIMARY KEY ("userId","occurrenceId")
);

-- CreateTable
CREATE TABLE "community_state_history" (
    "id" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "from" "CommunityState",
    "to" "CommunityState" NOT NULL,
    "reason" JSONB NOT NULL,
    "actor" "CommunityActor" NOT NULL DEFAULT 'SYSTEM',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_state_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contribution_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "ContributionType" NOT NULL,
    "points" INTEGER NOT NULL,
    "refType" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "status" "ContributionStatus" NOT NULL DEFAULT 'PENDING',
    "neighborhood" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "contribution_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "situation_votes_occurrenceId_createdAt_idx" ON "situation_votes"("occurrenceId", "createdAt");

-- CreateIndex
CREATE INDEX "situation_votes_userId_idx" ON "situation_votes"("userId");

-- CreateIndex
CREATE INDEX "occurrence_supports_occurrenceId_idx" ON "occurrence_supports"("occurrenceId");

-- CreateIndex
CREATE INDEX "community_state_history_occurrenceId_createdAt_idx" ON "community_state_history"("occurrenceId", "createdAt");

-- CreateIndex
CREATE INDEX "contribution_events_userId_status_idx" ON "contribution_events"("userId", "status");

-- CreateIndex
CREATE INDEX "contribution_events_refType_refId_idx" ON "contribution_events"("refType", "refId");

-- AddForeignKey
ALTER TABLE "situation_votes" ADD CONSTRAINT "situation_votes_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "situation_votes" ADD CONSTRAINT "situation_votes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "occurrence_supports" ADD CONSTRAINT "occurrence_supports_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "occurrence_supports" ADD CONSTRAINT "occurrence_supports_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_state_history" ADD CONSTRAINT "community_state_history_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contribution_events" ADD CONSTRAINT "contribution_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------
-- Dados (D-036): avaliações antigas → modelo novo. Os votos do autor na própria ocorrência
-- ficam em "evaluations" (já eram ignorados); "INCORRETA" fica até a denúncia (Fase 2).
-- ---------------------------------------------------------------------------------------
INSERT INTO "situation_votes" ("id", "occurrenceId", "userId", "kind", "distanceBucket", "createdAt")
SELECT gen_random_uuid()::text, e."occurrenceId", e."userId", 'STILL_THERE'::"SituationKind", 'UNKNOWN'::"DistanceBucket", e."createdAt"
FROM "evaluations" e
JOIN "occurrences" o ON o."id" = e."occurrenceId"
WHERE e."type" = 'PERSISTE' AND e."userId" <> o."userId";

INSERT INTO "occurrence_supports" ("occurrenceId", "userId", "createdAt")
SELECT e."occurrenceId", e."userId", e."createdAt"
FROM "evaluations" e
JOIN "occurrences" o ON o."id" = e."occurrenceId"
WHERE e."type" = 'UTIL' AND e."userId" <> o."userId";

DELETE FROM "evaluations" e
USING "occurrences" o
WHERE o."id" = e."occurrenceId" AND e."type" IN ('PERSISTE', 'UTIL') AND e."userId" <> o."userId";

-- Contadores e estado inicial (sem janela de 30 dias: todo voto migrado é recente).
UPDATE "occurrences" o SET
  "supportCount" = (SELECT COUNT(*) FROM "occurrence_supports" s WHERE s."occurrenceId" = o."id"),
  "stillThereCount" = (SELECT COUNT(*) FROM "situation_votes" v WHERE v."occurrenceId" = o."id"),
  "lastSituationAt" = (SELECT MAX(v."createdAt") FROM "situation_votes" v WHERE v."occurrenceId" = o."id");

UPDATE "occurrences"
SET "communityState" = 'CONFIRMED'::"CommunityState", "communityStateAt" = COALESCE("lastSituationAt", CURRENT_TIMESTAMP)
WHERE "stillThereCount" >= 2;

INSERT INTO "community_state_history" ("id", "occurrenceId", "from", "to", "reason", "createdAt")
SELECT gen_random_uuid()::text, "id", 'NONE'::"CommunityState", 'CONFIRMED'::"CommunityState",
       jsonb_build_object('migration', true, 'confirmations', "stillThereCount"), "communityStateAt"
FROM "occurrences"
WHERE "communityState" = 'CONFIRMED';

-- Livro-razão desde já (pontos pendentes; nada é concedido antes da Fase 3).
INSERT INTO "contribution_events" ("id", "userId", "type", "points", "refType", "refId", "status", "neighborhood", "createdAt")
SELECT gen_random_uuid()::text, o."userId", 'OCCURRENCE_CREATED'::"ContributionType", 10, 'OCCURRENCE', o."id",
       (CASE WHEN o."deletedAt" IS NULL THEN 'PENDING' ELSE 'REVERSED' END)::"ContributionStatus", u."neighborhood", o."createdAt"
FROM "occurrences" o
JOIN "users" u ON u."id" = o."userId";

INSERT INTO "contribution_events" ("id", "userId", "type", "points", "refType", "refId", "status", "neighborhood", "createdAt")
SELECT gen_random_uuid()::text, v."userId", 'SITUATION_STILL_THERE'::"ContributionType", 2, 'SITUATION_VOTE', v."id",
       'PENDING'::"ContributionStatus", u."neighborhood", v."createdAt"
FROM "situation_votes" v
JOIN "users" u ON u."id" = v."userId";
