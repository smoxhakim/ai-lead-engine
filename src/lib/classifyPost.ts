import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { createOpenAIClassifier, type LlmClassifier } from "./classification/openai";
import { classificationSchema, type Classification } from "./classification/schema";

/**
 * Thin, provider-swappable classification interface (ARCHITECTURE.md:
 * "Swappable provider via a thin internal classifyPost() interface").
 *
 * Order of operations: normalized content hash → ClassificationCache lookup →
 * LLM call only on a miss → validate → write cache. Reposted/identical text is
 * never paid for twice.
 */

export type { Classification } from "./classification/schema";
export { passesKeywordPrefilter } from "./classification/prefilter";

export interface ClassifyOutcome {
  result: Classification;
  cached: boolean;
  contentHash: string;
  modelVersion: string;
}

/** Hash of text normalized so trivial differences (case, spacing, URLs) still hit the cache. */
export function contentHashFor(rawText: string): string {
  const normalized = rawText
    .normalize("NFKC")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return createHash("sha256").update(normalized).digest("hex");
}

let defaultClassifier: LlmClassifier | undefined;
function getDefaultClassifier(): LlmClassifier {
  defaultClassifier ??= createOpenAIClassifier();
  return defaultClassifier;
}

export async function classifyPost(
  rawText: string,
  deps: { llm?: LlmClassifier } = {},
): Promise<ClassifyOutcome> {
  const llm = deps.llm ?? getDefaultClassifier();
  const contentHash = contentHashFor(rawText);

  const cached = await db.classificationCache.findUnique({ where: { contentHash } });
  if (cached && cached.modelVersion === llm.modelVersion) {
    const parsed = classificationSchema.safeParse(cached.result);
    if (parsed.success) {
      return { result: parsed.data, cached: true, contentHash, modelVersion: llm.modelVersion };
    }
  }

  const parsed = classificationSchema.safeParse(await llm.classify(rawText));
  if (!parsed.success) {
    throw new Error(`Classifier output failed validation: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  }

  const data = { modelVersion: llm.modelVersion, result: parsed.data as unknown as Prisma.InputJsonValue };
  await db.classificationCache.upsert({
    where: { contentHash },
    create: { contentHash, ...data },
    update: data,
  });

  return { result: parsed.data, cached: false, contentHash, modelVersion: llm.modelVersion };
}
