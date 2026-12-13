# Instructions for Claude — AI Lead Engine

## Git and pull requests (set by the repo owner, 2026-12-13)

- **Only commit and push branches.** Never commit or push to `main`.
- Start every change on a new branch cut from an up-to-date `main`, with a descriptive name (for example `fix/...`, `feat/...`, `docs/...`).
- **Never open, approve or merge a pull request** — not with any CLI, the GitHub website, the API or a browser. The owner opens and merges every PR.
- Do not install the GitHub CLI (`gh`).
- **After each push, report:**
  1. The branch name.
  2. A pre-filled PR link the owner can open with one click:
     `https://github.com/smoxhakim/ai-lead-engine/compare/main...<branch>?expand=1&title=<url-encoded title>&body=<url-encoded description>`
     The description says what changed and why, which checks ran with their exact results, and anything that is not verified.
