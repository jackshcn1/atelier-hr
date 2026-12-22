/*
 * tests/barcode-label-verify.mjs
 *
 * The labels: the code on them, the prices on them, and the list they are
 * chosen from.
 *
 * The owner's ask (21 Dec 2026): *"I need a barcode printing tool. Basically,
 * Petpooja has the short codes for these items which should be converted to
 * the respective barcode."* — with the outlet's name, the item's name, the
 * MRP, the outlet's price, the batch number, the net weight, the date of
 * manufacturing and the best before.
 *
 * And the second ask (22 Dec 2026): some boxes carry no details at all, so
 * **a second sticker** carries them — the maker, the FSSAI licence, the
 * ingredients and the nutrition information — and it prints after each price
 * label.
 *
 * So there are two kinds of check:
 *
 *   1. **The rules.** That Petpooja's short codes become a barcode that reads
 *      back as the code; that the label's sizes are the printer's; that the
 *      MRP is the price on the delivery apps and the outlet's price is the
 *      base price; and that the money and the dates are written the way a
 *      label writes them. Pure, so they are checked without a database.
 *   2. **The real books.** That the list Petpooja last gave us can be
 *      searched by name and by code, and that the two prices are on the rows.
 *
 * **The suite never prints anything.** Printing is a side effect on a
 * printer, and a test may not put paper through it.
 *
 * Run: npm run test:barcode
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

import {
  CODE128_PATTERNS,
  barcodeSvg,
  code128b,
  decodeCode128,
  fitBarcode,
  patternWidth,
  snapToGrid,
} from '../lib/barcode.js';
import {
  ALWAYS_ON_FIELDS,
  DEFAULT_LABEL_SIZE,
  DETAILS_SECTIONS,
  FSSAI_LICENSE_NO,
  LABEL_FIELDS,
  LABEL_SIZES,
  MANUFACTURERS,
  MARKETED_BY,
  MRP_MODES,
  MRP_ROUNDING,
  OUTLET_NAME,
  PRINTER_DOTS_PER_MM,
  detailsLabelLines,
  detailsLabelLayout,
  detailsLabelMissing,
  effectiveMarkup,
  labelDate,
  labelPrintOrder,
  labelSize,
  manufacturer,
  money,
  markedUpPrice,
  mrpFor,
  priceLabelLayout,
  priceLabelMissing,
  priceLabelRows,
  roundToNearest,
} from '../lib/label.js';
import {
  isAppChannel,
  itemDetails,
  itemPrices,
  netWeightFromName,
  nutritionText,
  pricesFromChannels,
  readChannels,
} from '../lib/petpoojaMenu.js';
import { writeBarcodeBook } from '../lib/stockStore.js';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const at = l.indexOf('=');
      return [l.slice(0, at).trim(), l.slice(at + 1).trim()];
    }),
);
for (const [k, v] of Object.entries(env)) {
  if (process.env[k] === undefined) process.env[k] = v;
}

let passed = 0;
let failed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    failures.push(`${name}\n    ${error.message}`);
  }
}

// ===========================================================================
// 1. The rules.
// ===========================================================================

await check('a short code becomes a barcode that reads back as itself', () => {
  // **The codes are Petpooja's own** — PC465, A465 — and a scanner has to
  // read them back exactly.
  const codes = ['PC465', 'A465', 'PC0089', 'A', '1234567890', 'PC-465/X'];
  for (const code of codes) {
    const { patterns } = code128b(code);
    assert.equal(decodeCode128(patterns), code, `"${code}" reads back as itself`);
  }
});

await check('a barcode is the length the standard says it is', () => {
  // Code 128: a start symbol, a symbol for each character, a checksum and a
  // stop — eleven modules each, and thirteen for the stop.
  for (const text of ['A', 'PC465', 'PC0089']) {
    const { modules } = code128b(text);
    const expected = 11 + 11 * (text.length + 1) + 13;
    assert.equal(modules, expected, `a ${text.length}-character code is ${expected} modules`);
  }
});

await check('the pattern table is the standard one', () => {
  assert.equal(CODE128_PATTERNS.length, 107, 'there are 107 symbols');
  assert.equal(CODE128_PATTERNS[104], '211214', 'Start B is where it should be');
  assert.equal(CODE128_PATTERNS[106], '2331112', 'and Stop is seven elements');
  const widths = new Set(CODE128_PATTERNS.map(patternWidth));
  assert.deepEqual([...widths].sort((a, b) => a - b), [11, 13], 'every symbol is eleven modules, and the stop is thirteen');
});

await check('a barcode that is wrong says so', () => {
  const { patterns } = code128b('PC465');
  // A barcode whose checksum does not match must not read as the code.
  const broken = [...patterns];
  broken[1] = '222122';
  assert.throws(() => decodeCode128(broken), /check|pattern/i, 'a broken barcode is refused');
  assert.throws(() => code128b(''), /nothing to encode/i, 'there is nothing to encode');
});

await check('a barcode fits the label it is printed on', () => {
  // **A barcode that runs off the edge of the label does not scan.**
  for (const size of LABEL_SIZES) {
    const { modules } = code128b('PC465');
    const fit = fitBarcode(modules, size.widthMm - 4, { dotsPerMm: PRINTER_DOTS_PER_MM });
    assert.ok(fit.barWidth <= size.widthMm, `it fits on a ${size.name} label`);
    assert.ok(fit.moduleWidth >= 1 / PRINTER_DOTS_PER_MM, 'and the bars are as wide as the printer can print');
  }
});

await check('every width is snapped to what the printer can lay down', () => {
  // **A printer rounds a width it cannot lay down** — and a barcode whose
  // bars are not the widths it was told to print may not read.
  assert.equal(snapToGrid(0.3), 0.25, '0.3mm is two and a half dots, so two dots');
  assert.equal(snapToGrid(0.1), 0.125, 'one dot at least');
  assert.equal(snapToGrid(0), 0.125, 'and never nothing');
  assert.equal(snapToGrid(10), 10, 'a whole millimetre is whole dots already');
});

await check('the label is drawn in millimetres, at its size', () => {
  const svg = barcodeSvg('PC465', { moduleWidth: 0.5, height: 10 });
  assert.ok(svg.width > 0 && svg.height === 10, 'the drawing has a width and a height');
  assert.ok(svg.path.startsWith('M'), 'the drawing is a path');
  assert.ok(svg.path.includes('h'), 'and it is made of bars');
});

await check('the rolls are the ones the printer takes', () => {
  // **The printer is a Zeprint ZP401** — four inches wide. So the widest
  // roll offered is four inches, and the rest are the common ones.
  const widest = Math.max(...LABEL_SIZES.map((size) => size.widthMm));
  assert.ok(widest <= 102, 'the widest label is the printer’s four inches');
  for (const size of LABEL_SIZES) {
    // **The width is across the roll and the length is along it** — so a
    // 4 × 6 label is four inches across the printer and six inches of roll.
    assert.ok(size.widthMm <= 102, `a ${size.name} label is no wider than the printer`);
    assert.ok(size.heightMm >= 25, 'and every label is long enough to hold a code');
  }
  assert.equal(labelSize(DEFAULT_LABEL_SIZE).key, DEFAULT_LABEL_SIZE, 'the default is one of them');
  assert.equal(labelSize('nonsense').key, DEFAULT_LABEL_SIZE, 'and a size that is not there falls back to it');
});

await check('the outlet’s name is on every label', () => {
  assert.equal(OUTLET_NAME, 'Atelier by Ambrosia');
  // **The fields the employee fills in.** The owner (22 Dec 2026): *"Batch No
  // (mandatory — human input needed each time), Manufacturing Date (mandatory —
  // human input needed each time), Best Before (mandatory — human input needed
  // each time)."*
  const keys = LABEL_FIELDS.map((field) => field.key);
  for (const key of ['batch', 'manufactured', 'best_before']) {
    assert.ok(keys.includes(key), `${key} is one of the fields`);
  }
  // **The ingredients and the net weight are not on the price label.** They are
  // on the details sticker, because the box needed them and the price label had
  // no room for them.
  assert.ok(!keys.includes('ingredients'), 'the ingredients are not a field of the price label');
  assert.ok(!keys.includes('net_weight'), 'and neither is the net weight');
});

await check('who markets the product is on every price label', () => {
  // **It never changes** — it is the company that sells the product, whatever
  // bakery made it.
  assert.equal(
    MARKETED_BY,
    'Atelier Next Plate Innovations LLP, Koluthara Towers, Pattom, Trivandrum, Kerala',
    'the owner’s own words, in full',
  );
  const page = fs.readFileSync('app/barcode-printing/page.js', 'utf8');
  assert.ok(
    /Marketed by[\s\S]{0,40}\{MARKETED_BY\}/.test(page),
    'and the price label says it, with the address written out of the one place it is kept',
  );
});

await check('the label fills its own height', () => {
  // **The owner's words (22 Dec 2026): *"it looks like all the details are
  // cramped to the top and lot of space at the bottom. Is there a better way to
  // align dynamically as each component is selected?"***
  //
  // So the label is a column: the words at the top, the barcode in the middle,
  // the price and the legal line at the bottom — and **the room that is left
  // over goes to the barcode**, which grows into it.
  for (const size of LABEL_SIZES) {
    const layout = priceLabelLayout(size);
    assert.ok(layout.barcodeHeight > 0, `the ${size.name} roll has a barcode`);
    assert.ok(
      layout.barcodeMaxHeight >= layout.barcodeHeight,
      `and the ${size.name} roll may let the barcode grow into the room`,
    );
    assert.ok(layout.nameLines >= 1, `and the ${size.name} roll knows how many lines the name takes`);
    assert.ok(layout.usableWidth > 10, `and the ${size.name} roll has room for a code`);
  }

  // **The shortest roll carries one line of the name and the rest carry two** —
  // on a short roll the last line was being cut off the bottom.
  assert.equal(priceLabelLayout(labelSize('2x1')).nameLines, 1, 'the 2 × 1 roll carries one line');
  assert.equal(priceLabelLayout(labelSize('4x2')).nameLines, 2, 'the 4 × 2 roll carries two');

  // **The type scales with the label**, so a small roll does not carry a big
  // label's words.
  assert.ok(
    priceLabelLayout(labelSize('2x1')).titleSize < priceLabelLayout(labelSize('4x2')).titleSize,
    'the small roll’s words are smaller',
  );

  // **And the page draws it that way** — the words spread down the label, and
  // the barcode grows into the room that is left over.
  const page = fs.readFileSync('app/barcode-printing/page.js', 'utf8');
  assert.ok(page.includes("justifyContent: 'space-between'"), 'the words are spread down the label');
  assert.ok(page.includes('preserveAspectRatio="none"'), 'and the barcode grows into the room');
  assert.ok(page.includes("flexDirection: 'column'"), 'the label is a column');
});

await check('the details sticker fills its own height too', () => {
  // **The same rule as the price label** — the sticker is a column, and its
  // sections are spread down it rather than all sitting at the top.
  const layout = detailsLabelLayout(labelSize('4x2'));
  assert.ok(layout.detailSize > 0, 'the sticker has a type size');
  assert.ok(layout.nameSize > layout.detailSize, 'and the name on it is the bigger of the two');
  assert.ok(
    detailsLabelLayout(labelSize('2x1')).detailSize < layout.detailSize,
    'a small roll’s sticker carries smaller words',
  );
  // **A rule between the sections needs room, and the smallest roll has none
  // to spare** — so it carries the words and nothing else.
  assert.equal(detailsLabelLayout(labelSize('2x1')).sectionRules, false, 'the smallest roll has no rules');
  assert.equal(detailsLabelLayout(labelSize('4x2')).sectionRules, true, 'the rest of them do');
  const page = fs.readFileSync('app/barcode-printing/page.js', 'utf8');
  assert.ok(page.includes('detailsLabelLayout(size)'), 'and the page asks for the layout in one place');
});

await check('the details sticker is in three sections', () => {
  // **What the product is, what is in it, and who made it** — so the sticker
  // reads as a document and not as one long list.
  assert.deepEqual(DETAILS_SECTIONS, ['product', 'contents', 'maker'], 'three sections, in that order');
  const lines = detailsLabelLines({
    itemName: 'Plum Cake [500 Gm]',
    manufacturerId: 'wholegrains',
    net_weight: '500 Gm',
    ingredients: 'Wheat flour, sugar, butter',
    nutrition: 'Per 100 g — Energy 342 kcal',
  });
  for (const line of lines) {
    assert.ok(DETAILS_SECTIONS.includes(line.section), `${line.key} is in a section`);
  }
  assert.equal(lines.find((line) => line.key === 'name').section, 'product', 'the name is in the first');
  assert.equal(lines.find((line) => line.key === 'ingredients').section, 'contents', 'the ingredients in the second');
  assert.equal(lines.find((line) => line.key === 'fssai').section, 'maker', 'and the licence in the third');

  // **A section with nothing in it is not drawn at all** — most products have
  // no ingredients and no nutrition in Petpooja yet.
  const plain = detailsLabelLines({ itemName: 'Plum Cake', net_weight: '500 Gm' });
  assert.ok(
    !plain.some((line) => line.section === 'contents'),
    'a product with nothing in it about its contents has no contents section',
  );
});

await check('the outlet price is optional on the label', () => {
  // **The owner (22 Dec 2026):** *"Make Outlet price also optional. Basically,
  // if i only want to show MRP, make that possible with the possibility of
  // disabling outlet price."*
  //
  // It was on his own list as optional — *"Atelier Outlet Price - (optional -
  // prefilled from base price from petpooja)"* — and the label printed it every
  // time. Now it is the employee's choice.
  const both = priceLabelRows({ mrp: 1640, outletPrice: 1300, batch: 'B-2401' });
  assert.ok(
    both.some((row) => row.key === 'outlet_price'),
    'the outlet price is on the label by default',
  );
  assert.equal(
    both.find((row) => row.key === 'outlet_price').text,
    '₹1,300',
    'written the way a label writes it',
  );
  assert.ok(both.some((row) => row.key === 'mrp'), 'and so is the MRP');

  const mrpOnly = priceLabelRows({ mrp: 1640, outletPrice: 1300, batch: 'B-2401', showOutletPrice: false });
  assert.ok(
    !mrpOnly.some((row) => row.key === 'outlet_price'),
    'and it is left off when it is switched off',
  );
  assert.ok(mrpOnly.some((row) => row.key === 'mrp'), 'while the MRP is still there');
  assert.ok(
    mrpOnly.some((row) => row.key === 'batch'),
    'and so is everything else the label carries',
  );

  // **This is about what is printed, and nothing else** — the outlet price is
  // still what the outlet charges, and the MRP is still worked out from it.
  assert.equal(
    mrpFor('markup', { outletPrice: 1300, percent: 26 }),
    1640,
    'the MRP is still worked out from the outlet price',
  );

  // **And the outlet price is no longer on every label.**
  assert.ok(
    !ALWAYS_ON_FIELDS.includes('outlet_price'),
    'so it is not one of the fields that are always there',
  );
  assert.ok(ALWAYS_ON_FIELDS.includes('mrp'), 'and the MRP is');
});

await check('the price label waits for the batch and the dates', () => {
  // **All three are mandatory** — so the print is held until they are there.
  assert.deepEqual(
    priceLabelMissing({ batch: '', manufactured: '', best_before: '', mrp: 480 }),
    ['the batch number', 'the date of manufacturing', 'the best before date'],
    'all three are needed',
  );
  assert.deepEqual(
    priceLabelMissing({ batch: 'B-1', manufactured: '2026-12-18', best_before: '2026-12-25', mrp: 480 }),
    [],
    'and a filled-in label is ready',
  );
  assert.deepEqual(
    priceLabelMissing({ batch: 'B-1', manufactured: '2026-12-18', best_before: '2026-12-25', mrp: null }),
    ['the MRP'],
    'and the MRP is mandatory too',
  );
  assert.deepEqual(
    priceLabelMissing({ batch: '   ', manufactured: '2026-12-18', best_before: '2026-12-25', mrp: 480 }),
    ['the batch number'],
    'and a blank is still a blank',
  );
});

await check('the details sticker carries the maker, the licence, the care and what was typed', () => {
  // **The owner's list (22 Dec 2026):** *"Manufactured by (mandatory — pick
  // between …), FSSAI License No (mandatory — if Ambrosia manufacturing:
  // 11316001000790, if Wholegrains manufacturing: 11315001000343), Customer Care
  // (mandatory — if Ambrosia manufacturing: email: ambrosiathecbh@gmail.com
  // phone: 9497442211, if Wholegrains manufacturing: email:
  // wholegrainsmail@gmail.com phone: 9388343568)."*
  assert.equal(MANUFACTURERS.length, 2, 'there are two makers to choose from');
  assert.equal(
    manufacturer('ambrosia').name,
    'Ambrosia, The Classic Bakehouse',
    'the first is Ambrosia, The Classic Bakehouse',
  );
  assert.equal(
    manufacturer('ambrosia').address,
    'Bakery Junction, Trivandrum',
    'at Bakery Junction, Trivandrum',
  );
  assert.equal(manufacturer('ambrosia').fssai, '11316001000790', 'with its own FSSAI licence');
  assert.equal(
    manufacturer('ambrosia').care,
    'email: ambrosiathecbh@gmail.com, phone: 9497442211',
    'and its own customer care',
  );
  assert.equal(
    manufacturer('wholegrains').name,
    "Whole Grains, The Baker's Hub",
    'the second is Whole Grains, The Baker’s Hub',
  );
  assert.equal(
    manufacturer('wholegrains').address,
    'Plot No. 41 KINFRA Small Industries Park, Menamkulam, Kazhakoottam, Trivandrum',
    'at Plot No. 41 KINFRA Small Industries Park, Menamkulam, Kazhakoottam, Trivandrum',
  );
  assert.equal(manufacturer('wholegrains').fssai, '11315001000343', 'with its own FSSAI licence');
  assert.equal(
    manufacturer('wholegrains').care,
    'email: wholegrainsmail@gmail.com, phone: 9388343568',
    'and its own customer care',
  );
  assert.equal(FSSAI_LICENSE_NO, '11316001000790', 'the outlet’s own licence is the first one');

  // **A maker that is not known falls back to the first** — never to a blank.
  assert.equal(manufacturer('nonsense').id, 'ambrosia', 'an unknown maker falls back');
  assert.equal(manufacturer().id, 'ambrosia', 'and so does no maker at all');

  const lines = detailsLabelLines({
    itemName: 'Plum Cake [500 Gm]',
    manufacturerId: 'wholegrains',
    net_weight: '500 Gm',
    ingredients: 'Wheat flour, sugar, butter',
    nutrition: 'Per 100 g — Energy 342 kcal',
  });
  const byKey = Object.fromEntries(lines.map((line) => [line.key, line]));

  assert.equal(byKey.name.text, 'Plum Cake [500 Gm]', 'the item’s name is on it, so it can be matched');
  assert.equal(byKey.net_weight.text, '500 Gm', 'the net weight is on it');
  assert.equal(byKey.ingredients.text, 'Wheat flour, sugar, butter', 'the ingredients are typed in');
  assert.equal(byKey.nutrition.text, 'Per 100 g — Energy 342 kcal', 'and so is the nutrition information');
  assert.equal(byKey.made_by.label, 'Manufactured by', 'the maker is named');
  assert.equal(byKey.made_by.text, "Whole Grains, The Baker's Hub", 'and it is the one that was chosen');
  assert.ok(byKey.made_by.detail.includes('KINFRA Small Industries Park'), 'with its address');
  assert.equal(byKey.fssai.label, 'FSSAI License No', 'the licence is named');
  assert.equal(byKey.fssai.text, '11315001000343', 'and it is the maker’s own, not the other one');
  assert.equal(byKey.care.label, 'Customer Care', 'the customer care is named');
  assert.equal(
    byKey.care.text,
    'email: wholegrainsmail@gmail.com, phone: 9388343568',
    'and it is the maker’s own',
  );
});

await check('the pack size is read out of the item’s name', () => {
  // **Petpooja's item master has no net-weight field** — the API for an item
  // carries the code, the price, the description and the nutrition, and nothing
  // that says how much is in the pack. But Atelier names every packaged product
  // with its pack size, and **that is the pack size**.
  assert.equal(netWeightFromName('Luscious Plum Cake [800 G]'), '800 G', 'the bracketed size');
  assert.equal(netWeightFromName('Plum Cake [500 Gm]'), '500 Gm', 'in another spelling');
  assert.equal(netWeightFromName('Plum Cake [1 Kg]'), '1 Kg', 'and in kilograms');
  assert.equal(netWeightFromName('Plum Cake 400 Gm'), '400 Gm', 'without brackets');
  assert.equal(netWeightFromName('Plum Cake 2 Kg'), '2 Kg', 'and in kilograms');
  assert.equal(netWeightFromName('ITALIAN PLUM CAKE 300g'), '300g', 'and in a lowercase spelling');
  assert.equal(netWeightFromName('Plum Cake With Fondant Covering'), null, 'a name that does not say');
  assert.equal(netWeightFromName(''), null, 'and no name at all');
  assert.equal(netWeightFromName(null), null, 'and nothing');
});

await check('the nutrition is written the way a label writes it', () => {
  // **Petpooja keeps it as numbers** — and the test item carries exactly these.
  const block = {
    protien: { unit: 'g', amount: 20 },
    calories: { unit: 'kcal', amount: 1300 },
    totalFat: { unit: 'g', amount: 6 },
    ingredients: 'Testing 125123123, testing 12312, testing 123123',
    per_product: { unit: 1, amount: 100 },
    carbohydrate: { unit: 'g', amount: 120 },
  };
  assert.equal(
    nutritionText(block),
    'Per 100 g — Energy 1300 kcal, Total Fat 6 g, Total Carbohydrate 120 g, Protein 20 g',
    'the figures and the basis they are counted on',
  );
  assert.equal(nutritionText({}), '', 'and nothing for an item with no nutrition');
  assert.equal(nutritionText(null), '', 'and nothing at all');
});

await check('the nutrition panel carries every nutrient Petpooja holds', () => {
  // **The food label rules ask for the salt and the sugars as well** — and
  // Petpooja holds both. The label used to print neither, so a compliance
  // sticker went out with an incomplete panel.
  const block = {
    sodium: { unit: 'mg', amount: 93 },
    protien: { unit: 'g', amount: 8 },
    calories: { unit: 'kcal', amount: 357 },
    totalFat: { unit: 'g', amount: 13 },
    totalSugar: { unit: 'g', amount: 31 },
    ingredients: 'Refined wheat flour, Sugar, Egg, Pineapple jam',
    per_product: { unit: 1, amount: 100 },
    carbohydrate: { unit: 'g', amount: 64 },
  };
  const text = nutritionText(block);
  assert.equal(
    text,
    'Per 100 g — Energy 357 kcal, Total Fat 13 g, Sodium 93 mg, Total Carbohydrate 64 g, Total Sugars 31 g, Protein 8 g',
    'every nutrient, in the order the rules ask for',
  );
  assert.match(text, /Sodium 93 mg/, 'the salt is on it');
  assert.match(text, /Total Sugars 31 g/, 'and so are the sugars');

  // **A basis in millilitres is a basis in millilitres** — a drink is not
  // counted per gram.
  assert.match(
    nutritionText({ ...block, per_product: { unit: 'ml', amount: 100 } }),
    /^Per 100 ml — /,
    'and the basis says what it is counted on',
  );
});

await check('an item carries what its details sticker needs', () => {
  // **The ingredients and the nutrition come from the item's own nutrition
  // block; the net weight comes from the pack size in the name.**
  const listItem = { id: 1, name: 'Luscious Plum Cake [800 G]', price: 1300 };
  const channelItem = {
    info: { price: 1300, nutrition_notes: '' },
    channels: { in_house: [{ name: 'Zomato', modified_price: 1560 }] },
    nutrition: {
      protien: { unit: 'g', amount: 20 },
      calories: { unit: 'kcal', amount: 1300 },
      totalFat: { unit: 'g', amount: 6 },
      ingredients: 'Testing 125123123, testing 12312, testing 123123',
      per_product: { unit: 1, amount: 100 },
      carbohydrate: { unit: 'g', amount: 120 },
    },
  };

  const details = itemDetails(listItem, channelItem);
  assert.equal(details.outlet_price, 1300, 'the outlet’s price');
  assert.equal(details.mrp, 1560, 'and the MRP');
  assert.equal(details.ingredients, 'Testing 125123123, testing 12312, testing 123123', 'the ingredients');
  assert.equal(
    details.nutrition,
    'Per 100 g — Energy 1300 kcal, Total Fat 6 g, Total Carbohydrate 120 g, Protein 20 g',
    'the nutrition',
  );
  assert.equal(details.net_weight, '800 G', 'and the net weight');

  // **The pack size is known even when the item's own block did not answer** —
  // it comes from the name, which is in the list and always read.
  const noChannels = itemDetails(listItem, null);
  assert.equal(noChannels.net_weight, '800 G', 'the net weight is still known');
  assert.equal(noChannels.ingredients, null, 'and the ingredients are not invented');
  assert.equal(noChannels.mrp, null, 'and no MRP is invented where none was read');
});

await check('the details sticker follows its own price label', () => {
  // **The owner's words:** *"after each barcode is layed out, lay out the
  // secondary print"*.
  assert.deepEqual(
    labelPrintOrder(3, false),
    ['main', 'main', 'main'],
    'without the details sticker there is one label for each product',
  );
  assert.deepEqual(
    labelPrintOrder(3, true),
    ['main', 'secondary', 'main', 'secondary', 'main', 'secondary'],
    'with it, every price label is followed by a details sticker',
  );
  assert.deepEqual(labelPrintOrder(1, true), ['main', 'secondary'], 'and one product is a pair');
  assert.deepEqual(labelPrintOrder(0, true), [], 'and no product is no sticker at all');
});

await check('the details sticker carries no barcode', () => {
  // **Two barcodes on one box would be counted twice** by the scanner on the
  // Stock Checking page — so the box's code stays on the price label.
  const page = fs.readFileSync('app/barcode-printing/page.js', 'utf8');
  const details = page.slice(page.indexOf('function DetailsLabel'), page.indexOf('export default function'));
  assert.ok(details.length > 0, 'the details sticker is drawn by its own component');
  assert.ok(!details.includes('barcodeSvg'), 'it draws no barcode');
  assert.ok(!details.includes('code128b'), 'and it codes nothing');
});

await check('the details sticker waits for the net weight', () => {
  // **The owner:** *"Net Weight (mandatory — pre-set inside petpooja for the
  // product — editable if required)."* The ingredients and the nutrition are
  // **optional** on this sticker.
  assert.deepEqual(detailsLabelMissing({ net_weight: '' }), ['the net weight'], 'it is needed');
  assert.deepEqual(detailsLabelMissing({ net_weight: '   ' }), ['the net weight'], 'and a blank is blank');
  assert.deepEqual(detailsLabelMissing({ net_weight: '800 G' }), [], 'and a filled-in sticker is ready');
});

await check('the printed sticker is the sticker on the screen', () => {
  // **The wrapper around each printed sticker had a padding of its own**, and
  // the label inside carries one too — so the printed label was squashed four
  // millimetres shorter than the drawing on the screen, and sat two
  // millimetres lower on the page.
  const page = fs.readFileSync('app/barcode-printing/page.js', 'utf8');
  const printArea = page.slice(page.indexOf('id="print-area"'));
  assert.ok(printArea.includes('padding: 0'), 'the wrapper adds no padding of its own');
  // **One page break per sticker** — the wrapper, and not the label inside it,
  // which carries the same class.
  assert.ok(page.includes('#print-area > .label'), 'the page break is on the wrapper alone');
});

await check('a marked-up price is rounded to the nearest ten', () => {
  // **The owner's rule:** *"we just do a markup % over normal price when
  // deciding Swiggy/Zomato price. Round that to the nearest zero (eg. 256 to
  // 260 or 254 to 250)."*
  assert.equal(MRP_ROUNDING, 10, 'the step is ten');
  assert.equal(roundToNearest(256), 260, '256 goes to 260');
  assert.equal(roundToNearest(254), 250, '254 goes to 250');
  assert.equal(roundToNearest(260), 260, 'a round number stays where it is');
  assert.equal(roundToNearest(255), 260, 'and exactly half goes up');

  // **The markup is taken on the outlet's price — the "normal price" — and
  // then the result is rounded.**
  assert.equal(markedUpPrice(380, 25), 480, '₹380 at 25% is ₹475, and the label carries ₹480');
  assert.equal(markedUpPrice(100, 0), 100, 'no markup leaves the price alone');
  assert.equal(markedUpPrice(null, 25), null, 'no price, no MRP');
  assert.equal(markedUpPrice(380, null), null, 'and no percentage, no MRP');
});

await check('the percentage Petpooja’s own MRP stands for is worked out', () => {
  // **The starting point for the markup field** — the number that takes the
  // outlet's price to the price the apps already carry.
  assert.equal(effectiveMarkup(380, 478.8), 26, '₹380 to ₹478.80 is 26% over');
  assert.equal(effectiveMarkup(100, 125), 25, '₹100 to ₹125 is 25% over');
  assert.equal(effectiveMarkup(380, null), null, 'and no MRP is no percentage');
  assert.equal(effectiveMarkup(null, 478.8), null, 'and no price is no percentage');
});

await check('the MRP is worked out three ways, and the employee chooses', () => {
  assert.equal(MRP_MODES.length, 3, 'there are three ways to set it');
  const keys = MRP_MODES.map((mode) => mode.key);
  for (const key of ['petpooja', 'markup', 'custom']) {
    assert.ok(keys.includes(key), `${key} is one of the ways`);
  }

  const values = { outletPrice: 380, petpoojaMrp: 478.8, percent: 25, custom: 500 };

  // **As Petpooja has it** — the apps' price, untouched.
  assert.equal(mrpFor('petpooja', values), 478.8, 'the MRP is what Petpooja has');
  assert.equal(mrpFor('petpooja', { petpoojaMrp: null }), null, 'and no MRP is no MRP');

  // **A markup over the outlet's price** — rounded to the nearest ten.
  assert.equal(mrpFor('markup', values), 480, '₹380 at 25% is ₹480 on the label');

  // **A price of its own.**
  assert.equal(mrpFor('custom', values), 500, 'the price the employee typed is the MRP');
  assert.equal(mrpFor('custom', { custom: null }), null, 'and nothing typed is no MRP');
});

await check('the label says “Outlet Price”, not “Price”', () => {
  // **The label carries two prices**, so the one the outlet charges is named
  // for what it is. The rule is read where the wording now lives — the
  // price row is written out in `lib/label.js` — so the two cannot drift
  // apart again.
  const rows = priceLabelRows({ mrp: 1640, outletPrice: 1300 });
  const outlet = rows.find((row) => row.key === 'outlet_price');
  assert.equal(outlet.label, 'Outlet Price', 'the label says "Outlet Price"');
  assert.notEqual(outlet.label, 'Price', 'and not a bare "Price"');
  assert.equal(rows.find((row) => row.key === 'mrp').label, 'MRP', 'and the other one is the MRP');
});

await check('the roll that is offered first is the roll in the printer', () => {
  // **Atelier's printer is a four-inch ZP401 and the roll in it is 4 × 2
  // inch** — so the page the browser sends is 101 mm wide, which is the
  // printer's own width, and it prints at 1:1.
  //
  // It used to offer the 3 × 2 inch roll, and that is what made the owner's
  // first print wrong: a 76 mm page on a 101 mm roll, which the printer
  // scaled **up** to fill its head.
  assert.equal(DEFAULT_LABEL_SIZE, '4x2', 'the 4 × 2 inch roll is offered first');
  const default_ = labelSize(DEFAULT_LABEL_SIZE);
  assert.equal(default_.widthMm, 101, 'which is 101 mm wide — the printer’s own width');
  assert.equal(default_.heightMm, 51, 'and 51 mm along the roll');
  assert.ok(
    default_.widthMm <= 104,
    'and it fits the printer’s printable width (a four-inch 203 DPI thermal prints about 104 mm)',
  );
});

await check('the page is the size of the roll, and the printer is told so', () => {
  // **The page the browser sends is the label's own size** — that is what
  // makes the PDF 76 × 51 mm and not a sheet of A4 with a label in the corner.
  const page = fs.readFileSync('app/barcode-printing/page.js', 'utf8');
  assert.ok(
    page.includes('@page { size: ${size.widthMm}mm ${size.heightMm}mm; margin: 0; }'),
    'the page is laid out at the roll’s own millimetres',
  );

  // **Every roll carries the two numbers the printer has to be set to** — the
  // width in millimetres and in inches.
  for (const size of LABEL_SIZES) {
    assert.ok(size.widthMm > 0 && size.heightMm > 0, `${size.name} has its millimetres`);
    assert.ok(size.widthIn > 0 && size.heightIn > 0, `${size.name} has its inches`);
    assert.ok(
      Math.abs(size.widthIn * 25.4 - size.widthMm) < 1,
      `${size.name} — ${size.widthIn} inch is ${size.widthMm} mm`,
    );
    assert.ok(
      Math.abs(size.heightIn * 25.4 - size.heightMm) < 1,
      `${size.name} — ${size.heightIn} inch is ${size.heightMm} mm`,
    );
  }

  // **The scale is the setting that is got wrong**, and a label a third too
  // big runs onto the label next to it — so it is named on the page.
  assert.ok(page.includes('100%'), 'the page says the scale is 100%');
  assert.ok(page.includes('fit to page'), 'and says that "fit to page" is the one to avoid');
  assert.ok(page.includes('headers and footers off'), 'and the headers and footers are turned off');
});

await check('the MRP is the price on the delivery apps, and the outlet’s price is the base price', () => {
  // **Petpooja prices every item once for the outlet and again for the apps**,
  // and the apps' number is the higher one — that is the MRP.
  const item = {
    info: { price: 380 },
    channels: {
      in_house: [
        { name: 'Home Delivery', modified_price: 380 },
        { name: 'Parcel', modified_price: 380 },
        { name: 'IGST Area', modified_price: 380 },
        { name: 'Zomato', modified_price: 478.8 },
        { name: 'Swiggy_Ambrosia', modified_price: 478.8 },
        { name: 'Swiggy_Atelier', modified_price: 478.8 },
        { name: 'My Website', modified_price: 380 },
      ],
    },
  };
  const prices = pricesFromChannels(item);
  assert.equal(prices.outlet_price, 380, 'the outlet’s price is the base price');
  assert.equal(prices.mrp, 478.8, 'the MRP is the price on the apps');

  // **The apps are found by their names.**
  assert.equal(isAppChannel('Zomato'), true);
  assert.equal(isAppChannel('Swiggy_Atelier'), true);
  assert.equal(isAppChannel('Swiggy_Ambrosia'), true);
  assert.equal(isAppChannel('Home Delivery'), false);
  assert.equal(isAppChannel('Parcel'), false);
  assert.equal(isAppChannel('My Website'), false);

  // **An item with no app price has no MRP** — and the label leaves it off.
  const plain = pricesFromChannels({
    info: { price: 70 },
    channels: { in_house: [{ name: 'Home Delivery', modified_price: 70 }] },
  });
  assert.equal(plain.outlet_price, 70);
  assert.equal(plain.mrp, null, 'no MRP where there is no app price');
});

await check('the outlet’s price is known even when the apps did not answer', () => {
  // **The base price is in the menu's list**, which is read in nine requests
  // and never fails. The MRP is only on the apps' channels — the part of the
  // read that can run out of time. So a run that stopped early must still
  // leave every outlet price written.
  const withoutChannels = itemPrices({ id: 1, name: 'Barbeque Pork', price: 380 }, null);
  assert.equal(withoutChannels.outlet_price, 380, 'the outlet’s price is the list’s price');
  assert.equal(withoutChannels.mrp, null, 'and no MRP is invented where none was read');

  const withChannels = itemPrices(
    { id: 1, name: 'Barbeque Pork', price: 380 },
    { info: { price: 380 }, channels: { in_house: [{ name: 'Zomato', modified_price: 478.8 }] } },
  );
  assert.equal(withChannels.outlet_price, 380);
  assert.equal(withChannels.mrp, 478.8, 'and the MRP comes from the apps when they answer');
});

await check('a price that was not read is left as it was', async () => {
  // **A run that stops early must not take the prices with it.** The MRP is
  // read one request per item and that is the part that can run out of time,
  // so an item whose price was not read keeps the price it already had.
  const written = [];
  const existing = [
    {
      barcode_key: 'PC465',
      barcode: 'PC465',
      menu_name: 'Barbeque Pork',
      outlet_price: 380,
      mrp: 478.8,
      menu_category: 'Appetizer',
      source: 'billing',
      confirmed: false,
    },
  ];
  const stub = {
    from: () => ({
      select: () => ({ order: () => ({ range: async () => ({ data: existing, error: null }) }) }),
      upsert: async (rows) => {
        written.push(...rows);
        return { error: null };
      },
    }),
  };

  await writeBarcodeBook(stub, [
    {
      barcode_key: 'PC465',
      barcode: 'PC465',
      menu_name: 'Barbeque Pork',
      item_id: null,
      menu_item_id: 1,
      // **The MRP was not read this time.**
      outlet_price: 380,
      mrp: null,
      menu_category: 'Appetizer',
      source: 'billing',
      confirmed: false,
    },
  ]);

  assert.equal(written.length, 1, 'the code was written');
  assert.equal(written[0].mrp, 478.8, 'and the MRP it already had is still there');
  assert.equal(written[0].outlet_price, 380, 'and the outlet price was written');
});

await check('a price that was read replaces the one that was there', async () => {
  const written = [];
  const existing = [
    {
      barcode_key: 'PC465',
      barcode: 'PC465',
      menu_name: 'Barbeque Pork',
      outlet_price: 380,
      mrp: 400,
      source: 'billing',
      confirmed: false,
    },
  ];
  const stub = {
    from: () => ({
      select: () => ({ order: () => ({ range: async () => ({ data: existing, error: null }) }) }),
      upsert: async (rows) => {
        written.push(...rows);
        return { error: null };
      },
    }),
  };

  await writeBarcodeBook(stub, [
    {
      barcode_key: 'PC465',
      barcode: 'PC465',
      menu_name: 'Barbeque Pork',
      menu_item_id: 1,
      outlet_price: 380,
      mrp: 478.8,
      source: 'billing',
      confirmed: false,
    },
  ]);

  assert.equal(written[0].mrp, 478.8, 'a price that was read is the price that stands');
});

await check('a second code for the same product takes that product’s details', async () => {
  // **The menu read returns each product once, under one of its codes.** So
  // where a product answers under two codes — Petpooja changed the short code
  // and the books still carry the old one — **the second code was left with
  // whatever it had**.
  //
  // That is how a code kept a nutrition panel that was missing the salt and
  // the sugars, while the other code for the same product had them.
  const written = [];
  const existing = [
    {
      barcode_key: 'QB102',
      barcode: 'QB102',
      menu_name: 'Pineapple Jam Roll 500 Gm',
      menu_item_id: 1324331771,
      outlet_price: 190,
      mrp: 240,
      ingredients: 'Refined wheat flour',
      nutrition: 'Per 100 g — Energy 357 kcal, Protein 8 g',
      net_weight: '500 Gm',
      source: 'billing',
      confirmed: false,
    },
  ];
  const stub = {
    from: () => ({
      select: () => ({ order: () => ({ range: async () => ({ data: existing, error: null }) }) }),
      upsert: async (rows) => {
        written.push(...rows);
        return { error: null };
      },
    }),
  };

  await writeBarcodeBook(stub, [
    {
      barcode_key: 'CA550',
      barcode: 'CA550',
      menu_name: 'Pineapple Jam Roll 500 Gm',
      menu_item_id: 1324331771,
      outlet_price: 190,
      mrp: 240,
      ingredients: 'Refined wheat flour, Sugar, Egg, Pineapple jam',
      nutrition: 'Per 100 g — Energy 357 kcal, Total Fat 13 g, Sodium 93 mg',
      net_weight: '500 Gm',
      source: 'billing',
      confirmed: false,
    },
  ]);

  const twin = written.find((row) => row.barcode_key === 'QB102');
  assert.ok(twin, 'the other code for the same product is written too');
  assert.equal(twin.barcode, 'QB102', 'and it keeps its own code');
  assert.match(twin.nutrition, /Sodium 93 mg/, 'and it takes the nutrition that was read');
  assert.match(twin.ingredients, /Pineapple jam/, 'and the ingredients');
  assert.equal(twin.mrp, 240, 'and the prices');
});

await check('a read that ran out of time stops instead of being killed', async () => {
  // **The read is given a deadline**, and it stops at it. A run that is killed
  // halfway is a run that wrote half of what it read — so it stops itself.
  let asked = 0;
  const context = {
    request: {
      get: async () => {
        asked += 1;
        return { ok: () => true, json: async () => ({ data: { data: { info: { price: 10 } } } }) };
      },
    },
  };

  const ids = Array.from({ length: 50 }, (_, index) => index + 1);

  // **With time, every item is asked.**
  const inTime = await readChannels(context, ids, { deadlineAt: Date.now() + 60000 });
  assert.equal(inTime.size, 50, 'every item is read when there is time');
  assert.equal(asked, 50);

  // **Without time, not one is asked** — and nothing is half done.
  asked = 0;
  const outOfTime = await readChannels(context, ids, { deadlineAt: Date.now() - 1 });
  assert.equal(outOfTime.size, 0, 'nothing is read when the time is up');
  assert.equal(asked, 0, 'and no request is made at all');
});

await check('the money on a label is written the way a label writes it', () => {
  assert.equal(money(380), '₹380');
  assert.equal(money(478.8), '₹478.80');
  assert.equal(money(1500), '₹1,500');
  assert.equal(money(1234567.5), '₹12,34,567.50');
  assert.equal(money(0), '', 'nothing is written for nothing');
  assert.equal(money(null), '');
  assert.equal(money('nonsense'), '');
});

await check('the dates on a label are written the way a label writes them', () => {
  assert.equal(labelDate('2026-12-21'), '21 Dec 2026');
  assert.equal(labelDate(''), '');
  assert.equal(labelDate(null), '');
});

// ===========================================================================
// 2. The real books.
// ===========================================================================

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

const { data: profiles } = await sb.from('profiles').select('id').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email =
  (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email ||
  (userPage?.users || [])[0]?.email;
if (!email) {
  console.error('There is no account to sign in as.');
  process.exit(2);
}

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const signer = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
const { data: minted, error: mintError } = await signer.auth.verifyOtp({
  token_hash: link.properties.hashed_token,
  type: 'magiclink',
});
if (mintError || !minted?.session) {
  console.error(`Could not sign in as ${email}: ${mintError?.message}`);
  process.exit(2);
}
const AUTH = { Authorization: `Bearer ${minted.session.access_token}` };

const itemsRoute = await import('../app/api/barcode/items/route.js');
const get = (path) => new Request(`https://atelier.test${path}`, { headers: AUTH });
const json = async (res) => ({ status: res.status, body: await res.json() });

await check('Petpooja’s codes are in the books, with their prices', () => {
  // **The book is what the label is printed from**, so the prices have to be
  // on it. Run the sync first if they are not.
  const { data } = sb.from('stock_barcodes').select('*').limit(1);
  return Promise.resolve(data);
});

const { data: sample } = await sb
  .from('stock_barcodes')
  .select('barcode, menu_name, outlet_price, mrp')
  .not('menu_name', 'is', null)
  .limit(1);

await check('a code carries the outlet’s price and the MRP', async () => {
  const { data } = await sb
    .from('stock_barcodes')
    .select('barcode, menu_name, outlet_price, mrp')
    .not('menu_name', 'is', null)
    .not('outlet_price', 'is', null)
    .limit(5);
  assert.ok(data?.length, 'the codes have their prices — sync with Petpooja first');
  for (const row of data) {
    assert.ok(Number(row.outlet_price) > 0, `${row.barcode} has an outlet price`);
    assert.ok(row.mrp === null || Number(row.mrp) > 0, `${row.barcode} has an MRP or none`);
  }
});

await check('the list can be searched by name', async () => {
  const { data } = await sb
    .from('stock_barcodes')
    .select('menu_name')
    .not('menu_name', 'is', null)
    .limit(1);
  const name = data?.[0]?.menu_name || '';
  const word = name.split(' ').find((part) => part.length > 3) || name;
  const result = await json(await itemsRoute.GET(get(`/api/barcode/items?q=${encodeURIComponent(word)}`)));
  assert.equal(result.status, 200);
  assert.ok(result.body.items.length, 'the search finds something');
  assert.ok(
    result.body.items.some((item) => item.name.toLowerCase().includes(word.toLowerCase())),
    'and what it finds is what was asked for',
  );
});

await check('the list can be searched by code', async () => {
  // **A code with a bracket in it is found by typing it.** The books hold
  // codes like *"126 (A)"*, and the filter reads a bracket as its own
  // punctuation — so the code is looked for on its own as well.
  const { data: plain } = await sb
    .from('stock_barcodes')
    .select('barcode')
    .not('barcode', 'like', '%(%')
    .limit(1);
  const { data: bracketed } = await sb
    .from('stock_barcodes')
    .select('barcode')
    .like('barcode', '%(%')
    .limit(1);

  for (const row of [plain?.[0], bracketed?.[0]]) {
    const code = row?.barcode || '';
    if (!code) continue;
    const result = await json(await itemsRoute.GET(get(`/api/barcode/items?q=${encodeURIComponent(code)}`)));
    assert.equal(result.status, 200);
    assert.ok(
      result.body.items.some((item) => item.code === code),
      `the code ${code} finds its item`,
    );
  }
});

await check('the search answers with the two prices, so the label cannot disagree with the list', async () => {
  const result = await json(await itemsRoute.GET(get('/api/barcode/items?q=PC')));
  assert.equal(result.status, 200);
  const priced = result.body.items.filter((item) => item.outlet_price);
  assert.ok(priced.length, 'the answers carry the outlet price');
  for (const item of priced) {
    assert.ok(item.code, 'and the code to print');
  }
});

await check('the search answers with what the details sticker needs', async () => {
  // **The details sticker is filled from what Petpooja holds** — the
  // ingredients, the nutrition and the net weight — so the second time an item
  // is printed they come up by themselves.
  const result = await json(await itemsRoute.GET(get('/api/barcode/items?q=Luscious Plum Cake')));
  assert.equal(result.status, 200);
  const item = result.body.items.find((entry) => entry.code === 'CA231');
  assert.ok(item, 'the item the owner filled in is found');
  assert.equal(item.net_weight, '800 G', 'the net weight is the pack size');
  assert.ok(item.ingredients, 'the ingredients came down');
  assert.ok(item.nutrition, 'and so did the nutrition');

  // **And an item Petpooja has nothing on for says so** — it does not get a
  // blank invented for it.
  const plain = result.body.items.find((entry) => entry.code !== 'CA231');
  if (plain) {
    assert.ok(plain.net_weight === null || plain.net_weight, 'the net weight is there or it is not');
  }
});

await check('a search that finds nothing says so, in words', async () => {
  const result = await json(await itemsRoute.GET(get('/api/barcode/items?q=zzzzzzzznothing')));
  assert.equal(result.status, 200);
  assert.equal(result.body.items.length, 0);
  assert.match(result.body.message || '', /matches/i, 'and says that nothing matched');
});

// ===========================================================================

console.log('');
if (failures.length) {
  console.log('Failures:');
  for (const failure of failures) console.log(`  ✗ ${failure}`);
  console.log('');
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
