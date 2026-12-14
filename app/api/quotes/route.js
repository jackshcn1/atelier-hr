/**
 * app/api/quotes/route.js — the quote book's one way in.
 *
 * A quote is a price list with a number, a date and a company on it. The
 * route uses the signed-in person's own token rather than the service key, so
 * the row-level security on the tables does the deciding: only an
 * administrator, or somebody holding the `manage_quotes` permission, reads
 * the quote book or writes to it.
 *
 * What it answers
 *   GET              every quote, with the figures and the number the next
 *                    quote will carry
 *   POST             raise a quote — the number is taken by the database, so
 *                    two people saving at the same time cannot collide
 *
 * Taking a quote off the book is in `/api/quotes/[id]` — it is an act on one
 * quote, so it lives with the one quote.
 */
import { requirePermission } from '../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { currentActor } from '../../../lib/actor.js';
import {
  cleanLines, companyKey, DEFAULT_TAX_RATE, invoiceDiscount, lineAmounts,
  LINE_TAX_RATES, monthTag, quoteDiscount, quoteNumber, quoteScopeKey,
  quoteShape, quoteTotals, hasDiscount, groupVersions,
} from '../../../lib/quotes.js';
import { readQuoteSettings } from '../../../lib/quoteSettings.js';
import { getSupabase } from '../../../lib/supabaseServer.js';
import { readGstin } from '../../../lib/gstin.js';

/** The counter the serials come from: one run of numbers that never restarts. */
const SCOPE = 'all';

/** A client that acts as the signed-in person, so the database's own rules apply. */
function clientFor(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return { token: null, supabase: null };
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    },
  );
  return { token, supabase };
}

/** The word a person sees when the write was refused because of who they are. */
function writeRefused(error) {
  const message = error?.message || '';
  if (/row-level security|permission denied|not authorized/i.test(message)) {
    return 'Only an administrator, or somebody with the quotes permission, can work with the quote book.';
  }
  return message;
}

/**
 * Read the quote book.
 */
export async function GET(req) {
  const { denied } = await requirePermission(req, 'view_quotes');
  if (denied) return denied;

  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to read the quote book.' }, { status: 401 });
  }

  const { data: quotes, error } = await supabase
    .from('quotes')
    .select('*')
    .order('quote_date', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const list = quotes || [];

  // How many lines each version carries — the list shows it, and it is one
  // query rather than one per quote.
  let lineCounts = new Map();
  if (list.length) {
    const { data: lines } = await supabase
      .from('quote_lines')
      .select('quote_id')
      .in('quote_id', list.map(q => q.id));
    for (const line of lines || []) {
      lineCounts.set(line.quote_id, (lineCounts.get(line.quote_id) || 0) + 1);
    }
  }

  const withCounts = list.map(q => ({ ...q, line_count: lineCounts.get(q.id) || 0 }));

  // **The book shows the quotes, not the versions.** A quote that has been
  // revised is one quote with a few versions of it, and the row carries what
  // the latest version says — that is the quote as it stands.
  const masters = groupVersions(withCounts).map((master) => {
    const latest = master.versions[master.versions.length - 1] || master;
    return {
      ...master,
      total: master.latest_total,
      has_discount: latest.has_discount ?? master.has_discount,
      line_count: latest.line_count || 0,
      version_count: master.versions.length,
    };
  });

  // The number the next quote will carry. It is a preview, not a promise: the
  // number is taken by the database when the quote is actually saved.
  const { data: peek } = await supabase.rpc('peek_quote_serial', { p_scope_key: SCOPE });
  const nextSerial = Number(peek) || 1;
  const today = new Date().toISOString().slice(0, 10);

  return NextResponse.json({
    quotes: masters,
    next: {
      serial: nextSerial,
      number: quoteNumber(nextSerial, today),
    },
  });
}

/**
 * Raise a quote.
 *
 * The number is taken by the database — `next_quote_serial` — and not worked
 * out by the page, because two people can save at the same moment and one
 * number must not be used twice. If the quote cannot be written afterwards,
 * the number is handed back, but only if it is still the last one out.
 */
