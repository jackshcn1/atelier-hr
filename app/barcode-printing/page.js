'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import { createClient } from '../../lib/supabaseClient';
import { can } from '../../lib/permissions.js';
import { barcodeSvg, code128b, fitBarcode } from '../../lib/barcode.js';
import {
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
  labelPrintOrder,
  labelSize,
  manufacturer,
  money,
  mrpFor,
  priceLabelLayout,
  priceLabelMissing,
  priceLabelRows,
} from '../../lib/label.js';

/**
 * app/barcode-printing/page.js — the labels.
 *
 * The owner's ask: *"I need a barcode printing tool. Basically, Petpooja has
 * the short codes for these items which should be converted to the respective
 * barcode."*
 *
 * So: an employee comes here, presses **Sync with Petpooja** so the codes and
 * the prices are the latest, picks **the roll that is in the printer**, types
 * **the name of the product** and picks it out of the list, says **how many
 * stickers** and **which details** are wanted, and prints.
 *
 * ## What is on the label
 *
 * The outlet's name, the item's name, the MRP (optional), the outlet's price,
 * the batch number (optional), the net weight (optional), the date of
 * manufacturing (optional), the best before (optional) — and **the barcode**,
 * which is Petpooja's own short code for the item, drawn so a scanner reads it
 * and a person can read it too.
 *
 * ## The second sticker
 *
 * **Some boxes carry nothing at all**, so the details have to be printed on a
 * sticker of their own. The owner: *"I'm thinking that would be too crowded for
 * a 4 x 2 sticker."* So there is a switch, and when it is on, **every price
 * label is followed by a details sticker** — the maker, the FSSAI licence, the
 * ingredients and the nutrition information.
 *
 * ## The label is laid out at the size of the roll
 *
 * **The printer is a Zeprint ZP401** — four inches wide, 203 dots to the
 * inch, fed with a roll of labels. So the page lays the label out in
 * millimetres at exactly the roll's size, one label to a page, with no
 * margin, and the browser's print dialog sends it straight to the printer.
 *
 * ## The prices come from Petpooja
 *
 * **Petpooja prices every item once for the outlet and again for the
 * delivery apps, and the apps' number is the higher one** — so the apps'
 * price is the MRP and the base price is what the outlet charges. Both may be
 * typed over, because a price on a label is a promise.
 */

const MM_TO_PX = 96 / 25.4;

/** Millimetres as the browser measures them. */
const mm = (value) => `${Number(value || 0) * MM_TO_PX}px`;

/**
 * **What the hint under a field says.**
 *
 * **It says where the value came from — and it says so when there is none.**
 * An empty box under the words *"From Petpooja"* reads as a pull that is
 * broken, and the owner's words were: *"You're not pulling ingredients and
 * nutritions from petpooja for the barcode 2 (2nd sticker). I need those to
 * autopopulate in the system based on whats there in petpooja."*
 *
 * **So an empty box says what is true**: nothing has come down for this
 * product, and here is what to do about it.
 *
 * @param {string} value what is in the field
 * @param {string} [source] where it came from
 * @returns {string} the hint
 */
function fromPetpooja(value, source = 'Petpooja') {
  if (String(value || '').trim()) return `From ${source}, and editable.`;
  return 'Nothing has come down from Petpooja for this product — type it here, or sync from Petpooja.';
}

/**
 * The label itself.
 *
 * **One label, drawn at its true size.** The preview on the page is the same
 * drawing that is printed, at the same millimetres, so what the employee
 * sees is what comes out of the printer.
 */
