/**
 * app/api/quotes/[id]/version/route.js — a **new version** of a quote.
 *
 * A quote that is edited does not change: it becomes a new version of itself.
 * The master keeps the number it was raised with (`PI/ATL-054/Dec26`) and each
 * revision takes the next number after the serial (`PI/ATL-054-1/Dec26`).
 *
 * **Only the master takes a number from the counter.** A revision reuses its
 * master's serial, so no number is ever handed out twice.
 *
 * **The month and year are locked at creation.** A quote raised in December
 * and revised in January still reads `Dec26` — the month is copied from the
 * master, never worked out again.
 *
 * **The company name is not editable.** The address and the GST number are:
 * they are the details that change, not the company the quote is for.
 *
 * **The date is the revision's own.** A further discounted version may go out
 * days after the first quote, so the date is typed on the form — and with no
 * date sent, it is today.
 */
import { requirePermission } from '../../../../../lib/access.js';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { currentActor } from '../../../../../lib/actor.js';
import { todayInIST } from '../../../../../lib/financePeriod.js';
import {
  cleanLines, companyKey, DEFAULT_TAX_RATE, invoiceDiscount, lineAmounts, LINE_TAX_RATES,
  quoteDiscount, quoteShape, quoteTotals, hasDiscount, revisionNumber,
} from '../../../../../lib/quotes.js';
import { readGstin } from '../../../../../lib/gstin.js';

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

/** Was it the same number twice? Two people can revise at the same moment. */
function isDuplicateNumber(error) {
  return /duplicate key|unique/i.test(error?.message || '');
}

