---
name: workflow-preferences
description: "How the user wants Claude Code to work - branches, plans before code, security rules"
metadata:
  node_type: memory
  type: feedback
  originSessionId: acaa4621-5d7e-481e-a4d1-0e420e311ef1
  modified: 2026-09-24T12:39:14.898Z
---

- One feature/fix per request — don't bundle multiple changes
- Work on a Git branch per feature (Vercel gives preview links for branches)
- **A worktree does not carry the gitignored files.** `scripts/petpooja-config.json`, `scripts/google-service-account.json`, `scripts/google-oauth-client.json` and `scripts/atelier-hr-drive-*.json` are gitignored, so a fresh worktree has none of them, and `test:finance-routes` then dies inside `lib/googleSheetsService.js` with a credentials error that looks nothing like the real cause. Copy them in before running a suite that touches Google. The `.env` files need copying too.
- Ask for a plan before writing code for anything non-trivial
- **NEVER** expose Supabase `service_role` key in chat or commits — keep in env settings only
- Re-check RLS policies after any schema change involving employee/sensitive data
- Take Supabase backup before schema changes (column renames, drops, type changes)
- Explain every change in plain English: what changed, what could break, how to undo
- Set up separate test Supabase project for experimentation; only apply to live after review
- **The repository is PUBLIC** (`github.com/jackshcn1/atelier-hr`) — it is public because that is what makes the GitHub Actions minutes free, and the hosted sync depends on it. **So no figure of the owner's own business goes into the code**: not in a test file, not in a migration, not in a comment. The checks use their own numbers and check the owner's rows for arithmetic *without repeating what they are*. The owner's aggregates are fine in `memory/` (which is where the findings live) and nowhere else. This is the same rule as the bank statement: **the statement itself never comes into the repository.**
- **A test that counts "everything" has to count what the page shows.** A check that compared the bills the route returned against every row in `expenses` sat quiet until a platform charge — a cost, not a bill — made the two disagree. **The check and the route must use the same rule**, so the two cannot drift apart.

**Why:** User has no coding background, so needs clear explanations and safety rails. Production data = real employee records.
**How to apply:** Before any work: explain plan → get approval → work on branch → explain results. Before DB changes: backup reminder. After changes: plain-English summary.

Related: [[user-profile]], [[project-atelier-hr]]
