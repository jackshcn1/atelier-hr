---
name: code-graph
description: "The project's knowledge graph — what graphify indexes, how to query it, when to refresh it, and what it cannot tell you."
metadata:
  node_type: memory
  type: project
  modified: 2026-11-27T11:45:00.000Z
---

# The Code Graph

**The project has a knowledge graph of itself, built by `graphify`. It holds the
code, the database schema, the business rules and the project notes together, so
one question can be answered against all four.**

**Where it is:** `graphify-out/graph.json` (gitignored — it is a local build
artifact, never committed). The MCP server `graphify` is wired to it in
`.mcp.json`, and the CLI `graphify` works in the project root.

**What is in it (as of 27 Nov 2026):** 2,085 nodes, 4,065 edges, 166 named
communities. 1,629 code nodes, 350 concept nodes, 88 rationale nodes, 17
document nodes, 1 image node. **98% of the edges are EXTRACTED** — a
relationship stated outright in the source. The other 2% are INFERRED, and they
are all cross-document links between two notes that plainly concern each other.

**What it covers:** the app (`app/`), the libraries (`lib/`), the sync scripts,
the tests, **the whole database schema** (the `.sql` files in `supabase/`), and
**every project note** — `memory/*.md`, `CLAUDE.md`, `AGENTS.md`, `README.md`,
`tasks/`. The business rules are joined to the code that implements them: a
query for "how a bill is marked paid" returns the rule from `CLAUDE.md`, the
functions in `lib/invoiceSheet.js`, the page in `app/finance/bills/page.js` and
the test that holds it in place, in one answer.

## How to use it

- **`graphify query "<question>"`** — the everyday call. It reads `.graphifyrc`
  for the project's defaults: a **1,500-token budget** and **depth 2**, so a
  query can never flood the context. When it truncates, it says how much to
  raise the budget to.
- **`graphify affected "<symbol>"`** — reverse traversal. Use it **before**
  changing a shared function: this is what a bill is marked paid on the sheet,
  what breaks if `normalizePaymentStatus()` changes, which code touches a
  table. This is the question that normally costs the most reading.
- **`graphify path "A" "B"`** — how one thing reaches another.
- **MCP tools** — `query_graph`, `get_node`, `get_community`, `shortest_path`,
  `affected`, `god_nodes`, `graph_stats`. The same graph, from inside a session.

**Query discipline is what makes it cheap.** The benchmark measures **67.8x
fewer tokens per query** than reading the corpus (139,000 tokens naive → ~2,049
per query). It saves credit on **finding**; it does not save it on
**understanding**.

## The rules that keep it honest

1. **The graph says where, not what.** It tells you a function exists and who
   calls it. It does not tell you what the logic does. **Always read the file
   before editing it.**
2. **It is a snapshot.** It records `built_at_commit`. Compare it with HEAD
   before trusting it; a stale map that still looks complete is worse than no
   map.
3. **Refresh after a batch of edits:** `graphify update .` re-extracts the code
   with no LLM cost, and keeps the note layer — the semantic nodes survive the
   update (verified: 456 of them, before and after). The build config is
   `code_only: false`, so the note layer is kept; a `code_only: true` build
   would wipe it on the next update.
   **One thing to know:** an update re-clusters, so the community set shifts and
   the names drift with it — graphify re-derives the changed ones from their hub
   node. When the community set has moved a lot, re-run the naming pass rather
   than trusting the drifted names.
4. **A new note is only half in the graph until the note pass runs.** The
   markdown extractor picks up a new `.md` file's headings immediately, but the
   concepts inside it need the semantic pass. Run the AI-assisted update when a
   note has changed materially.
5. **The notes are the rule layer, not a copy of it.** `memory/*.md` stays the
   source of truth. The graph is a map of it. When they disagree, the note wins
   and the note gets fixed.

## What it cannot tell you

- **Live database state.** The schema in the graph comes from the `.sql` files
  in the repo — the bootstrap dump and the migrations. Introspecting the live
  database would need the project's DB password, which is **not** on this
  machine (the Supabase CLI's dump also needs Docker). To go further, get the
  DB password and run `graphify extract --postgres <dsn>`.
- **The rules themselves.** A note says what the rule is; the graph says where
  it lives and what it touches. The *judgment* still comes from the note.

## Renaming the communities

The communities carry real names — "Employee schema columns", "Exit clearance
rules", "Petty cash categories" — so `get_community` returns something a person
can read. **`graphify label` cannot rename them here**: it needs an LLM backend
and no `GEMINI_API_KEY` is set on this machine, so it falls back to a name
derived from the hub node.

To re-name them, the working method is: read the community summaries out of
`.graphify_analysis.json`, name each cluster by hand, and write the result to
`graphify-out/.graphify_labels.json` as `{"<community id>": "<Name>"}`. A
rebuild then writes that name onto every node in the community.

## The configuration that makes it work

| File | What it does |
|---|---|
| `.graphifyrc` | The query budget and depth every query inherits. Committed, so every session and every teammate gets it. |
| `.graphifyignore` | Keeps the corpus clean: the agent skills under `.agents/` and `.skills/`, `.claude/`, `.next/` and `node_modules/` are not project code and would otherwise flood every query. |
| `.gitignore` | `/graphify-out/` — the graph is a local artifact. `/.skills/` — copies of globally installed skills. |

**One dependency worth knowing:** `tree-sitter-sql` must be installed in
graphify's own Python (`uv pip install --python
/Users/claude/.local/share/uv/tools/graphifyy/bin/python tree-sitter-sql`).
Without it the extractor returns **zero nodes for every `.sql` file**, silently
— and the entire database schema goes missing from the graph while the build
still reports success.

Related: [[project-atelier-hr]], [[tech-stack-atelier]], [[database-access-and-migration-state]]