export async function POST(req, { params }) {
  const { denied } = await requirePermission(req, 'manage_quotes');
  if (denied) return denied;

  const { token, supabase } = clientFor(req);
  if (!token) {
    return NextResponse.json({ error: 'Sign in to revise a quote.' }, { status: 401 });
  }

  const id = params?.id;
  if (!id) {
    return NextResponse.json({ error: 'Which quote?' }, { status: 400 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 });
  }

  // The quote being revised. Revising a revision revises the quote it belongs
  // to — the versions of one quote are one chain.
  const { data: found, error: foundErr } = await supabase
    .from('quotes')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (foundErr) {
    return NextResponse.json({ error: foundErr.message }, { status: 500 });
  }
  if (!found) {
    return NextResponse.json({ error: 'That quote is not on the book.' }, { status: 404 });
  }

  const masterId = found.master_id || found.id;
  let master = found;
  if (found.master_id) {
    const { data: masterRow } = await supabase
      .from('quotes')
      .select('*')
      .eq('id', masterId)
      .maybeSingle();
    if (!masterRow) {
      return NextResponse.json({ error: 'That quote is not on the book.' }, { status: 404 });
    }
    master = masterRow;
  }

  if (master.status === 'cancelled') {
    return NextResponse.json(
      { error: 'This quote has been cancelled, so it cannot be revised. Bring it back first.' },
      { status: 400 },
    );
  }

  const { lines, errors } = cleanLines(body?.lines);
  if (errors.length) {
    return NextResponse.json({ error: errors[0], errors }, { status: 400 });
  }
  if (!lines.length) {
    return NextResponse.json({ error: 'There is nothing on the quote yet — add at least one line.' }, { status: 400 });
  }

  const badRate = lines.find(line => !LINE_TAX_RATES.includes(line.tax_rate));
  if (badRate) {
    return NextResponse.json(
      { error: `The tax rate on ${badRate.description} does not look right — it should be ${LINE_TAX_RATES.join('%, ')}%.` },
      { status: 400 },
    );
  }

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
  const companyName = master.company_name;

  // **The date is the revision's own.** A further discounted version may go
  // out days after the first quote, so the date is typed and not inherited.
  // With no date sent, it is today — in IST, which is the day the business is
  // on.
  const sentDate = String(body?.quote_date || '').slice(0, 10);
  const quoteDate = /^\d{4}-\d{2}-\d{2}$/.test(sentDate) ? sentDate : todayInIST();

  // What the revision starts from is the version being revised — so a detail
  // the owner did not touch keeps the value it had on that version.
  const companyAddress = String(body?.company_address ?? found.company_address ?? '').trim() || null;

  // **The GST number, checked and cleaned** — the same rule as a new quote,
  // from the same place, so a revision cannot carry a number a new quote
  // would have refused.
  const gstRead = readGstin(body?.company_gst ?? found.company_gst);
  if (gstRead.gstin && !gstRead.ok) {
    return NextResponse.json(
      { error: `The GST number needs a look — ${gstRead.reason}` },
      { status: 400 },
    );
  }
  const companyGst = gstRead.gstin || null;

  // **The version number is taken from the database**, and the number itself is
  // the master's serial with the version after it — so the month never moves.
  // Two people revising at the same moment would ask for the same version; the
  // second one is given the next one, so a number is never used twice.
  let saved = null;
  for (let attempt = 0; attempt < 5 && !saved; attempt += 1) {
    const { data: version, error: versionErr } = await supabase.rpc('next_quote_version', { p_master_id: masterId });
    if (versionErr || !version) {
      return NextResponse.json(
        { error: versionErr?.message || 'The revision number could not be taken. Try again.' },
        { status: 500 },
      );
    }
    const versionNumber = Number(version);
    const number = revisionNumber(master.serial, versionNumber, master.number_month);

    const { data: quote, error: quoteErr } = await supabase
      .from('quotes')
      .insert({
        quote_number: number,
        serial: master.serial,
        scope_key: master.scope_key,
        // The date the version goes out on — its own, not the master's.
        quote_date: quoteDate,
        // The month in the number never moves: it is the month the quote was
        // raised in, whatever day this version is dated.
        number_month: master.number_month,
        version: versionNumber,
        master_id: masterId,
        status: 'active',
        company_name: companyName,
        company_key: companyKey(companyName),
        company_address: companyAddress,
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
        terms: body?.terms === undefined ? found.terms : String(body.terms || ''),
        notes: body?.notes === undefined ? found.notes : (body.notes ? String(body.notes) : null),
        created_by: performedBy,
        created_at: new Date().toISOString(),
        revised_at: new Date().toISOString(),
        revised_by: performedBy,
      })
      .select()
      .single();

    if (quoteErr) {
      if (isDuplicateNumber(quoteErr)) continue;
      return NextResponse.json({ error: writeRefused(quoteErr) }, { status: 403 });
    }
    saved = quote;
  }

  if (!saved) {
    return NextResponse.json(
      { error: 'Two people were revising this quote at the same moment. Try again.' },
      { status: 409 },
    );
  }

  const lineRows = worked.map((line, index) => ({
    quote_id: saved.id,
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
    // The version exists but its lines do not — a quote with no lines is a
    // lie, so it is taken off the book rather than left there.
    await supabase.from('quote_lines').delete().eq('quote_id', saved.id);
    await supabase.from('quotes').delete().eq('id', saved.id);
    return NextResponse.json({ error: writeRefused(linesErr) }, { status: 403 });
  }

  // The company's address and GST number may have changed on this revision —
  // the list of companies we have quoted keeps them, so the next quote for
  // that company starts from the right details. The company is not counted
  // again: it is the same quote, revised.
  const key = companyKey(companyName);
  const { data: known } = await supabase
    .from('quote_companies')
    .select('id')
    .eq('name_key', key)
    .maybeSingle();
  if (known) {
    await supabase
      .from('quote_companies')
      .update({
        name: companyName,
        address: companyAddress || undefined,
        gst: companyGst || undefined,
        last_quoted_at: master.quote_date,
      })
      .eq('id', known.id);
  }

  // Every version of the quote it belongs to, newest last.
  const { data: versions } = await supabase
    .from('quotes')
    .select('*')
    .or(`id.eq.${masterId},master_id.eq.${masterId}`)
    .order('version');

  // The same shape the read of one quote answers in.
  return NextResponse.json(
    { ...quoteShape(saved, savedLines || []), versions: versions || [saved] },
    { status: 201 },
  );
}
