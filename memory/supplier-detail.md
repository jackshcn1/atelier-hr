# The supplier list, and one supplier in full

**Finance → Suppliers** is the list: who the restaurant buys from, and what is
still owed to each of them. Every supplier on it opens onto its own page, which
shows the details on file, the invoices still due, the whole invoice history and
the debit notes on file.

## One supplier is one supplier, however it is spelled

A bill carries its supplier's name as text, and the same supplier can be written
more than one way. `lib/vendorName.js` is the one rule, and it is applied to
**both** sides of every comparison — the name on the bill and the name on the
supplier list. It:

- strips a trailing bracketed tag (`COCHIN LIMRA SALES [BR]`) and a trailing
  legal form (`S IBRAHIM & CO`);
- ignores case, punctuation and spacing;
- **joins up initials written apart** — `K R Agency` is `KR Agency`.

That last rule was added on 1 December 2026. The agency was two rows on the
books: `KR Agency` (six bills) and `K R Agency` (one bill, invoice 5781). The
owner had merged the two on 27 November by hand — but the merge moved the bills
by their **exact text**, and the night's pull then wrote the sheet's spelling
back over it, so the split came back the next morning.

**The rule is deliberately conservative.** It does not guess that two
different-looking names are the same company — a missing apostrophe
(`Baker's Hub` / `Bakers Hub`) is a judgement the owner makes, and
`scripts/merge-vendor-duplicates.mjs` is where those pairs are recorded.

## A correction has to be made in the sheet as well as in the books

The sheet is the record for the owner's own bills, and the night's pull reads
it. So when a bill's supplier name is wrong, fixing the row in the books is not
enough — the pull writes the sheet's spelling back the next night. The
correction is made in **both** places: the `Supplier` cell on the sheet and the
row in the books.

## A credit note is not a bill, and is not netted off what is owed

A debit note is goods sent back: money coming back, not something owed. So it
is counted on its own — never quietly reduced from the payable.

This is the rule the Bills page, the "money owed to suppliers" panel and the
supplier list all go by, so the three figures are the same figure. Before
1 December 2026 the Suppliers page netted the credits off what was owed, and
said **₹13,15,165** while the panel said **₹16,02,371** — the difference was
exactly the ₹2,87,206 of credit notes. It also counted credit notes as bills
(2,716 bills where the panel counted 415 unpaid bills).

## The supplier's own page

`/finance/vendors/[id]` — read by `app/api/finance/vendors/[id]/route.js`, which
finds the supplier's bills by the **normalised** name, so every spelling of the
supplier's bills lands on the same page.

It shows:

- **still owed** — the invoices that have not been paid, at their full amount.
  This is the figure the panel carries for that supplier, so the two cannot
  disagree;
- **the invoices still due**, invoice by invoice, with the invoice file;
- **the adjustment against the credit notes** — what is owed, less the credit
  notes on file, and what is left once the returns are set off. The note says
  plainly that the books count the full amount, because a credit is a claim on
  the supplier rather than a reduction of what is owed;
- **the invoice history** — every bill, newest first, with how it was paid and
  where it came from;
- **the debit note history** — every credit note.

A supplier's **GST number** is on the `vendors` table (`gst_number`, added
1 December 2026). It is typed in on the Suppliers page, which is where a
supplier is added and edited — the supplier's own page only shows it.
