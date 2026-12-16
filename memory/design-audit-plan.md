---
name: design-audit-plan
description: "The owner's plan for the Atelier HR interface — build every page first, then run one design audit over them with the unslop skill. The HR module's audit was done on 12 Dec 2026; the shadow sweep across the whole site was done on 16 Dec 2026; the remaining modules still owe theirs."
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

## Tasks, Checklists and the sign-in door were done on 12 Dec 2026

The same pass, in the same PR (#172, commit `cc81404`). **Tasks** and
**Checklists** were Operations pages built before the lock-down and were
outside the HR audit; they carried the old palette, a bespoke inline-style
system and emoji on every label. The **login** and **reset-password** pages
were done with them, because they are the door an employee meets before they
are let in at all and they were still a white box with a drop shadow.

What changed there, in the house terms: the hub switcher and the checklist
tabs are quiet underlines with a terracotta rule; the filter chips are one
shape (near-black when chosen, quiet when not); a priority is carried by the
house status colours, not a coloured dot; the task card is a flat hairline
panel (red wash when overdue, quiet page wash when done, good wash on a
finished subtask); the progress rule uses `.meter`.

## Still owed

**The colour was finished on 12 Dec 2026; the shadows were not.** The owner
was asked to choose how far to take a sweep of all 88 pages and picked "just
the worst of it — the default palette and the last emoji, leave the shadows".

That turned out to be bigger than the 61 Tailwind classes it looked like. The
site was carrying **two** old palettes:

- Tailwind's own default (`text-gray-400`, `bg-amber-50`, `text-emerald-700`)
  — 61 classes on 12 files
- a **hand-rolled warm palette written as arbitrary Tailwind values**
  (`text-[#6b635c]`, `bg-[#f6f4f2]`, `text-[#8b6f4e]`) — about 760 references
  on 32 pages. This one never showed up in a sweep for Tailwind classes,
  because it is not one. It is the reason the half of the site that had not
  been converted looked like a different application.

Both are gone. Every page now uses the tokens in `tailwind.config.js`, and
**the whole of `app/` holds no hex in a class and no colour in an inline
style**. Four shared components carried the old palette too and were
converted with the pages: `FinanceDashboard`, `MultiSelect`, `SupplierPicker`
and `StarRating`.

Two decisions worth keeping:

- **The old bronze did three jobs at once** — it was an accent in one place,
  a breadcrumb in the next and a caption in the third — so it could not be
  mapped by colour alone. It was decided from the class string it sat in: a
  link (underlined, or an "Open →" affordance) became `text-accent`, and an
  uppercase eyebrow or any quiet detail became `text-ink-muted`.
- **The nine module dots on the home page were removed.** They were nine
  different hues, one per module, which is exactly the hue variety the house
  forbids. The module landing pages have no dot, so the home page now matches
  them.

**The shadows were swept on 16 Dec 2026 — nothing is owed now.** The owner
was first asked to choose how far to take a sweep of all 88 pages and picked
*"just the worst of it — the default palette and the last emoji, leave the
shadows"*, so the colour went and the shadows stood. On 16 Dec, after looking
at the live site and saying he still saw no change, he asked for the rest:
**flat panels everywhere**, the hairline doing the work.

What the sweep did, across the whole site — every page and shared component:

- **Every flat panel and card lost its shadow.** The old language was a drop
  shadow on a card, which made a flat surface read as a thing floating above
  the page.
- **The modals and the dropdown menus kept one** — `shadow-float`, which is
  the house's only shadow (`tailwind.config.js` defines no other) and is for
  things that genuinely float. The old `shadow-2xl` and `shadow-lg` became it.
- **The hover lift went.** Six card grids (the six module landing pages) rose
  by half a pixel on hover; they now answer the pointer with their **hairline**
  (`hover:border-accent/40 transition-colors`), which is the pattern the
  converted pages already used.
- **The panels sit on the house surface.** `bg-white` — 175 places, which was
  overriding `.panel`'s own `bg-surface` with a colder white — became
  `bg-surface`, and the inputs that carried it match `.field`.
- **The house radius.** `rounded-2xl` and `rounded-xl` became `rounded-card`;
  a legend dot became `rounded-full`.

**What was deliberately left:** the three **document sheets** — the quote, the
payslip and the petty-cash voucher. They are a sheet of paper on a desk, not a
panel, and their shadow is already switched off in `@media print` so the
printer sends a clean page.

**The day-closing module joined the sweep on 16 Dec 2026.** It was written
after the sweep had been made — six pages that landed on `main` between
14 and 16 Dec — and it kept the two habits the sweep was about: a panel
with `shadow-sm` on it, and a panel left on `bg-white` rather than on the
house surface. They are the owner's most-used pages, so leaving them would
have meant the first thing he saw after the sweep went out was a row of
shadowed panels saying the sweep had missed. **A sweep is not done when the
branch is merged; it is done when the newest pages are on the same
language.** Any module built after a sweep must be swept before it ships.

## The two pages the gate blocked — opened on 12 Dec 2026

**`/interview/<token>` could not be opened by the candidate it was sent to.**
`middleware.js` sent every visitor without a session to `/login`, and its
public list had only ever held `/privacy`, `/terms` and `/api/auth/*` —
`interview` was never in it. An anonymous request to an interview link
returned a 307 to `/login`, and the interview form the recruitment pipeline
sends out was unreachable. The page itself was session-independent: its data
read works with the anon key, and the policies on `candidates` and
`interview_evaluations` already grant anon access (see
`20261005100000_add_recruitment_module.sql`).

**`/reset-password` had the same fault.** The login page mails the reset link
to `${window.location.origin}/reset-password`, and the middleware sent the
person who had just asked for the reset straight back to the door they had
come through.

Both were found on 12 Dec 2026, both were left alone at first — fixing them
changes what the app exposes, which is the owner's call and not a styling
question — and **both were opened on the owner's instruction the same day**.
`middleware.js` now lists `/reset-password` and `/interview/` as public.

**One thing to know about that gate.** The policy was called
`candidates_anon_read_token` and its comment said anon "can read basic
candidate info using the unique public_token", but the `using` clause was
`(true)` — so an anonymous caller could read **every** candidate row through
the REST API, and the interview page filtered by token only on the client.
That was a pre-existing looseness in the database, not a regression, and it
was left alone on 12 Dec 2026. **It was closed on 14 Dec 2026**: the anon
key may now read nothing in the recruitment module, and the sheet is served
by the server — see [[recruitment-module]].

Related: [[tech-stack-atelier]], [[project-atelier-hr]]
