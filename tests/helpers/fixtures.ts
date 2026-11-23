import { readFileSync } from "node:fs";
import { join } from "node:path";

export function readFixture(relativePath: string): string {
  return readFileSync(join(process.cwd(), "fixtures", relativePath), "utf8");
}

/** A Response stub for tests that exercise the guarded fetch path with fixture bodies. */
export function fixtureResponse(body: string, init: ResponseInit & { headers?: Record<string, string> } = {}) {
  return new Response(body, { status: 200, ...init });
}
