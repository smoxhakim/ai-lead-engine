import { loadEnv } from "vite";
import { defineWorkspace } from "vitest/config";

// Load all .env vars (not only VITE_*) for tests.
const env = loadEnv("test", process.cwd(), "");
const alias = {
  "@": new URL("./src", import.meta.url).pathname,
  // `server-only` throws outside the Next.js server bundle; it is a no-op in tests.
  "server-only": new URL("./tests/helpers/server-only.ts", import.meta.url).pathname,
};

export default defineWorkspace([
  {
    resolve: { alias },
    test: {
      name: "unit",
      include: ["tests/unit/**/*.test.ts", "src/**/*.test.ts"],
      environment: "node",
      setupFiles: ["tests/helpers/blockNetwork.ts"],
      env: { ...env, DATABASE_URL: "postgresql://unit-tests-must-not-touch-db@127.0.0.1:1/none" },
    },
  },
  {
    resolve: { alias },
    test: {
      name: "integration",
      include: ["tests/integration/**/*.test.ts"],
      environment: "node",
      setupFiles: ["tests/helpers/blockNetwork.ts"],
      globalSetup: ["tests/helpers/integrationGlobalSetup.ts"],
      // Integration tests share one database; run all files in a single fork, serially.
      pool: "forks",
      poolOptions: { forks: { singleFork: true } },
      env: {
        ...env,
        DATABASE_URL: env.TEST_DATABASE_URL ?? "",
        DIRECT_URL: env.TEST_DATABASE_URL ?? "",
      },
      testTimeout: 20_000,
      hookTimeout: 60_000,
    },
  },
]);
