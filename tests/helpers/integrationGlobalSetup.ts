import { execSync } from "node:child_process";
import { loadEnv } from "vite";

/** Resets the dedicated test database and applies all Prisma migrations once per run. */
export default function setup() {
  const env = loadEnv("test", process.cwd(), "");
  const url = env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set to run integration tests");
  if (url === env.DATABASE_URL) throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL");

  execSync("npx prisma migrate reset --force --skip-seed --skip-generate", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
  });
}
