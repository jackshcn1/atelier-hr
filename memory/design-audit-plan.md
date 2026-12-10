---
name: design-audit-plan
description: "The owner's plan for the Atelier HR interface — build every page first, then run one design audit over them with the unslop skill."
metadata:
  node_type: memory
  type: project
  modified: 2026-11-27T10:38:00.000Z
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

Related: [[tech-stack-atelier]], [[project-atelier-hr]]
