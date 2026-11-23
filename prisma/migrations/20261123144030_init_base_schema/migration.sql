-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('internal', 'starter', 'pro', 'agency');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('owner', 'admin', 'member');

-- CreateEnum
CREATE TYPE "ServiceAreaShape" AS ENUM ('radius', 'zip_list', 'polygon');

-- CreateEnum
CREATE TYPE "SourceType" AS ENUM ('craigslist', 'reddit', 'facebook_group', 'nextdoor', 'gbusiness_directory', 'forum');

-- CreateEnum
CREATE TYPE "SourceHealth" AS ENUM ('ok', 'degraded', 'broken');

-- CreateEnum
CREATE TYPE "ScraperRunStatus" AS ENUM ('running', 'success', 'partial', 'failed');

-- CreateEnum
CREATE TYPE "IntentCategory" AS ENUM ('hauling', 'cleanout', 'furniture_removal', 'construction_debris', 'estate_sale', 'moving', 'other');

-- CreateEnum
CREATE TYPE "PropertyType" AS ENUM ('residential', 'commercial', 'unknown');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('new', 'reviewed', 'contacted', 'quoted', 'scheduled', 'won', 'lost', 'not_relevant', 'out_of_area');

-- CreateTable
CREATE TABLE "organization" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "plan_tier" "PlanTier" NOT NULL DEFAULT 'internal',
    "branding" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'member',
    "notification_prefs" JSONB NOT NULL DEFAULT '{}',
    "password_hash" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_token" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMPTZ(3) NOT NULL
);

-- CreateTable
CREATE TABLE "service_area" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "shape_type" "ServiceAreaShape" NOT NULL,
    "center_lat" DOUBLE PRECISION,
    "center_lng" DOUBLE PRECISION,
    "radius_miles" DOUBLE PRECISION,
    "zip_codes" TEXT[],
    "polygon_geojson" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_area_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_config" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "type" "SourceType" NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "polling_frequency_minutes" INTEGER NOT NULL DEFAULT 1440,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "health_status" "SourceHealth" NOT NULL DEFAULT 'ok',
    "last_run_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scraper_run" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "status" "ScraperRunStatus" NOT NULL DEFAULT 'running',
    "items_found" INTEGER NOT NULL DEFAULT 0,
    "items_new" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,

    CONSTRAINT "scraper_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_discovery_item" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "raw_text" TEXT NOT NULL,
    "author" TEXT,
    "posted_at" TIMESTAMPTZ(3),
    "discovered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence_snapshot_url" TEXT,
    "processed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "raw_discovery_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classification_cache" (
    "id" UUID NOT NULL,
    "content_hash" TEXT NOT NULL,
    "model_version" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "classification_cache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "raw_item_id" UUID,
    "source_id" UUID NOT NULL,
    "source_url" TEXT NOT NULL,
    "raw_text_snippet" TEXT NOT NULL,
    "evidence_snapshot_url" TEXT,
    "discovered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "posted_at" TIMESTAMPTZ(3),
    "ai_confidence_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "intent_category" "IntentCategory" NOT NULL DEFAULT 'other',
    "property_type" "PropertyType" NOT NULL DEFAULT 'unknown',
    "location_text" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "resolved_city" TEXT,
    "resolved_zip" TEXT,
    "service_area_id" UUID,
    "in_service_area" BOOLEAN NOT NULL DEFAULT false,
    "lead_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" "LeadStatus" NOT NULL DEFAULT 'new',
    "assigned_to" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE INDEX "user_org_id_idx" ON "user"("org_id");

-- CreateIndex
CREATE UNIQUE INDEX "verification_token_token_key" ON "verification_token"("token");

-- CreateIndex
CREATE UNIQUE INDEX "verification_token_identifier_token_key" ON "verification_token"("identifier", "token");

-- CreateIndex
CREATE INDEX "service_area_org_id_idx" ON "service_area"("org_id");

-- CreateIndex
CREATE INDEX "source_config_org_id_idx" ON "source_config"("org_id");

-- CreateIndex
CREATE INDEX "scraper_run_org_id_started_at_idx" ON "scraper_run"("org_id", "started_at");

-- CreateIndex
CREATE INDEX "scraper_run_source_id_started_at_idx" ON "scraper_run"("source_id", "started_at");

-- CreateIndex
CREATE INDEX "raw_discovery_item_org_id_processed_idx" ON "raw_discovery_item"("org_id", "processed");

-- CreateIndex
CREATE UNIQUE INDEX "raw_discovery_item_source_id_external_id_key" ON "raw_discovery_item"("source_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "classification_cache_content_hash_key" ON "classification_cache"("content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "lead_raw_item_id_key" ON "lead"("raw_item_id");

-- CreateIndex
CREATE INDEX "lead_org_id_status_discovered_at_idx" ON "lead"("org_id", "status", "discovered_at");

-- CreateIndex
CREATE INDEX "lead_org_id_intent_category_idx" ON "lead"("org_id", "intent_category");

-- CreateIndex
CREATE INDEX "lead_org_id_discovered_at_idx" ON "lead"("org_id", "discovered_at");

-- AddForeignKey
ALTER TABLE "user" ADD CONSTRAINT "user_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_area" ADD CONSTRAINT "service_area_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_config" ADD CONSTRAINT "source_config_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scraper_run" ADD CONSTRAINT "scraper_run_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scraper_run" ADD CONSTRAINT "scraper_run_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source_config"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_discovery_item" ADD CONSTRAINT "raw_discovery_item_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_discovery_item" ADD CONSTRAINT "raw_discovery_item_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source_config"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_discovery_item" ADD CONSTRAINT "raw_discovery_item_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "scraper_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_raw_item_id_fkey" FOREIGN KEY ("raw_item_id") REFERENCES "raw_discovery_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source_config"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_service_area_id_fkey" FOREIGN KEY ("service_area_id") REFERENCES "service_area"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
