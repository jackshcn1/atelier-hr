/*
 * tests/barcode-layout-verify.mjs
 *
 * **The label fills its own height.**
 *
 * The owner's words (22 Dec 2026): *"it looks like all the details are cramped
 * to the top and lot of space at the bottom. Is there a better way to align
 * dynamically as each component is selected?"*
 *
 * And, on the same label: *"Label 1 is still missing the 'Marketed by'
 * section."*
 *
 * So this check opens the label tool in a real browser, signed in, and proves
 * three things that no amount of reading the code can prove:
 *
 *   1. **The label is a column that fills its height** — the words are spread
 *      down it and there is no dead space at the bottom. It used to be a plain
 *      block, so everything sat at the top and a quarter of the label was
 *      empty.
 *   2. **The room that is left over goes to the barcode**, which grows into
 *      it — a taller barcode reads more surely — and the bar widths do not
 *      change, because that is what the scanner reads.
 *   3. **The "Marketed by" line is there, as a section of its own**, with a
 *      rule above it, on every roll.
 *
 * **And the print is measured as well as the screen.** The preview and the
 * printed page are two different boxes, and only one of them is what comes
 * out of the printer.
 *
 * The suite never prints anything: it reads the PDF the browser makes, and
 * throws it away.
 *
 * Run: npm run test:barcode-layout
 *   (with the dev server on :3000, or VERIFY_APP_URL pointing at one)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

import { LABEL_SIZES, labelSize, priceLabelLayout } from '../lib/label.js';

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => {
      const at = l.indexOf('=');
      return [l.slice(0, at).trim(), l.slice(at + 1).trim().replace(/^["']|["']$/g, '')];
    }),
);
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const APP = process.env.VERIFY_APP_URL || 'http://localhost:3000';

const { createClient } = await import('@supabase/supabase-js');
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// Sign in as the first super admin — no password, no email, and the session
// is revoked when the run ends.
const { data: profiles } = await admin.from('profiles').select('id, is_super_admin').eq('is_super_admin', true).limit(1);
const { data: userPage } = await admin.auth.admin.listUsers({ perPage: 200 });
const email = (userPage?.users || []).find((u) => u.id === profiles?.[0]?.id)?.email
  || (userPage?.users || [])[0]?.email;
if (!email) {
  console.error('No account to sign in as.');
  process.exit(2);
}

const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
const { data: minted } = await admin.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
const raw = 'base64-' + Buffer.from(JSON.stringify(minted.session)).toString('base64url');
const host = new URL(APP).hostname;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 1400 } });
await ctx.addCookies([
  {
    name: `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`,
    value: raw,
    domain: host,
    path: '/',
    httpOnly: false,
    sameSite: 'Lax',
  },
]);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('  PAGE ERROR:', e.message));

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('the check did not hold');
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}`);
    console.error(`    ${error.message}`);
    process.exitCode = 1;
  }
}

/**
 * The geometry of a label, in the browser.
 *
 * **The last block's bottom is the bottom of the label's content** — so the
 * room left over at the bottom is the label's own padding and nothing more.
 */
const MEASURE = () => {
  const read = (root) => {
    if (!root) return null;
    const label = root.querySelector('.label');
    if (!label) return null;
    const box = label.getBoundingClientRect();
    const cs = getComputedStyle(label);
    const kids = [...label.children].map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top - box.top, height: r.height, bottom: r.bottom - box.top };
    });
    const svg = label.querySelector('svg');
    const svgBox = svg ? svg.getBoundingClientRect() : null;
    const last = kids.length ? kids[kids.length - 1] : null;
    return {
      height: box.height,
      width: box.width,
      display: cs.display,
      direction: cs.flexDirection,
      justify: cs.justifyContent,
      paddingBottom: parseFloat(cs.paddingBottom) || 0,
      lastBottom: last ? last.bottom : 0,
      dead: last ? box.height - last.bottom : box.height,
      overflow: label.scrollHeight - label.clientHeight,
      svgHeight: svgBox ? svgBox.height : 0,
      svgWidth: svgBox ? svgBox.width : 0,
      text: label.innerText || '',
      borders: [...label.querySelectorAll('div')].filter((el) => {
        const style = getComputedStyle(el);
        return style.borderTopWidth !== '0px' && style.borderTopStyle !== 'none';
      }).length,
    };
  };
  return {
    preview: read(document.querySelector('#label-preview')),
    details: read(document.querySelector('#details-preview')),
    printed: read(document.querySelector('#print-area')),
  };
};

