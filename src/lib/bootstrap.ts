import type { PrismaClient } from "@prisma/client";
import { hashPassword } from "./auth/password";
import { DEFAULT_JUNK_REMOVAL_KEYWORDS } from "./classification/keywords";

/**
 * Phase 1 runs a single default organization. This idempotently ensures it exists
 * and that the configured owner account belongs to it. It creates no leads, sources
 * or other business data.
 */
export interface BootstrapInput {
  orgName: string;
  ownerEmail: string;
  ownerPassword?: string;
  ownerName?: string;
}

export interface BootstrapResult {
  orgId: string;
  ownerId: string;
  createdOrg: boolean;
  createdOwner: boolean;
}

export async function ensureDefaultOrganization(
  prisma: PrismaClient,
  input: BootstrapInput,
): Promise<BootstrapResult> {
  const email = input.ownerEmail.trim().toLowerCase();

  const orgs = await prisma.organization.findMany({ select: { id: true }, take: 2 });
  if (orgs.length > 1) {
    throw new Error("More than one organization exists; Phase 1 expects a single default org");
  }

  let orgId = orgs[0]?.id;
  const createdOrg = !orgId;
  if (!orgId) {
    const org = await prisma.organization.create({ data: { name: input.orgName, planTier: "internal" } });
    orgId = org.id;
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.orgId !== orgId) {
      throw new Error(`User ${email} already belongs to a different organization`);
    }
    if (existing.role !== "owner") {
      await prisma.user.update({ where: { id: existing.id }, data: { role: "owner" } });
    }
    return { orgId, ownerId: existing.id, createdOrg, createdOwner: false };
  }

  if (!input.ownerPassword) {
    throw new Error("SEED_OWNER_PASSWORD is required to create the owner account");
  }
  const owner = await prisma.user.create({
    data: {
      orgId,
      email,
      name: input.ownerName ?? null,
      role: "owner",
      passwordHash: await hashPassword(input.ownerPassword),
    },
  });
  return { orgId, ownerId: owner.id, createdOrg, createdOwner: true };
}

/** Ensures the global (org_id NULL) "junk removal" keyword template used by the pre-filter exists. */
export async function ensureDefaultCategoryTemplate(prisma: PrismaClient): Promise<{ created: boolean }> {
  const existing = await prisma.serviceCategoryTemplate.findFirst({
    where: { orgId: null, name: "junk removal" },
    select: { id: true },
  });
  if (existing) return { created: false };
  await prisma.serviceCategoryTemplate.create({
    data: { orgId: null, name: "junk removal", keywords: DEFAULT_JUNK_REMOVAL_KEYWORDS, active: true },
  });
  return { created: true };
}
