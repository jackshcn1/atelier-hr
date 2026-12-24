/**
 * lib/tools.js — the toolbox, in one list.
 *
 * The owner asked for this: **the tools an employee actually uses, in one
 * window, as a main module.** So the tools are gathered here — the quote book,
 * the bill entry, the petty cash float, the feedback form, the checklists and
 * the tasks — and both the navigation and the module's own landing page read
 * this list, so the two cannot disagree about what is in the toolbox.
 *
 * **Each tool still lives where it lived.** Nothing is moved into the toolbox
 * except the quote book, which the owner asked to bring in from being a main
 * module of its own. Every other tool keeps its own page in its own module,
 * and the toolbox is the one place to find them all.
 *
 * The page of a tool is still the page of that tool — the toolbox holds links,
 * not a second copy of the work.
 */

/**
 * The tools, in the order a person on the floor would reach for them.
 *
 * `perms` is the access the tool needs. A tool the person may not open is not
 * offered — on the landing page or in the menu — so the toolbox and the
 * access agree.
 *
 * @type {Array<{
 *   key: string, title: string, subtitle: string, description: string,
 *   href: string, lives: string, perms: string[],
 *   also?: Array<{href: string, label: string, perms: string[]}>
 * }>}
 */
export const TOOLS = [
  {
    key: 'quotes',
    title: 'Quotes',
    subtitle: 'B2B Proformas',
    description:
      'Raise a proforma quote for a corporate customer — numbered, printed to PDF, and ready to send.',
    href: '/quotes',
    navLabel: 'All Quotes',
    lives: 'This module',
    perms: ['view_quotes'],
    also: [
      { href: '/quotes/new', label: 'New Quote', perms: ['manage_quotes'] },
    ],
  },
  {
    key: 'invoice_entry',
    title: 'Invoice Entry',
    subtitle: 'Bills & Expenses',
    description:
      'Type a bill the restaurant has been given. The accountant’s sheet is the record, and the books follow it.',
    href: '/finance/invoice-entry',
    lives: 'Finance',
    perms: ['enter_bills'],
  },
  {
    key: 'petty_cash',
    title: 'Petty Cash',
    subtitle: 'The Cash Float',
    description:
      'Load money into the float, record what was spent out of it, and see what is left in the drawer.',
    href: '/finance/invoice-entry/petty',
    lives: 'Finance',
    perms: ['enter_bills'],
  },
  {
    key: 'record_feedback',
    title: 'Record Feedback',
    subtitle: 'On The Floor',
    description:
      'Write down what the customer said. It goes into the feedback sheet, and the books follow it.',
    href: '/customers/feedback/new',
    lives: 'Customers',
    perms: ['record_feedback'],
  },
  {
    key: 'checklists',
    title: 'Checklists',
    subtitle: 'Opening & Closing',
    description:
      'The daily opening, closing and hygiene checklists — the ones that have to be done, every day.',
    href: '/checklists',
    lives: 'Operations',
    perms: ['view_checklists'],
  },
  {
    key: 'tasks',
    title: 'Tasks',
    subtitle: 'Who Is On It',
    description:
      'The work delegated to people, and where each one stands.',
    href: '/tasks',
    lives: 'Operations',
    perms: ['view_tasks'],
  },
  {
    key: 'stock_counting',
    title: 'Stock Checking',
    subtitle: 'Count The Racks',
    description:
      'Scan each item as you count it, type what is in the rack, and see the variance against what Petpooja believes it holds.',
    href: '/stock',
    navLabel: 'Stock Checking',
    lives: 'This module',
    perms: ['view_stock_counting'],
  },
  {
    key: 'logbook',
    title: 'Logbook',
    subtitle: "The Day's Record",
    description:
      'The things that are not part of the daily routine — what anybody wrote down, the assets that came in, a status that moved, and the maintenance that was completed.',
    href: '/operations/logbook',
    lives: 'Operations',
    perms: ['view_logbook'],
  },
  {
    key: 'reorder',
    title: 'Re-ordering',
    subtitle: 'What Should Be On Its Way',
    description:
      'What to order of each vendor, worked out from what we use, what is in the rack, and how long the vendor takes — and the purchase order it becomes.',
    href: '/operations/reorder',
    navLabel: 'Re-ordering',
    lives: 'Operations',
    perms: ['view_reorder'],
  },
  {
    key: 'barcode_printing',
    title: 'Barcode Printing',
    subtitle: 'Labels For The Shelf',
    description:
      'Pick an item, choose the roll in the printer, and print labels with its code, its price and the MRP.',
    href: '/barcode-printing',
    lives: 'This module',
    perms: ['view_barcode_printing'],
  },
];

/**
 * The tools a person may open, given their profile.
 *
 * A tool they may not open is not offered — so the toolbox never shows
 * something they would be refused at the door of.
 *
 * @param {object|null} profile
 * @param {Function} can — the `can()` from `lib/permissions.js`
 * @returns {Array<object>}
 */
export function toolsFor(profile, can) {
  return TOOLS.filter(tool => tool.perms.some(perm => can(profile, perm)));
}

/**
 * Every permission the toolbox needs — so a page can ask "may this person open
 * any of it?" without walking the list.
 */
export const TOOL_PERMS = [
  ...new Set(TOOLS.flatMap(tool => tool.perms)),
];

/**
 * The tools as the menu wants them: a flat list of links, each with the
 * permission it needs.
 *
 * **Built from the same list**, so the menu and the landing page can never
 * offer different tools.
 *
 * The toolbox itself is the first link — a menu with only its contents and no
 * home is a menu with nowhere to go.
 *
 * @returns {Array<{href: string, label: string, perm?: string, perms?: string[]}>}
 */
export function toolNavLinks() {
  return [
    { href: '/tools', label: 'All Tools', perms: TOOL_PERMS },
    ...TOOLS.flatMap(tool => [
      { href: tool.href, label: tool.navLabel || tool.title, perm: tool.perms[0] },
      ...(tool.also || []).map(link => ({
        href: link.href,
        label: link.label,
        perm: link.perms[0],
      })),
    ]),
  ];
}
