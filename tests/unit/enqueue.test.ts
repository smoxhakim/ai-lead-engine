import { describe, expect, it, vi } from "vitest";

const batchTrigger = vi.hoisted(() => vi.fn(async () => ({ batchId: "batch_test", runCount: 1, publicAccessToken: "x" })));
vi.mock("@trigger.dev/sdk", () => ({ tasks: { batchTrigger } }));

const { enqueueSourceRuns } = await import("@/lib/discovery/enqueue");
const { ConfigError } = await import("@/lib/env");

describe("enqueueSourceRuns (Trigger.dev SDK mocked)", () => {
  it("does nothing for an empty plan", async () => {
    expect(await enqueueSourceRuns([], "manual")).toEqual({ batchId: null, sourceIds: [] });
    expect(batchTrigger).not.toHaveBeenCalled();
  });

  it("refuses to enqueue without TRIGGER_SECRET_KEY", async () => {
    vi.stubEnv("TRIGGER_SECRET_KEY", "");
    await expect(enqueueSourceRuns(["s1"], "manual")).rejects.toBeInstanceOf(ConfigError);
    expect(batchTrigger).not.toHaveBeenCalled();
  });

  it("enqueues one run per source, serialized per source, with a double-click guard", async () => {
    vi.stubEnv("TRIGGER_SECRET_KEY", "tr_dev_test");
    const result = await enqueueSourceRuns(["s1", "s2"], "manual");
    expect(result).toEqual({ batchId: "batch_test", sourceIds: ["s1", "s2"] });
    expect(batchTrigger).toHaveBeenCalledWith("discovery.run-source", [
      expect.objectContaining({
        payload: { sourceId: "s1", trigger: "manual" },
        options: expect.objectContaining({ concurrencyKey: "s1", idempotencyKey: "manual-run:s1", idempotencyKeyTTL: "2m" }),
      }),
      expect.objectContaining({ payload: { sourceId: "s2", trigger: "manual" } }),
    ]);
  });
});
