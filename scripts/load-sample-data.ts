/**
 * SAMPLE DATA loader (development only).
 *
 *   npm run sample:load                        # classifies with OpenAI (needs OPENAI_API_KEY)
 *   npm run sample:load -- --fixture-classifier  # hand-written labels, no AI, no network
 *
 * Loads the hand-written fixtures under /fixtures into the default organization as
 * clearly labeled sample data (disabled "SAMPLE DATA" sources, sample:// URLs).
 * Makes no requests to Craigslist or Reddit. Safe to re-run (existing items are skipped).
 */
import { db } from "../src/lib/db";
import { findDefaultOrgId, loadSampleData } from "../src/lib/sampleData";

async function main() {
  const fixtureLabels = process.argv.includes("--fixture-classifier");
  const orgId = await findDefaultOrgId();
  const result = await loadSampleData(orgId, { fixtureLabels });
  console.log(
    `Loaded ${result.itemsNew} new SAMPLE raw items (${fixtureLabels ? "hand-written fixture labels — not AI" : "OpenAI classification"}).`,
  );
  console.log("Outcomes:", result.outcomes);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
