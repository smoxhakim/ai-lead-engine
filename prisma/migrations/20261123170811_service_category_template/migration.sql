-- CreateTable
CREATE TABLE "service_category_template" (
    "id" UUID NOT NULL,
    "org_id" UUID,
    "name" TEXT NOT NULL,
    "keywords" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "service_category_template_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_category_template_org_id_name_key" ON "service_category_template"("org_id", "name");

-- AddForeignKey
ALTER TABLE "service_category_template" ADD CONSTRAINT "service_category_template_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
