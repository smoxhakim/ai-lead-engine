# Fixtures — SAMPLE / TEST DATA ONLY

Everything in this folder was **written by hand** for offline testing. None of it was
collected from Craigslist, Reddit, or any other platform, and none of it describes real
people, posts, or customers. Posting ids are deliberately fake (`000000xxxx`).

- `craigslist/` — markup shaped like Craigslist's RSS 1.0 feed, static search page and a
  posting page. The shape follows Craigslist's public format but has **not** been verified
  against live pages (live access is blocked pending a written license).
- `reddit/` — JSON shaped like a Reddit Data API search `Listing`, per Reddit's public API
  docs. Not verified against the live API (pending Reddit's written approval).
- `sample-classifications.json` — hand-written classification results used only by
  `npm run sample:load -- --fixture-classifier`, so the dashboard can be exercised without
  an OpenAI key. These are NOT AI outputs.

When loaded into a database (`npm run sample:load`), sample items get `sample://` URLs and
a source named "SAMPLE DATA …", and the dashboard/digest label them as sample data.
