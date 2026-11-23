import { PrismaClient } from "@prisma/client";
import { ensureDefaultCategoryTemplate, ensureDefaultOrganization } from "../src/lib/bootstrap";

// Creates the single default organization and its owner login.
// Reads DEFAULT_ORG_NAME, SEED_OWNER_EMAIL, SEED_OWNER_PASSWORD (and optional SEED_OWNER_NAME).
// Safe to re-run: existing org/owner are reused; an existing owner's password is not changed.

async function main() {
  const ownerEmail = process.env.SEED_OWNER_EMAIL;
  if (!ownerEmail) throw new Error("SEED_OWNER_EMAIL is required");

  const prisma = new PrismaClient();
  try {
    const result = await ensureDefaultOrganization(prisma, {
      orgName: process.env.DEFAULT_ORG_NAME || "Default Organization",
      ownerEmail,
      ownerPassword: process.env.SEED_OWNER_PASSWORD,
      ownerName: process.env.SEED_OWNER_NAME,
    });
    const template = await ensureDefaultCategoryTemplate(prisma);
    console.log(`Default "junk removal" keyword template ${template.created ? "created" : "already present"}.`);
    console.log(
      `Default org ${result.createdOrg ? "created" : "already present"}; owner ${ownerEmail} ${
        result.createdOwner ? "created" : "already present"
      }.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
