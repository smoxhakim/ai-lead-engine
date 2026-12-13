import type { ITXClientDenyList } from "@prisma/client/runtime/library";
import { db } from "./db";

/**
 * Org-scoped data access (ARCHITECTURE.md > Auth & security: "every Prisma query
 * scoped by org_id via a shared repository helper, not left to each call site").
 *
 * `forOrg(orgId)` returns a Prisma client whose queries on tenant tables are
 * automatically constrained to that organization:
 *   - reads / updates / deletes get `orgId` added to their `where`
 *   - creates must carry this org's `orgId` (Prisma types require it); it is
 *     injected if absent at runtime and a different org id is rejected
 *   - any attempt to target or move rows into a different org throws
 *
 * Conventions for callers:
 *   - Use scalar foreign keys (`sourceId`, `runId`, ...) in create data, not
 *     relation `connect` objects for `organization`.
 *   - Do not use nested writes that create rows in *other* tenant tables — create
 *     them with a separate scoped call so they get scoped too.
 *   - Never pass a client-supplied orgId; take it from the authenticated session
 *     (`getOrgContext()`) or from a row already loaded by a system task.
 */

/** Models whose rows belong to exactly one organization, and the column holding the org id. */
const ORG_SCOPE_FIELD: Record<string, "orgId" | "id"> = {
  Organization: "id",
  User: "orgId",
  ServiceArea: "orgId",
  SourceConfig: "orgId",
  ScraperRun: "orgId",
  RawDiscoveryItem: "orgId",
  Lead: "orgId",
  DuplicateGroup: "orgId",
  DigestEmail: "orgId",
  Notification: "orgId",
};

const UNIQUE_WHERE_OPS = new Set(["findUnique", "findUniqueOrThrow", "update", "delete", "upsert"]);
const FILTER_WHERE_OPS = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "updateMany",
  "deleteMany",
]);
const CREATE_OPS = new Set(["create", "createMany", "createManyAndReturn"]);
const UPDATE_DATA_OPS = new Set(["update", "updateMany"]);

export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

type Args = Record<string, unknown> & {
  where?: Record<string, unknown>;
  data?: unknown;
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
};

function assertNoForeignOrg(
  record: Record<string, unknown> | undefined,
  field: string,
  orgId: string,
  context: string,
) {
  if (!record) return;
  const value = record[field];
  if (value !== undefined && value !== orgId) {
    throw new TenantScopeError(`Cross-organization ${context} rejected`);
  }
  if (field === "orgId" && record.organization !== undefined) {
    throw new TenantScopeError(
      `Use the scalar orgId (injected automatically) instead of an organization relation in ${context}`,
    );
  }
}

function scopeCreateData(data: unknown, field: string, orgId: string, model: string) {
  if (model === "Organization") {
    throw new TenantScopeError("Organizations cannot be created through an org-scoped client");
  }
  const rows = Array.isArray(data) ? data : [data];
  const scoped = rows.map((row) => {
    const record = (row ?? {}) as Record<string, unknown>;
    assertNoForeignOrg(record, field, orgId, `create on ${model}`);
    return { ...record, [field]: orgId };
  });
  return Array.isArray(data) ? scoped : scoped[0];
}

/**
 * Pure transformation of Prisma operation args — exported for unit tests.
 */
export function scopeArgs(model: string, operation: string, args: unknown, orgId: string): unknown {
  const field = ORG_SCOPE_FIELD[model];
  if (!field) return args; // non-tenant model (e.g. ClassificationCache, VerificationToken)

  const input: Args = { ...((args ?? {}) as Args) };

  if (UNIQUE_WHERE_OPS.has(operation)) {
    assertNoForeignOrg(input.where, field, orgId, `${operation} on ${model}`);
    input.where = { ...(input.where ?? {}), [field]: orgId };
  } else if (FILTER_WHERE_OPS.has(operation)) {
    input.where = input.where ? { AND: [input.where, { [field]: orgId }] } : { [field]: orgId };
  }

  if (CREATE_OPS.has(operation)) {
    input.data = scopeCreateData(input.data, field, orgId, model);
  }

  if (UPDATE_DATA_OPS.has(operation)) {
    assertNoForeignOrg(input.data as Record<string, unknown>, field, orgId, `${operation} on ${model}`);
  }

  if (operation === "upsert") {
    input.create = scopeCreateData(input.create, field, orgId, model) as Record<string, unknown>;
    assertNoForeignOrg(input.update, field, orgId, `upsert on ${model}`);
  }

  return input;
}

export function forOrg(orgId: string) {
  if (!orgId) throw new TenantScopeError("forOrg() requires an orgId");
  return db.$extends({
    name: "org-scope",
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          return query(scopeArgs(model, operation, args, orgId) as typeof args);
        },
      },
    },
  });
}

export type OrgDb = ReturnType<typeof forOrg>;
/** The client passed to `orgDb.$transaction(async (tx) => ...)`. */
export type OrgTx = Omit<OrgDb, ITXClientDenyList>;