export async function POST(req) {
  const { denied } = await requirePermission(req, 'manage_quotes');
  if (denied) return denied;

  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to raise a quote.' }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }

  const companyName = String(body?.company_name || '').trim();
  if (!companyName) {
    return NextResponse.json({ error: 'Who is the quote for? A company name is needed.' }, { status: 400 });
  }

  // **The GST number, checked and cleaned.** The form says straight away when
  // a number is written wrongly — but a form can be posted straight to, so the
  // route checks again, from the same rules, so the two cannot disagree.
  //
  // **A number that is not written correctly is refused.** A GST number is a
  // strictly formed fifteen-character code, so a wrong one is a typo and not
  // a judgement on the business. A quote that goes out with a wrong number on
  // it is the thing worth preventing.
  const gstRead = readGstin(body?.company_gst);
  if (gstRead.gstin && !gstRead.ok) {
    return NextResponse.json(
      { error: `The GST number needs a look — ${gstRead.reason}` },
      { status: 400 },
    );
  }
  const companyGst = gstRead.gstin || null;

  const quoteDate = String(body?.quote_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(quoteDate)) {
    return NextResponse.json({ error: 'The quote needs a date.' }, { status: 400 });
  }

  const { lines, errors } = cleanLines(body?.lines);
  if (errors.length) {
    return NextResponse.json({ error: errors[0], errors }, { status: 400 });
  }
  if (!lines.length) {
    return NextResponse.json({ error: 'There is nothing on the quote yet — add at least one line.' }, { status: 400 });
  }

  // **The rate belongs to the line.** A quote of bakery at 5% and canned juice
  // at 12% carries two rates, so the rate is checked on every line.
  const badRate = lines.find(line => !LINE_TAX_RATES.includes(line.tax_rate));
  if (badRate) {
    return NextResponse.json(
      { error: `The tax rate on ${badRate.description} does not look right — it should be ${LINE_TAX_RATES.join('%, ')}%.` },
      { status: 400 },
    );
  }

  // **The terms a quote with none of its own starts with** are the ones in
  // the settings — the owner can change them, and every new quote picks them
  // up. A quote that carries its own terms keeps them.
  const { defaultTerms } = await readQuoteSettings(getSupabase());

  // Take the number.
  const { data: serial, error: serialErr } = await supabase.rpc('next_quote_serial', { p_scope_key: SCOPE });
  if (serialErr || !serial) {
    return NextResponse.json(
      { error: serialErr?.message || 'The quote number could not be taken. Try again.' },
      { status: 500 },
    );
  }
  const serialNumber = Number(serial);
  const scopeKey = quoteScopeKey(quoteDate, SCOPE);
  const number = quoteNumber(serialNumber, quoteDate);

  // **The discount on the quote.** It is either on each line, or on the bill
  // — and it is written as a percentage or as a value.
  const discount = quoteDiscount(body);
  if (discount.mode === 'invoice') {
    if (discount.value === null || discount.value <= 0) {
      return NextResponse.json({ error: 'The discount needs an amount, or a percentage of more than zero.' }, { status: 400 });
    }
    if (discount.type === 'percent' && discount.value > 100) {
      return NextResponse.json({ error: 'A discount cannot be more than 100%.' }, { status: 400 });
    }
  }

  // The arithmetic, worked out here so what is saved is what was shown.
  const worked = lines.map(line => {
    const amounts = lineAmounts(line, line.tax_rate);
    return {
      ...line,
      rate: amounts.rate,
      discounted_rate: amounts.discountedRate,
      rate_incl_tax: amounts.rateInclTax,
      amount: amounts.amount,
    };
  });
  const totals = quoteTotals(
    worked,
    DEFAULT_TAX_RATE,
    discount.mode === 'invoice' ? discount : null,
  );

  // A discount cannot be more than the bill it comes off.
  const wanted = discount.mode === 'invoice'
    ? invoiceDiscount(totals.subtotal, discount)
    : 0;
  if (wanted > totals.discount) {
    return NextResponse.json({ error: 'The discount is more than the bill it comes off.' }, { status: 400 });
  }

  const discounted = hasDiscount(worked) || totals.discount > 0;

  const performedBy = await currentActor(supabase, token);

  const { data: quote, error: quoteErr } = await supabase
    .from('quotes')
    .insert({
      quote_number: number,
      serial: serialNumber,
      scope_key: scopeKey,
      quote_date: quoteDate,
      // The month and year the number carries, locked here and copied to every
      // revision: a quote raised in December still reads `Dec26` in January.
      number_month: monthTag(quoteDate),
      // A quote that is not a revision of another one.
      version: 0,
      master_id: null,
      status: 'active',
      company_name: companyName,
      company_key: companyKey(companyName),
      company_address: String(body?.company_address || '').trim() || null,
      company_gst: companyGst,
      subtotal: totals.subtotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      // The discount on the bill, and how it was written.
      discount_mode: discount.mode,
      discount_type: discount.type,
      discount_value: discount.mode === 'invoice' ? discount.value : null,
      discount_amount: totals.discount,
      round_off: totals.roundOff,
      total: totals.total,
      has_discount: discounted,
      // A quote with no terms of its own carries the standard ones — the
      // terms in the settings, which the owner can change.
      terms: body?.terms === undefined ? defaultTerms : String(body.terms || ''),
      notes: body?.notes ? String(body.notes) : null,
      created_by: performedBy,
      created_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (quoteErr) {
    // The number was taken but the quote was not written, so the number is
    // handed back — unless somebody else has been given one since, in which
    // case the gap stays. A gap in a quote sequence beats a number used twice.
    await supabase.rpc('release_quote_serial', { p_scope_key: SCOPE, p_serial: serialNumber });
    return NextResponse.json({ error: writeRefused(quoteErr) }, { status: 403 });
  }

  const lineRows = worked.map((line, index) => ({
    quote_id: quote.id,
    position: index + 1,
    description: line.description,
    unit: line.unit,
    quantity: line.quantity,
    mrp: line.mrp,
    discounted: line.discounted,
    discount_type: line.discount_type,
    discount_value: line.discount_value,
    tax_rate: line.tax_rate,
    rate: line.rate,
    discounted_rate: line.discounted_rate,
    rate_incl_tax: line.rate_incl_tax,
    amount: line.amount,
  }));

  const { data: savedLines, error: linesErr } = await supabase
    .from('quote_lines')
    .insert(lineRows)
    .select();

  if (linesErr) {
    // The quote exists but its lines do not — a quote with no lines is a
    // lie, so it is taken off the book rather than left there.
    await supabase.from('quote_lines').delete().eq('quote_id', quote.id);
    await supabase.from('quotes').delete().eq('id', quote.id);
    await supabase.rpc('release_quote_serial', { p_scope_key: SCOPE, p_serial: serialNumber });
    return NextResponse.json({ error: writeRefused(linesErr) }, { status: 403 });
  }

  // The company goes on the list, so the next quote for them is quicker and
  // their address and GST number are already filled in.
  const key = companyKey(companyName);
  const { data: known } = await supabase
    .from('quote_companies')
    .select('id, quote_count')
    .eq('name_key', key)
    .maybeSingle();

  const companyDetails = {
    address: String(body?.company_address || '').trim() || null,
    gst: companyGst,
  };

  if (known) {
    await supabase
      .from('quote_companies')
      .update({
        // The company writes its own name its own way, so the name is kept as
        // it was typed. The folded key is what tells two spellings apart.
        name: companyName,
        address: companyDetails.address || undefined,
        gst: companyDetails.gst || undefined,
        quote_count: (Number(known.quote_count) || 0) + 1,
        last_quoted_at: quoteDate,
      })
      .eq('id', known.id);
  } else {
    const { error: companyErr } = await supabase.from('quote_companies').insert({
      name: companyName,
      name_key: key,
      address: companyDetails.address,
      gst: companyDetails.gst,
      quote_count: 1,
      last_quoted_at: quoteDate,
      created_at: new Date().toISOString(),
    });
    // Two quotes saved at the same moment can both be the first for a
    // company; the second one finds the company already there and counts
    // itself in rather than failing the quote it was saving.
    if (companyErr) {
      const { data: raced } = await supabase
        .from('quote_companies')
        .select('id, quote_count')
        .eq('name_key', key)
        .maybeSingle();
      if (raced) {
        await supabase
          .from('quote_companies')
          .update({
            quote_count: (Number(raced.quote_count) || 0) + 1,
            last_quoted_at: quoteDate,
          })
          .eq('id', raced.id);
      }
    }
  }

  // The same shape the read of one quote answers in.
  return NextResponse.json({ ...quoteShape(quote, savedLines || []), versions: [quote] }, { status: 201 });
}
