-- CreateEnum
CREATE TYPE "DuplicateMatchMethod" AS ENUM ('exact_url', 'near_text', 'fuzzy_cross_source');

-- AlterTable
ALTER TABLE "lead" ADD COLUMN     "dedupe_group_id" UUID,
ADD COLUMN     "text_fingerprint" BIGINT;

-- CreateTable
CREATE TABLE "duplicate_group" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "canonical_lead_id" UUID NOT NULL,
    "match_method" "DuplicateMatchMethod" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "duplicate_group_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "duplicate_group_canonical_lead_id_key" ON "duplicate_group"("canonical_lead_id");

-- CreateIndex
CREATE INDEX "duplicate_group_org_id_idx" ON "duplicate_group"("org_id");

-- CreateIndex
CREATE UNIQUE INDEX "lead_org_id_source_url_key" ON "lead"("org_id", "source_url");

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_dedupe_group_id_fkey" FOREIGN KEY ("dedupe_group_id") REFERENCES "duplicate_group"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "duplicate_group" ADD CONSTRAINT "duplicate_group_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "duplicate_group" ADD CONSTRAINT "duplicate_group_canonical_lead_id_fkey" FOREIGN KEY ("canonical_lead_id") REFERENCES "lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

