---
name: design-audit-verification
description: "How to prove a design or theme pass changed no behaviour — the build, the browser checks, and the behaviour-count diff that catches what a build cannot."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-12T09:10:00.000Z
---

# Proving a design pass changed nothing but the design

A restyle of twenty-eight pages is only safe if the **behaviour** is provably
untouched. "I was careful" is not evidence. Three checks do the work.

## 1. The build — the compiler catches the broken markup

`npm run build` compiles every route, so a mangled JSX or an unbalanced tag
fails loudly. It is the one check that proves the pages still exist.

**Stop the dev server first.** Two `next dev` servers, or a `next build` beside
a running one, write over the same `.next` and leave a page that draws but
never wakes up. Stop it, `mavis-trash -- .next`, build, start it again.

## 2. The browser — the pages still render signed in

`node scripts/verify-live.mjs --path /payroll --expect "Payroll Calculation"`
loads the page past the login gate and looks for the text. **A wrong guess at
the expected text is not a failure of the page** — check the wording before
believing a FAIL, or the check teaches you nothing.

## 3. The behaviour-count diff — the check the other two cannot do

The build proves the code parses; the browser proves the page draws. Neither
proves a **column was not dropped** or **a fetch was not removed**. So compare
the working tree against HEAD on the things that carry behaviour, with the
styling stripped out first (`className=`, `style=`, and their template-literal
forms), and count:

- `<th>` — table headers
- `colSpan=` — table columns
- `<option>` and `<option … value=>` — every dropdown's choices
- `href=` and `href="/…"` — links and routes
- `fetch(` — network calls
- `.from('` — Supabase queries
- `useState(`, `useEffect(`, `useRef(`, `useCallback(`, `useMemo(` — every hook
- `can(` — permission checks
- `name="` — form field names, and `type="…"` — input types
- `onClick=`, `onChange=`, `onSubmit=` — every event handler
- `disabled=`, `checked=`, `required` — the attributes that gate a form
- `/api/…` — API routes

Any count that moved is a place to **read the diff and decide**, not a
verdict. On 12 Dec 2026 this flagged three things in the HR audit, and all
three turned out to be presentation — but none was obvious from the file names:
a card grid had become a table (content intact), a `<table>` had become a
div ledger (content intact), and a back-link had been added (consistent with
the owner's own "a directory is where everything it lists goes back to" rule).
**A count that moved is a prompt to look, not a failure.**

The second pass (Tasks, Checklists, login, reset-password) widened the signal
list to the 24 above and moved in **no place at all**. That is the strongest
result a design pass can produce.

Also check **what else changed in the tree**: no `lib/` file, no API route and
no middleware should move during a styling pass. If one did, that is the
finding.

## The emoji check

Count emoji per file, and **separate the text ticks** (`✓` `✕` `✗` `★`) from
real emoji — the ticks and the rating star are characters the site already
uses, and a check that flags them produces noise that hides the real ones. The
HR module went from 387 emoji to zero with the ticks left in place.

## A quick scan for the rest

```bash
# default Tailwind palette, big radii, shadows on flat panels, bold labels
grep -rE "(bg|text|border)-(gray|blue|green|red|amber|slate)-[0-9]|rounded-(xl|2xl|3xl)|shadow-(sm|md|lg|xl)|font-bold" app/<module>
# hardcoded hex in the markup
grep -rnE "#[0-9a-fA-F]{6}" app/<module>
# inline style blocks
grep -rc "style={{" app/<module>
```

Related: [[design-audit-plan]], [[tech-stack-atelier]]
