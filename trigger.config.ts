import { prismaExtension } from "@trigger.dev/build/extensions/prisma";
import { defineConfig } from "@trigger.dev/sdk";

// Trigger.dev v4 project config. v3 is shut down on Trigger.dev Cloud, so the
// scaffold's v3 SDK was upgraded to v4 (same tool, same architecture).
// Set TRIGGER_PROJECT_REF (Project settings page) before `npm run trigger:dev` / deploy.
export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "",
  dirs: ["./trigger"],
  maxDuration: 300,
  retries: {
    enabledInDev: false,
    default: { maxAttempts: 3, minTimeoutInMs: 1_000, maxTimeoutInMs: 10_000, factor: 2 },
  },
  build: {
    extensions: [
      prismaExtension({
        mode: "legacy", // Prisma 5.x
        schema: "prisma/schema.prisma",
        directUrlEnvVarName: "DIRECT_URL",
      }),
    ],
  },
});