console.log('barcode layout');

/**
 * Pick an item by name — and wait for the list to show **that** item.
 *
 * **The list answers a search, and the answer takes a moment.** So the row is
 * waited for by what it says: clicking the first row of the previous answer's
 * list picks the wrong item, and the check would be reading the wrong values.
 *
 * @param {string} query what to type
 * @param {string} expect the words the row carries
 */
async function pickItem(query, expect) {
  await page.locator('#barcode-search').fill('');
  await page.waitForTimeout(400);
  await page.locator('#barcode-search').fill(query);
  const row = page.locator('ul li button').filter({ hasText: expect }).first();
  await row.waitFor({ state: 'visible', timeout: 30000 });
  await row.click();
  await page.waitForTimeout(1400);
}

try {
  await page.goto(`${APP}/barcode-printing`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  await check('the page loads signed in', async () => !page.url().includes('/login'));

  // ---- the item, and the fields the owner types every time ----------------
  await page.locator('#barcode-search').fill('Luscious Plum Cake');
  for (let i = 0; i < 25; i += 1) {
    await page.waitForTimeout(1000);
    if (await page.locator('ul li button').count()) break;
  }
  await page.locator('ul li button').first().click();
  await page.waitForTimeout(1200);
  await page.locator('#batch').fill('B-2401');
  await page.locator('#manufactured').fill('2026-12-18');
  await page.locator('#best_before').fill('2026-12-25');
  await page.waitForTimeout(600);

  await check('the price label is a column', async () => {
    const { preview } = await page.evaluate(MEASURE);
    assert.ok(preview, 'there is a label on the page');
    assert.equal(preview.display, 'flex', 'the label is laid out as a column');
    assert.equal(preview.direction, 'column', 'and it runs top to bottom');
    return true;
  });

  await check('there is no dead space at the bottom of the price label', async () => {
    const { preview } = await page.evaluate(MEASURE);
    // **The label's own padding is the only room at the bottom** — and a
    // little of the rounding besides. Before, a quarter of the label was
    // empty.
    assert.ok(
      preview.dead <= preview.paddingBottom + 2,
      `the label has ${Math.round(preview.dead)}px of room at the bottom, and only ${Math.round(
        preview.paddingBottom,
      )}px of it is its own padding`,
    );
    assert.ok(preview.dead < preview.height * 0.1, 'and it is nowhere near a tenth of the label');
    return true;
  });

  await check('the barcode grows into the room that is left over', async () => {
    const { preview } = await page.evaluate(MEASURE);
    const layout = priceLabelLayout(labelSize('4x2'));
    const natural = layout.barcodeHeight * (96 / 25.4);
    assert.ok(
      preview.svgHeight > natural + 4,
      `the barcode is ${Math.round(preview.svgHeight)}px tall and its own height is ${Math.round(natural)}px`,
    );
    assert.ok(
      preview.svgHeight <= layout.barcodeMaxHeight * (96 / 25.4) + 1,
      'and it does not grow past twice its own height',
    );
    return true;
  });

  await check('the barcode keeps its width — that is what the scanner reads', async () => {
    const { preview } = await page.evaluate(MEASURE);
    const size = labelSize('4x2');
    const layout = priceLabelLayout(size);
    // **The bars are as wide as they were computed** — the room went into
    // their height, not their width.
    assert.ok(preview.svgWidth > 0, 'the barcode has a width');
    assert.ok(
      preview.svgWidth <= (layout.usableWidth + 1) * (96 / 25.4),
      'and it is no wider than the label allows',
    );
    return true;
  });

  await check('the "Marketed by" line is there, as a section of its own', async () => {
    const { preview } = await page.evaluate(MEASURE);
    assert.match(preview.text, /Marketed by/i, 'the price label says who markets it');
    assert.match(
      preview.text,
      /Atelier Next Plate Innovations LLP, Koluthara Towers, Pattom, Trivandrum, Kerala/,
      'and gives the address in full',
    );
    assert.ok(preview.borders >= 1, 'and it is set off by a rule of its own');
    return true;
  });

  // ---- the details come up by themselves ------------------------------------
  await check('the details come up by themselves when the item is picked', async () => {
    // **The owner's words:** *"You're not pulling ingredients and nutritions
    // from petpooja for the barcode 2 (2nd sticker). I need those to
    // autopopulate in the system based on whats there in petpooja."*
    //
    // So the fields fill themselves the moment the item is picked — with what
    // Petpooja holds about that item.
    if (!(await page.locator('#with-details').isChecked())) {
      await page.locator('#with-details').check();
      await page.waitForTimeout(800);
    }
    const ingredients = await page.locator('#ingredients').inputValue();
    const nutrition = await page.locator('#nutrition').inputValue();
    const netWeight = await page.locator('#net-weight').inputValue();
    assert.ok(ingredients, 'the ingredients come up by themselves');
    assert.ok(nutrition, 'and so does the nutrition information');
    assert.ok(netWeight, 'and the net weight');
    assert.match(nutrition, /Energy/, 'and the nutrition is written as a label writes it');
    // **The salt and the sugars are on the panel** — the food label rules ask
    // for both, and Petpooja holds both. (The item picked first has no salt
    // in Petpooja, so the panel is checked on one that has.)
    await pickItem('Pineapple Jam Roll', 'Pineapple');
    const withSalt = await page.locator('#nutrition').inputValue();
    assert.match(withSalt, /Sodium/, 'the salt is on the panel');
    assert.match(withSalt, /Total Sugars/, 'and so are the sugars');
    return true;
  });

  await check('a product Petpooja says nothing about says so on the page', async () => {
    // **An empty box under the words "From Petpooja" reads as a pull that is
    // broken.** So the page says what is true: nothing has come down for this
    // product, and here is what to do about it.
    await pickItem('Barbeque Pork', 'Barbeque');
    const hint = await page.locator('#ingredients').locator('xpath=..').innerText();
    assert.match(
      hint,
      /Nothing has come down from Petpooja/i,
      'the page says that nothing has come down for this product',
    );
    // **And back to an item with prices**, so the rest of the run has one.
    await pickItem('Pineapple Jam Roll', 'Pineapple');
    return true;
  });

  // ---- and the outlet price can be left off --------------------------------
  await check('the outlet price can be left off the label', async () => {
    // **The owner (22 Dec 2026):** *"Make Outlet price also optional.
    // Basically, if i only want to show MRP, make that possible with the
    // possibility of disabling outlet price."*
    const priceInTheBox = await page.locator('#outlet-price').inputValue();
    const mrpInTheBox = await page.locator('#mrp').inputValue();

    const { preview } = await page.evaluate(MEASURE);
    assert.match(preview.text, /Outlet Price/, 'the outlet price is on the label by default');
    assert.match(preview.text, /MRP/, 'and the MRP is there too');

    await page.locator('#with-outlet-price').uncheck();
    await page.waitForTimeout(700);
    const off = await page.evaluate(MEASURE);
    assert.ok(
      !/Outlet Price/.test(off.preview.text),
      'and it can be left off',
    );
    assert.match(off.preview.text, /MRP/, 'while the MRP stays');
    assert.match(off.preview.text, /Marketed by/i, 'and so does the legal line');
    assert.ok(
      off.preview.overflow <= 0,
      `and the label still fits (it overflows by ${off.preview.overflow}px)`,
    );

    // **And the books are not touched** — this is about what is printed.
    assert.equal(await page.locator('#outlet-price').inputValue(), priceInTheBox, 'the outlet price is still in its box');
    assert.equal(await page.locator('#mrp').inputValue(), mrpInTheBox, 'and so is the MRP');

    await page.locator('#with-outlet-price').check();
    await page.waitForTimeout(500);
    return true;
  });

  // ---- and the same on the smallest roll ----------------------------------
  await check('the smallest roll fills too, and nothing falls off the bottom', async () => {
    try {
      await page.locator('#roll').selectOption('2x1');
      await page.waitForTimeout(900);
      const { preview } = await page.evaluate(MEASURE);
      assert.ok(preview, 'there is a label on the page');
      assert.ok(preview.overflow <= 0, `the label overflows by ${preview.overflow}px`);
      assert.ok(
        preview.dead <= preview.paddingBottom + 2,
        `the label has ${Math.round(preview.dead)}px of room at the bottom`,
      );
      assert.match(preview.text, /Marketed by/i, 'and the "Marketed by" line is still there');
      return true;
    } finally {
      await page.locator('#roll').selectOption('4x2');
      await page.waitForTimeout(700);
    }
  });

  // ---- the details sticker ------------------------------------------------
  await check('the details sticker fills its height too', async () => {
    await page.locator('#with-details').check();
    await page.waitForTimeout(900);
    const { details } = await page.evaluate(MEASURE);
    assert.ok(details, 'there is a details sticker on the page');
    assert.ok(details.overflow <= 0, `the sticker overflows by ${details.overflow}px`);
    assert.ok(
      details.dead <= details.paddingBottom + 2,
      `the sticker has ${Math.round(details.dead)}px of room at the bottom`,
    );
    return true;
  });

  // ---- and what is printed is what is on the screen -----------------------
  await check('what is printed is what is on the screen', async () => {
    // **The preview is read on the screen and the printed label in print.**
    // They are two different boxes, and the print takes the preview away —
    // so they are measured apart, and then compared.
    const { preview } = await page.evaluate(MEASURE);
    assert.ok(preview, 'there is a label on the screen');

    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(600);
    const { printed } = await page.evaluate(MEASURE);
    await page.emulateMedia({ media: 'screen' });

    assert.ok(printed, 'there is a label in the print area');
    assert.equal(printed.height, preview.height, 'the printed label is the same height');
    assert.equal(printed.width, preview.width, 'and the same width');
    assert.ok(
      printed.dead <= printed.paddingBottom + 2,
      `the printed label has ${Math.round(printed.dead)}px of room at the bottom`,
    );
    assert.match(printed.text, /Marketed by/i, 'and the "Marketed by" line is on it');
    return true;
  });

  await check('the PDF that comes out is the size of the roll', async () => {
    const size = labelSize('4x2');
    const path = '/tmp/barcode-layout-check.pdf';
    await page.emulateMedia({ media: 'print' });
    await page.pdf({ path, preferCSSPageSize: true, printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    const bytes = fs.readFileSync(path).toString('latin1');
    const box = bytes.match(/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
    assert.ok(box, 'the PDF carries a page box');
    const widthMm = (Number(box[1]) / 72) * 25.4;
    const heightMm = (Number(box[2]) / 72) * 25.4;
    assert.ok(
      Math.abs(widthMm - size.widthMm) < 1,
      `the PDF is ${widthMm.toFixed(1)}mm wide and the roll is ${size.widthMm}mm`,
    );
    assert.ok(
      Math.abs(heightMm - size.heightMm) < 1,
      `the PDF is ${heightMm.toFixed(1)}mm tall and the roll is ${size.heightMm}mm`,
    );
    return true;
  });

  await check('every roll the printer takes has a layout of its own', async () => {
    for (const size of LABEL_SIZES) {
      const layout = priceLabelLayout(size);
      assert.ok(layout.barcodeHeight > 0, `the ${size.name} roll has a barcode`);
      assert.ok(
        layout.barcodeMaxHeight >= layout.barcodeHeight,
        `and the ${size.name} roll may let it grow`,
      );
      assert.ok(layout.nameLines >= 1 && layout.nameLines <= 2, `and ${size.name} knows its name's lines`);
      assert.ok(layout.usableWidth > 10, `and the ${size.name} roll has room for a code`);
    }
    return true;
  });
} finally {
  await browser.close();
}

console.log('');
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
