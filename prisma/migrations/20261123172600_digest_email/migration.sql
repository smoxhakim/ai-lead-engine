-- CreateEnum
CREATE TYPE "DigestType" AS ENUM ('daily', 'weekly');

-- CreateTable
CREATE TABLE "digest_email" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "type" "DigestType" NOT NULL,
    "recipient" TEXT NOT NULL,
    "lead_ids" UUID[],
    "sent_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "digest_email_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "digest_email_org_id_recipient_sent_at_idx" ON "digest_email"("org_id", "recipient", "sent_at");

-- AddForeignKey
ALTER TABLE "digest_email" ADD CONSTRAINT "digest_email_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
