---
name: design-audit-plan
description: "The owner's plan for the Atelier HR interface — build every page first, then run one design audit over them with the unslop skill. The HR module's audit was done on 12 Dec 2026; the remaining modules still owe theirs."
metadata:
  node_type: memory
  type: project
  modified: 2026-12-12T09:10:00.000Z
---

# The design audit comes at the end, not page by page

**The owner decided on 27 Nov 2026: build the pages first, then run one design
audit across them with the `unslop` skill.**

**Why:** polishing each page as it is built lets the visual language drift page
to page, and every page gets judged before there is anything to judge it
against. One audit at the end sees the whole set at once, and the direction is
decided once instead of eleven times.

**How to apply:**
- Do not open a design pass on a single page while pages are still being built.
  Fix what is plainly broken and leave the visual language alone.
- When the owner says the pages are done, run `unslop` over them: audit for the
  slop signs, write the five-line direction, get the owner's sign-off, then
  work the nine passes in order — spacing, colour, icons, copy, type, layout,
  details, visuals, motion.
- **The Atelier theme is the brand to keep**, not something to replace: Newsreader
  for titles and figures, Inter for UI text, and the utility classes in
  `app/globals.css` (`.panel`, `.btn-primary`, `.pill-good`, `.figure`,
  `.hairline-list`). Unslop must build the direction around that, not invent a
  new palette.
- The standard to audit against: one bright element per screen, quiet chrome,
  one accent, no emoji in the interface, one icon set, no uppercase tracked
  labels, no hue gradients or glows, and every spacing value on the 4px grid.

## The HR module's audit was done on 12 Dec 2026

**The direction was not in question** — the owner asked for the HR module to be
brought onto the same design language as the rest of the site, so the audit was
a **match-to-an-existing-system** pass, not a new direction. Twenty-eight pages
were brought onto the tokens: Employees (directory, record, onboarding,
appraisal, work certificate), Org Chart, Payroll (calculation, processing,
variable pay, attainment), Payslips and My Portal, Documents (library, reader,
the two policy documents), Recruitment, the interview form, Exit Clearance, and
the three HR-domain Settings pages.

**What "on the language" means concretely** — the tokens are in
`tailwind.config.js` and the classes in `app/globals.css`, and every page now
uses them:
- The default Tailwind palette (`gray-`, `blue-`, `green-`, `red-`, `amber-`)
  and hardcoded hex are **gone** from the markup. What hex remains is inside
  `<style jsx global>` print stylesheets and document-prose CSS, where the
  values *are* the token hexes written out, because stored HTML and printed
  pages cannot carry Tailwind classes.
- **Zero emoji.** 387 of them were in the module. `✓` `✕` `✗` remain — those are
  text characters, not emoji, and the site already used them.
- Radii are 2px (`rounded-card`) and 3px (`rounded-control`); `rounded-full`
  only on avatars, dots and pills. Flat panels carry **no shadow** — the
  hairline does the work. `shadow-float` is for things that genuinely float.
- The page frame is the same on every page: `.page-head`, a serif
  `.page-title`, one-sentence `.page-purpose`, the primary action on the right.
- One accent figure per page; terracotta is rationed.

**The pass changed no behaviour**, and that was verified rather than assumed —
see [[design-audit-verification]].

## Still owed

- **Tasks** (`/tasks`) and **Checklists** (`/checklists`) were built before the
  design lock-down and still carry the old palette and inline styles. They are
  Operations pages, so they were outside the HR audit — but they are the same
  debt, and the owner may want them done.
- `/marketing`, `/export`, `/settings/users` and `/settings/job-descriptions`
  are already on the tokens.

## A real defect found while auditing, and not fixed

**`/interview/<token>` cannot be opened by the candidate it was sent to.**
`middleware.js` sends every visitor without a session to `/login`, and its
public list has only ever held `/privacy`, `/terms` and `/api/auth/*` —
`interview` has never been in it. So an anonymous request to an interview link
returns a 307 to `/login`, and the interview form the recruitment pipeline
sends out is unreachable. The page itself is session-independent: its data read
works with the anon key, so the fix is one line in `middleware.js`.

**This was found on 12 Dec 2026 during the design audit and deliberately left
alone** — fixing it changes what the app exposes, which is a decision for the
owner, not a styling question. It is pre-existing (the interview page landed
5 Oct 2026 and the gate has always applied) and is **not** a regression from
the design pass.

Related: [[tech-stack-atelier]], [[project-atelier-hr]]