function Label({ data, size }) {
  const modules = useMemo(() => {
    if (!data?.code) return 0;
    try {
      return code128b(data.code).modules;
    } catch {
      return 0;
    }
  }, [data?.code]);

  // **The measurements of this label** — the type, the barcode's own height and
  // how far the barcode may grow into the room that is left over. They live in
  // `lib/label.js` so that the page draws them and the checks can test them.
  const layout = useMemo(() => priceLabelLayout(size), [size]);

  const fit = useMemo(
    () => fitBarcode(modules, layout.usableWidth, { dotsPerMm: PRINTER_DOTS_PER_MM, quietMm: 1 }),
    [modules, layout.usableWidth],
  );
  const svg = useMemo(
    () => (data?.code ? barcodeSvg(data.code, { moduleWidth: fit.moduleWidth, height: layout.barcodeHeight }) : null),
    [data?.code, fit.moduleWidth, layout.barcodeHeight],
  );

  /**
   * **What the price row says.**
   *
   * **The outlet price is optional** — the employee's own words: *"Make Outlet
   * price also optional. Basically, if i only want to show MRP, make that
   * possible with the possibility of disabling outlet price."* The rule lives
   * in `lib/label.js`, so the page draws it and the checks test it.
   */
  const rows = useMemo(
    () =>
      priceLabelRows({
        mrp: data?.mrp,
        outletPrice: data?.outletPrice,
        batch: data?.batch,
        manufactured: data?.manufactured,
        best_before: data?.best_before,
        showOutletPrice: data?.showOutletPrice !== false,
      }),
    [
      data?.mrp,
      data?.outletPrice,
      data?.batch,
      data?.manufactured,
      data?.best_before,
      data?.showOutletPrice,
    ],
  );

  return (
    <div
      className="label"
      style={{
        width: mm(size.widthMm),
        height: mm(size.heightMm),
        padding: mm(layout.margin),
        fontSize: mm(layout.smallSize),
        lineHeight: 1.2,
        // **The label is a column, and it fills its own height.**
        //
        // It used to be a plain block, so every line sat at the top and the
        // bottom of the label was empty — the owner's words: *"all the details
        // are cramped to the top and lot of space at the bottom"*.
        //
        // So the blocks are spread down the column, and **the barcode takes
        // the room that is left over**: it grows into it (a taller barcode
        // reads more surely), and whatever is left after that is shared out
        // between the blocks. **When a component comes or goes, the column
        // closes up and opens out by itself** — there is no hole at the bottom.
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          fontSize: mm(layout.outletSize),
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          opacity: 0.75,
          flexShrink: 0,
        }}
      >
        {OUTLET_NAME}
      </div>

      <div
        style={{
          fontSize: mm(layout.titleSize),
          fontWeight: 700,
          marginTop: mm(0.6),
          overflow: 'hidden',
          display: '-webkit-box',
          // **The smallest roll carries one line of name.** It is 25 mm tall,
          // and with the barcode, the code, the prices, the batch, the dates
          // and the marketed-by line there is not room for two — the last
          // line was being cut off the bottom.
          WebkitLineClamp: layout.nameLines,
          WebkitBoxOrient: 'vertical',
          flexShrink: 0,
        }}
      >
        {data?.name || 'Item name'}
      </div>

      {/*
       * **The barcode takes the room that is left over.**
       *
       * It is the one part of the label that can grow without harm, so it is
       * the part that grows: the bars get taller — a taller barcode reads
       * more surely — and the **width of the bars never changes**, because
       * that is what the scanner measures.
       *
       * **It may double its height and no more.** Past that it would be a
       * picture rather than a barcode, and the room that is left is spread
       * between the blocks instead.
       */}
      <div
        style={{
          flex: '1 1 auto',
          minHeight: 0,
          maxHeight: mm(layout.barcodeMaxHeight),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        {svg ? (
          <svg
            width={mm(svg.width)}
            height={mm(svg.height)}
            viewBox={`0 0 ${svg.width} ${svg.height}`}
            style={{ height: '100%', minHeight: mm(svg.height * 0.7) }}
            // **The drawing is stretched to the room there is, and only
            // vertically** — the bars grow taller and the bar widths stay
            // exactly as they were computed, because that is the width the
            // scanner reads.
            preserveAspectRatio="none"
            shapeRendering="crispEdges"
          >
            <path d={svg.path} fill="#000" />
          </svg>
        ) : (
          <div style={{ opacity: 0.4 }}>No code</div>
        )}
      </div>

      {data?.code ? (
        <div
          style={{
            textAlign: 'center',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            letterSpacing: '0.12em',
            marginTop: mm(0.6),
            flexShrink: 0,
          }}
        >
          {data.code}
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          gap: mm(2),
          alignItems: 'baseline',
          marginTop: mm(0.8),
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        {rows.map((row) => (
          <span key={row.key}>
            <span style={{ opacity: 0.65 }}>{row.label} </span>
            {row.strong ? <strong>{row.text}</strong> : row.text}
          </span>
        ))}
      </div>

      {/*
       * **Who markets it.** It is on every price label, it is always the same,
       * and it is in a smaller type — it is the last line on the label and it
       * must not push the barcode about.
       *
       * **It is a section of its own**, with a rule above it, so that it
       * cannot be read as part of the line above it and cannot be missed.
       */}
      <div
        style={{
          marginTop: mm(0.5),
          paddingTop: mm(0.6),
          borderTop: `${mm(0.25)} solid rgba(0, 0, 0, 0.28)`,
          fontSize: mm(layout.marketedBySize),
          lineHeight: 1.25,
          opacity: 0.85,
          flexShrink: 0,
        }}
      >
        <strong>Marketed by</strong> {MARKETED_BY}
      </div>
    </div>
  );
}

/**
 * The details sticker — the one that goes on the box.
 *
 * **It carries no barcode.** Two barcodes on one box would be counted twice by
 * the scanner on the Stock Checking page, so the box's code stays on the price
 * label and this sticker carries only what the law asks for.
 *
 * **The item's name is on it** so that the sticker can be matched to the box
 * it belongs to. The **maker, the licence number and the customer care** all
 * follow the maker that was chosen, and the net weight, the ingredients and
 * the nutrition information come from Petpooja and may be typed over.
 */
function DetailsLabel({ data, size }) {
  const lines = useMemo(
    () =>
      detailsLabelLines({
        itemName: data?.name,
        manufacturerId: data?.manufacturerId,
        net_weight: data?.net_weight,
        ingredients: data?.ingredients,
        nutrition: data?.nutrition,
      }),
    [
      data?.name,
      data?.manufacturerId,
      data?.net_weight,
      data?.ingredients,
      data?.nutrition,
    ],
  );

  /**
   * **The sticker's lines, in three sections.**
   *
   * **What the product is, what is in it, and who made it** — and a section
   * with nothing in it is not drawn at all, because most products have no
   * ingredients and no nutrition in Petpooja yet.
   */
  const sections = useMemo(() => {
    const groups = [];
    for (const key of DETAILS_SECTIONS) {
      const linesInSection = lines.filter((line) => line.section === key);
      if (linesInSection.length) groups.push({ key, lines: linesInSection });
    }
    return groups;
  }, [lines]);

  // **The measurements of this sticker** — the same rules as the price label,
  // in `lib/label.js`.
  const layout = useMemo(() => detailsLabelLayout(size), [size]);

  return (
    <div
      className="label details-label"
      style={{
        width: mm(size.widthMm),
        height: mm(size.heightMm),
        padding: mm(layout.margin),
        fontSize: mm(layout.detailSize),
        lineHeight: 1.28,
        background: '#fff',
        color: '#000',
        display: 'flex',
        flexDirection: 'column',
        // **The sticker fills its own height too** — the sections are spread
        // down it rather than all sitting at the top with the bottom empty.
        justifyContent: 'space-between',
        overflow: 'hidden',
      }}
    >
      {sections.map((section, index) => (
        <div
          key={section.key}
          style={{
            flexShrink: 0,
            // **A rule above each section but the first** — so the sticker
            // reads as a document and not as one long list. **The smallest
            // roll has no room for a rule**, so its sections are simply
            // stacked.
            borderTop:
              index === 0 || !layout.sectionRules ? 'none' : `${mm(0.25)} solid rgba(0, 0, 0, 0.25)`,
            paddingTop: index === 0 || !layout.sectionRules ? 0 : mm(0.7),
          }}
        >
          {section.lines.map((line) => (
            <div key={line.key} style={{ marginTop: mm(0.7), overflow: 'hidden' }}>
              {line.label ? <span style={{ opacity: 0.65 }}>{line.label}: </span> : null}
              <span
                style={{
                  fontWeight: line.key === 'name' ? 700 : 400,
                  fontSize: line.key === 'name' ? mm(layout.nameSize) : undefined,
                }}
              >
                {line.text}
                {line.detail ? `, ${line.detail}` : ''}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
export default function BarcodePrintingPage() {
  const supabase = useMemo(() => createClient(), []);

  const [profile, setProfile] = useState(null);
  const [sizeKey, setSizeKey] = useState(DEFAULT_LABEL_SIZE);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [suggesting, setSuggesting] = useState(false);
  const [searched, setSearched] = useState('');
  const [picked, setPicked] = useState(null);
  const [qty, setQty] = useState(1);
  const [batch, setBatch] = useState('');
  const [manufactured, setManufactured] = useState('');
  const [bestBefore, setBestBefore] = useState('');
  const [outletPrice, setOutletPrice] = useState('');
  // **Whether the outlet price goes on the label.** The owner's words (22 Dec
  // 2026): *"Make Outlet price also optional. Basically, if i only want to
  // show MRP, make that possible with the possibility of disabling outlet
  // price."* So it is on by default — the label is as it was — and the
  // employee may leave it off for a run.
  //
  // **This is about what is printed and nothing else.** The outlet price is
  // still what the outlet charges, and the MRP is still worked out from it.
  const [withOutletPrice, setWithOutletPrice] = useState(true);
  // **The details sticker.** The switch is the owner's: *"when I prepare a
  // barcode with the secondary sheet requirement toggled, after each barcode is
  // layed out, lay out the secondary print"*.
  const [withDetails, setWithDetails] = useState(false);
  const [manufacturerId, setManufacturerId] = useState(MANUFACTURERS[0].id);
  // **What Petpooja holds about the item** — pre-filled when the item is
  // chosen, and editable after that.
  const [netWeight, setNetWeight] = useState('');
  const [ingredients, setIngredients] = useState('');
  const [nutrition, setNutrition] = useState('');
  // **How the MRP is worked out.** The mode is a setting, not a per-item
  // value: an employee pricing a run of labels sets it once and it stays.
  const [mrpMode, setMrpMode] = useState('petpooja');
  const [markupPercent, setMarkupPercent] = useState('');
  // **Whether the percentage is the employee's own.** Until they touch it, it
  // is worked out from the item Petpooja has — so the field is never empty
  // and never a guess.
  const [markupTouched, setMarkupTouched] = useState(false);
  const [mrpCustom, setMrpCustom] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const [syncError, setSyncError] = useState('');
  const [printing, setPrinting] = useState(false);
  // **The print area lives on `document.body`** — so that what the browser
  // prints is the label and nothing else. A portal needs the document, and
  // the server has none, so the portal is drawn only after the page has
  // mounted.
  const [mounted, setMounted] = useState(false);

  const size = labelSize(sizeKey);
  const maySync = can(profile, 'refresh_stock_items');

  // **Who is signed in** — so the sync button is only offered to those who
  // may run it. The profile only decides which buttons are offered.
  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const { data: userData } = await supabase.auth.getUser();
        const user = userData?.user;
        if (!live || !user) return;
        const { data } = await supabase
          .from('profiles')
          .select('display_name, role, is_super_admin, permissions, access_status')
          .eq('id', user.id)
          .maybeSingle();
        if (live) setProfile(data || null);
      } catch {
        // The profile only decides which buttons are offered.
      }
    };
    load();
    return () => {
      live = false;
    };
  }, [supabase]);

  // **The suggestions.** The list is what Petpooja last told us, so the
  // dropdown and the label cannot disagree about the price.
  //
  // **The list opens when the person types, not before** — an empty box is an
  // invitation, and a list of twenty-five items nobody asked for is a wall.
  const search = useCallback(async (text) => {
    const wanted = String(text || '').trim();
    if (!wanted) {
      setSuggestions([]);
      setSearched('');
      setSuggesting(false);
      return;
    }
    setSuggesting(true);
    try {
      const response = await fetch(`/api/barcode/items?q=${encodeURIComponent(wanted)}`);
      const body = await response.json();
      setSuggestions(body.items || []);
    } catch {
      setSuggestions([]);
    } finally {
      // **The search is finished, and for this text.** The "nothing matches"
      // line is only true once a search for what is in the box has come back
      // empty — otherwise it flashes for a quarter of a second every time a
      // letter is typed.
      setSearched(wanted);
      setSuggesting(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => search(query), 250);
    return () => clearTimeout(timer);
  }, [query, search]);

  const choose = (item) => {
    setPicked(item);
    setQuery(item.name);
    setSuggestions([]);
    setOutletPrice(item.outlet_price ? String(item.outlet_price) : '');
    // **A price of its own starts from the price Petpooja has**, so it is
    // edited rather than typed from nothing.
    setMrpCustom(item.mrp ? String(item.mrp) : '');
    // **The ingredients and the nutrition information are the new item's.**
    // They belong to the product, so the last product's must not follow this
    // one onto the box — a wrong ingredient list on a right-looking label is
    // worse than a missing one. **They are filled from what Petpooja holds**
    // about the item, so the second time an item is printed they come up by
    // themselves.
    setIngredients(item.ingredients || '');
    setNutrition(item.nutrition || '');
    setNetWeight(item.net_weight || '');
    // **The percentage is worked out from this item** — until the employee has
    // one of their own, which then stands for every item after this one.
    if (!markupTouched) {
      const derived = effectiveMarkup(item.outlet_price, item.mrp);
      setMarkupPercent(derived === null ? '' : String(derived));
    }
  };

  const sync = async () => {
    setSyncing(true);
    setSyncError('');
    setSyncNote('Reading the codes and the prices from Petpooja — this takes a minute or two…');
    try {
      const response = await fetch('/api/stock/refresh', { method: 'POST' });
      const body = await response.json();
      if (!response.ok) {
        setSyncError(body.error || 'Petpooja could not be read.');
        setSyncNote('');
        return;
      }
      setSyncNote(body.note || 'Petpooja has been read.');
      // **The list is asked for again**, so what the employee sees is what the
      // sync just brought in.
      await search(query);
    } catch {
      setSyncError('Petpooja could not be reached.');
      setSyncNote('');
    } finally {
      setSyncing(false);
    }
  };

  // **The MRP that goes on the label** — worked out by the one rule, so the
  // number in the box and the number on the label cannot disagree.
  const labelMrp = mrpFor(mrpMode, {
    outletPrice: outletPrice === '' ? null : Number(outletPrice),
    petpoojaMrp: picked?.mrp ?? null,
    percent: markupPercent === '' ? null : Number(markupPercent),
    custom: mrpCustom === '' ? null : Number(mrpCustom),
  });

  const label = {
    code: picked?.code || '',
    name: picked?.name || '',
    outletPrice: outletPrice === '' ? '' : Number(outletPrice),
    showOutletPrice: withOutletPrice,
    mrp: labelMrp === null ? '' : labelMrp,
    batch,
    manufactured,
    best_before: bestBefore,
  };

  // **What the details sticker carries** — the maker, the licence, the
  // customer care, and what Petpooja holds about this item.
  const maker = manufacturer(manufacturerId);
  const details = {
    name: picked?.name || '',
    manufacturerId,
    net_weight: netWeight,
    ingredients,
    nutrition,
  };

  // **What each sticker is still missing.** The batch number, the dates and
  // the MRP are mandatory on the price label, and the net weight is mandatory
  // on the details sticker — so the print waits for them.
  const priceMissing = priceLabelMissing({
    batch,
    manufactured,
    best_before: bestBefore,
    mrp: labelMrp,
  });
  const detailsMissing = detailsLabelMissing(details);

  // **What the percentage came to**, said in words under the field.
  const markupHint = (() => {
    if (markupPercent === '') return 'Type the percentage over the outlet price.';
    const base = Number(outletPrice);
    const rate = Number(markupPercent);
    if (!Number.isFinite(base) || base <= 0) return 'Type the percentage over the outlet price.';
    const raw = base * (1 + rate / 100);
    return `${money(raw)} becomes ${money(labelMrp)} — rounded to the nearest ${MRP_ROUNDING}.`;
  })();

  const copies = Math.max(1, Math.min(500, Number(qty) || 1));

  const print = () => {
    setPrinting(true);
    // The page has to be laid out before the print dialog opens, or the
    // labels go out at the size they had a moment ago.
    setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 60);
  };

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-12 lg:py-16">
        <div className="flex items-center gap-3 mb-6">
          <Link
            href="/tools"
            className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5"
          >
            ← Tools
          </Link>
          <span className="text-ink-muted text-sm">Tools / Barcode Printing</span>
        </div>

        <div className="page-head mb-8">
          <div>
            <h1 className="page-title font-serif text-4xl lg:text-5xl">Barcode Printing</h1>
            <p className="text-ink-muted mt-3 max-w-2xl">
              Print a label with Petpooja&rsquo;s own code for the item, the price the outlet
              charges, and the MRP it is listed at on the delivery apps.
            </p>
          </div>
        </div>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_420px] items-start">
          {/* ------------------------------------------------------ the form */}
          <div className="space-y-6">
            {/* The sync */}
            <section className="panel p-6">
              <h2 className="panel-title mb-3">
                1 &middot; The codes
              </h2>
              {maySync ? (
                <button
                  type="button"
                  onClick={sync}
                  disabled={syncing}
                  className="btn-primary"
                >
                  {syncing ? 'Syncing with Petpooja…' : 'Sync with Petpooja'}
                </button>
              ) : (
                <p className="text-sm text-ink-muted">
                  The codes are kept up to date by an administrator. Ask one to sync if a
                  label is missing its code.
                </p>
              )}
              {syncNote ? <p className="text-sm text-good mt-3">{syncNote}</p> : null}
              {syncError ? <p className="text-sm text-bad mt-3">{syncError}</p> : null}
            </section>

            {/* The roll */}
            <section className="panel p-6">
              <h2 className="panel-title mb-3">
                2 &middot; The roll in the printer
              </h2>
              <label className="field-label" htmlFor="roll">The roll in the printer</label>
              <select
                id="roll"
                value={sizeKey}
                onChange={(event) => setSizeKey(event.target.value)}
                className="field w-full max-w-sm"
              >
                {LABEL_SIZES.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.name} &mdash; {option.widthMm} × {option.heightMm} mm
                  </option>
                ))}
              </select>
              <p className="text-xs text-ink-muted mt-2">
                {size.note}. The smaller rolls have room for the name, the price and the
                code; the dates need a taller label.
              </p>
            </section>

            {/* The item */}
            <section className="panel p-6">
              <h2 className="panel-title mb-3">
                3 &middot; The item
              </h2>
              <label className="field-label" htmlFor="barcode-search">
                Type the name of the product
              </label>
              <input
                id="barcode-search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPicked(null);
                }}
                placeholder="Start typing the name, or the code…"
                className="field w-full"
                autoComplete="off"
              />

              {suggesting ? (
                <p className="text-xs text-ink-muted mt-2">
                  Looking for it… the first time of the day this can take a few seconds.
                </p>
              ) : null}

              {suggestions.length ? (
                <ul className="mt-2 border border-rule rounded divide-y divide-rule max-h-72 overflow-auto">
                  {suggestions.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => choose(item)}
                        className="w-full text-left px-3 py-2 hover:bg-page text-sm flex items-baseline gap-3"
                      >
                        <span className="flex-1">{item.name}</span>
                        {item.category ? (
                          <span className="text-xs text-ink-muted">{item.category}</span>
                        ) : null}
                        <span className="font-mono text-xs text-ink-muted">{item.code}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {query && !picked && !suggesting && !suggestions.length && searched === query ? (
                <p className="text-xs text-ink-muted mt-2">
                  Nothing in the list matches that. Press Sync with Petpooja, or try part
                  of the name.
                </p>
              ) : null}

              {picked ? (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <div className="field-label">Chosen</div>
                    <div className="text-sm">{picked.name}</div>
                    <div className="text-xs text-ink-muted font-mono mt-0.5">
                      Code {picked.code}
                      {picked.category ? ` · ${picked.category}` : ''}
                    </div>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="outlet-price">
                      Outlet price
                    </label>
                    <input
                      id="outlet-price"
                      type="number"
                      step="0.01"
                      min="0"
                      value={outletPrice}
                      onChange={(event) => setOutletPrice(event.target.value)}
                      className="field w-full"
                    />
                    {/*
                     * **The outlet price is optional on the label.**
                     *
                     * The owner (22 Dec 2026): *"Make Outlet price also optional.
                     * Basically, if i only want to show MRP, make that possible
                     * with the possibility of disabling outlet price."*
                     *
                     * **The price itself is untouched** — it is still what the
                     * outlet charges and the MRP is still worked out from it.
                     * This is only about what the sticker says.
                     */}
                    <label className="flex items-start gap-2 text-xs text-ink-muted mt-2 cursor-pointer">
                      <input
                        id="with-outlet-price"
                        type="checkbox"
                        checked={withOutletPrice}
                        onChange={(event) => setWithOutletPrice(event.target.checked)}
                        className="mt-0.5"
                      />
                      <span>Print the outlet price on the label</span>
                    </label>
                  </div>
                  <div className="sm:col-span-2">
                    <div className="field-label">The MRP — how it is worked out</div>
                    <div className="space-y-2">
                      {MRP_MODES.map((option) => (
                        <label key={option.key} className="flex items-start gap-2 text-sm">
                          <input
                            type="radio"
                            name="mrp-mode"
                            className="mt-0.5"
                            checked={mrpMode === option.key}
                            onChange={() => setMrpMode(option.key)}
                          />
                          <span>
                            {option.label}
                            <span className="text-xs text-ink-muted"> — {option.hint}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {mrpMode === 'markup' ? (
                    <div>
                      <label className="field-label" htmlFor="markup">
                        Markup over the outlet price
                      </label>
                      <input
                        id="markup"
                        type="number"
                        step="1"
                        min="0"
                        value={markupPercent}
                        onChange={(event) => {
                          setMarkupTouched(true);
                          setMarkupPercent(event.target.value);
                        }}
                        className="field w-full"
                      />
                      <p className="text-xs text-ink-muted mt-1">
                        {markupHint}
                      </p>
                    </div>
                  ) : null}

                  <div>
                    <label className="field-label" htmlFor="mrp">
                      MRP
                    </label>
                    <input
                      id="mrp"
                      type="number"
                      step="0.01"
                      min="0"
                      value={label.mrp === '' ? '' : label.mrp}
                      onChange={(event) => setMrpCustom(event.target.value)}
                      readOnly={mrpMode !== 'custom'}
                      className="field w-full"
                    />
                    <p className="text-xs text-ink-muted mt-1">
                      {mrpMode === 'petpooja'
                        ? 'The price on Swiggy and Zomato, as Petpooja has it.'
                        : mrpMode === 'markup'
                          ? 'Worked out from the markup, and rounded to the nearest ten.'
                          : 'The price on the label. Type it in.'}
                    </p>
                  </div>
                </div>
              ) : null}
            </section>

            {/* How many, and what on it */}
            <section className="panel p-6">
              <h2 className="panel-title mb-3">
                4 &middot; How many, and the batch and the dates
              </h2>

              <div className="mb-5">
                <label className="field-label" htmlFor="copies">
                  {withDetails ? 'How many products' : 'How many stickers'}
                </label>
                <input
                  id="copies"
                  type="number"
                  min="1"
                  max="500"
                  value={copies}
                  onChange={(event) => setQty(event.target.value)}
                  className="field w-28"
                />
                <p className="text-xs text-ink-muted mt-1">
                  {withDetails
                    ? `Each product gets a price label and a details sticker — ${copies * 2} stickers in all.`
                    : 'One sticker each.'}
                </p>
              </div>

              {/*
               * **The three that have to be typed in every time.** The owner:
               * *"Batch No (mandatory — human input needed each time),
               * Manufacturing Date (mandatory — human input needed each time),
               * Best Before (mandatory — human input needed each time)"*.
               *
               * So there is no tick box for them — they are asked for every
               * time, and the print waits for them.
               */}
              <div className="grid gap-4 sm:grid-cols-3">
                {LABEL_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="field-label" htmlFor={field.key}>
                      {field.label}
                    </label>
                    <input
                      id={field.key}
                      type={field.type}
                      value={
                        field.key === 'batch'
                          ? batch
                          : field.key === 'manufactured'
                            ? manufactured
                            : bestBefore
                      }
                      onChange={(event) => {
                        if (field.key === 'batch') setBatch(event.target.value);
                        else if (field.key === 'manufactured') setManufactured(event.target.value);
                        else setBestBefore(event.target.value);
                      }}
                      className="field w-full"
                    />
                  </div>
                ))}
              </div>

              {priceMissing.length ? (
                <p className="text-xs text-warn mt-3">
                  The price label still needs {priceMissing.join(' and ')}.
                </p>
              ) : null}
            </section>

            {/* The details sticker */}
            <section className="panel p-6">
              <h2 className="panel-title mb-3">
                5 &middot; The details sticker
              </h2>

              {/*
               * **The switch.** Some boxes carry nothing at all, so the details
               * have to be printed on a sticker of their own. When it is on,
               * every price label is followed by a details sticker.
               */}
              <label className="flex items-start gap-3 text-sm cursor-pointer">
                <input
                  id="with-details"
                  type="checkbox"
                  checked={withDetails}
                  onChange={(event) => setWithDetails(event.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">This product needs a details sticker</span>
                  <span className="block text-xs text-ink-muted mt-0.5">
                    A second sticker for every price label &mdash; the net weight, the
                    ingredients, the nutrition information, who made it, the FSSAI licence
                    and the customer care.
                  </span>
                </span>
              </label>

              {withDetails ? (
                <div className="mt-5 space-y-4">
                  <div>
                    <label className="field-label" htmlFor="net-weight">
                      Net weight
                    </label>
                    <input
                      id="net-weight"
                      value={netWeight}
                      onChange={(event) => setNetWeight(event.target.value)}
                      placeholder="500 g"
                      className="field w-full"
                    />
                    <p className="text-xs text-ink-muted mt-1">
                      {fromPetpooja(netWeight, "the product's name in Petpooja")}
                    </p>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="ingredients">
                      Ingredients
                    </label>
                    <textarea
                      id="ingredients"
                      rows={2}
                      value={ingredients}
                      onChange={(event) => setIngredients(event.target.value)}
                      placeholder="Wheat flour, sugar, butter, eggs, cream"
                      className="field w-full"
                    />
                    <p className="text-xs text-ink-muted mt-1">
                      {fromPetpooja(ingredients)}
                    </p>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="nutrition">
                      Nutrition information
                    </label>
                    <textarea
                      id="nutrition"
                      rows={2}
                      value={nutrition}
                      onChange={(event) => setNutrition(event.target.value)}
                      placeholder="Per 100 g &mdash; Energy 320 kcal, Total Fat 12 g, Sodium 200 mg, Total Carbohydrate 45 g, Total Sugars 20 g, Protein 4 g"
                      className="field w-full"
                    />
                    <p className="text-xs text-ink-muted mt-1">
                      {fromPetpooja(nutrition)}
                    </p>
                  </div>

                  <div>
                    <label className="field-label" htmlFor="manufacturer">
                      Manufactured by
                    </label>
                    <select
                      id="manufacturer"
                      value={manufacturerId}
                      onChange={(event) => setManufacturerId(event.target.value)}
                      className="field w-full"
                    >
                      {MANUFACTURERS.map((maker) => (
                        <option key={maker.id} value={maker.id}>
                          {maker.name} &mdash; {maker.address}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-ink-muted mt-1">
                      FSSAI License No {maker.fssai} and the customer care go on the
                      sticker with it.
                    </p>
                  </div>

                  {detailsMissing.length ? (
                    <p className="text-xs text-warn">
                      The details sticker still needs {detailsMissing.join(' and ')}.
                    </p>
                  ) : (
                    <p className="text-xs text-good">
                      The details sticker is ready &mdash; it will print after each price
                      label.
                    </p>
                  )}
                </div>
              ) : null}
            </section>
          </div>

          {/* ---------------------------------------------------- the preview */}
          <div className="lg:sticky lg:top-8 space-y-4">
            <div className="panel p-6">
              <h2 className="panel-title mb-3">
                {withDetails ? 'The two stickers' : 'The label'}
              </h2>
              <div className="flex flex-col items-center gap-4 py-4 bg-page rounded overflow-auto">
                <div
                  id="label-preview"
                  style={{
                    background: '#fff',
                    color: '#000',
                    boxShadow: '0 1px 6px rgba(0,0,0,0.18)',
                    display: 'flex',
                    flexDirection: 'column',
                  }}
                >
                  <Label data={label} size={size} />
                </div>
                {withDetails ? (
                  <div
                    id="details-preview"
                    style={{
                      background: '#fff',
                      color: '#000',
                      boxShadow: '0 1px 6px rgba(0,0,0,0.18)',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    <DetailsLabel data={details} size={size} />
                  </div>
                ) : null}
              </div>
              <p className="text-xs text-ink-muted mt-3">
                {withDetails
                  ? `Both drawn at their true size — ${size.widthMm} × ${size.heightMm} mm. The details sticker prints after each price label.`
                  : `Drawn at its true size — ${size.widthMm} × ${size.heightMm} mm.`}
              </p>

              <button
                type="button"
                onClick={print}
                disabled={!picked || priceMissing.length > 0 || (withDetails && detailsMissing.length > 0)}
                className="btn-primary w-full mt-4"
              >
                {printing
                  ? 'Opening the printer…'
                  : withDetails
                    ? `Print ${copies * 2} stickers`
                    : `Print ${copies} label${copies > 1 ? 's' : ''}`}
              </button>
              {!picked ? (
                <p className="text-xs text-ink-muted mt-2">Choose an item first.</p>
              ) : null}
              {picked && priceMissing.length ? (
                <p className="text-xs text-warn mt-2">
                  The price label still needs {priceMissing.join(' and ')}.
                </p>
              ) : null}
              {picked && !priceMissing.length && withDetails && detailsMissing.length ? (
                <p className="text-xs text-warn mt-2">
                  The details sticker still needs {detailsMissing.join(' and ')}.
                </p>
              ) : null}
              {/*
               * **Setting the printer.**
               *
               * The label is laid out at exactly the roll's size, and the PDF
               * that comes out of it is that size too — **101 × 51 mm for the
               * 4 × 2 roll**, which is the roll in Atelier's printer. What goes
               * wrong is not the label: it is that something on the way to the
               * printer **scales it up**, and a label a third too big runs onto
               * the label next to it.
               *
               * So the two settings are named here, with the numbers, because
               * the printer's own setup is the one place they can be got
               * wrong and nothing on the label shows it.
               */}
              <div className="mt-4 border border-rule rounded p-3">
                <div className="text-xs font-semibold mb-2">Setting the printer — once</div>
                <p className="text-xs text-ink-muted mb-2">
                  Pick the roll that is <strong className="text-ink">really</strong> in the
                  printer — the page is laid out at exactly that width.
                </p>
                <ul className="text-xs text-ink-muted space-y-1.5">
                  <li>
                    <strong className="text-ink">In the printer&rsquo;s own setup</strong> (on the
                    computer it is plugged into): the paper width{' '}
                    <strong className="text-ink">{size.widthMm} mm</strong> ({size.widthIn} inch)
                    and the scale <strong className="text-ink">100%</strong>. Not
                    &ldquo;fit to page&rdquo; — that scales the label up, and it then runs onto the
                    label next to it.
                  </li>
                  <li>
                    <strong className="text-ink">In the browser&rsquo;s print window</strong>: Scale{' '}
                    <strong className="text-ink">100%</strong>, and{' '}
                    <strong className="text-ink">headers and footers off</strong>.
                  </li>
                  <li>
                    <strong className="text-ink">Print straight to the printer</strong> — choose the
                    ZP401 as the destination. A saved PDF works too, but open it with the scale at
                    100%, or the viewer will enlarge it to fill the paper.
                  </li>
                  <li>
                    Print <strong className="text-ink">one</strong> first and check that the bars
                    and the words sit inside a single label.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------- the printing */}
      <style jsx global>{`
        @page { size: ${size.widthMm}mm ${size.heightMm}mm; margin: 0; }

        /* **The labels are not part of the page** — they are what the printer
           is given. So they are kept off the screen, and for the print
           everything else is taken away: content that is merely invisible
           still takes up room, and every room it takes is a blank page. */
        #print-area { display: none; }

        @media print {
          body { background: #fff !important; }
          body > *:not(#print-area) { display: none !important; }
          #print-area {
            display: block !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          /* **One page break per sticker** — the wrapper, and not the label
             inside it. The label carries the same class, and a break on both
             would put a blank page between every two stickers. */
          #print-area > .label {
            page-break-after: always;
            break-after: page;
            margin: 0 !important;
            border: 0 !important;
            box-shadow: none !important;
            display: flex !important;
            flex-direction: column !important;
            overflow: hidden !important;
          }
        }
      `}</style>

      {mounted
        ? createPortal(
            <div id="print-area" aria-hidden="true">
              {/*
               * **The order the stickers print in.** The details sticker follows
               * its own price label — the owner's words: *"after each barcode is
               * layed out, lay out the secondary print"*.
               */}
              {labelPrintOrder(copies, withDetails).map((kind, index) => (
                <div
                  key={`${kind}-${index}`}
                  className="label"
                  style={{
                    width: mm(size.widthMm),
                    height: mm(size.heightMm),
                    // **No padding of its own** — the label inside carries its
                    // own. A second padding here squashed the printed label by
                    // four millimetres, so the print was not the drawing on the
                    // screen.
                    padding: 0,
                    background: '#fff',
                    color: '#000',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                  }}
                >
                  {kind === 'main' ? (
                    <Label data={label} size={size} />
                  ) : (
                    <DetailsLabel data={details} size={size} />
                  )}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </main>
  );
}
