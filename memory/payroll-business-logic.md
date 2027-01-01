---
name: payroll-business-logic
description: Petpooja-based payroll calculation formula — do not change without asking
metadata:
  node_type: memory
  type: project
  originSessionId: acaa4621-5d7e-481e-a4d1-0e420e311ef1
  modified: 2026-09-24T12:39:02.572Z
---

**DO NOT CHANGE WITHOUT ASKING THE USER.**

- Pay period: 20th of previous month → 19th of current month, paid on 1st of following month
- Per-day salary = fixed salary ÷ total calendar days in period
- Standard hours/day = 10 (exception: employee code 15 "Nayana" = 9 hours)
- 4 paid weekly offs/month; unused ones forfeited, not paid extra
- No overtime pay
- Effective days = hours worked ÷ standard hours/day, rounded to nearest whole day, capped at days actually marked present
- Weekly offs lost in blocks of 7 absent days beyond 4-day allowance: 5–11 extra absent = −1 off, 12–18 = −2, etc.
- Mid-period new joinees flagged for manual review, not auto-calculated
- Variable pay entered manually per employee (auto-calc is future work)
- Always show final verification table before saving payroll numbers

**Employee ID** = Petpooja code (entered in Petpooja first, that code is used here).

**Why:** This is the core payroll logic matching the restaurant's actual pay practices. Changing it incorrectly means wrong paychecks.
**How to apply:** When touching payroll code, verify every calc step against these rules. Ask before modifying any formula.

Related: [[project-atelier-hr]], [[salary-split-logic]]

---

## The sheet is wider than the page — so two columns are pinned

**The summary sheet has 18 columns and does not fit the page.** It is about
1,700px wide inside a 990px box, so it scrolls sideways, and **the last five
columns sit off the right edge of the screen** — including the per-employee
"Final Net Pay". On macOS and Windows the scrollbar is hidden, so the sheet
looks complete. The owner's words on 29 Dec 2026: *"I'm seeing the 'Total
payable' amount but not the breakdown per employee as required."*

**Nothing was missing from the data or the code.** The breakdown was there and
was never on screen. The fix is therefore about **what a reader can see**, not
about what the database holds.

**The rule now in force:**

- **Name is pinned to the left** (`sticky left-0`) and **Final Net Pay is
  pinned to the right** (`sticky right-0`) — those are the two columns a
  reader must never lose, because they are the identity of the row and the
  money in it. A sticky cell carries its own **opaque** background
  (`bg-surface`, or `bg-warn-wash` on a mid-period joinee's row), or the
  scrolled content shows through it.
- **The footer's "SUM TOTAL PAYABLE" is pinned left and the total pinned
  right**, so the sheet's own total travels with the column it belongs to.
- **The total carries its working** under the sheet — `Fixed ₹X + Variable ₹Y
  + Bonus ₹Z − Deductions ₹W − Prior payouts ₹V = ₹N across N employees` —
  so the figure can be read without opening the sheet.
- The sheet **says it scrolls**, because a reader who cannot see the scrollbar
  would otherwise believe the sheet is the whole of it.

**Checked by `npm run test:payroll-sheet`** — it uploads the attendance of a
saved payroll run, calculates, and asserts that every employee's name and
every employee's net pay are inside the visible box **at both ends of the
scroll**, and that the total is the sum of the figures on screen.

**When the sheet grows another column**, the check will say so rather than let
the columns drift off the edge again.

Related: [[finance-thousand-row-rule]], [[salary-split-logic]]
