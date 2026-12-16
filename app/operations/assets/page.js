'use client';

/**
 * app/operations/assets/page.js — the asset register.
 *
 * One list of everything the restaurant owns: a chiller, a freezer, a table,
 * a staff uniform. Each one is filed under a **category** (Kitchen Equipment,
 * Furniture, Uniform, Electronics), is a **type** within that category, and
 * sits in a **location** (Kitchen, Restaurant, Office, Sales Counter).
 *
 * The register reads by category, because that is how a kitchen thinks: all
 * the chillers together, all the furniture together. Each category expands to
 * show the individual things under it, with the state of each — its
 * condition, where it is, who has it, and what is open on it.
 *
 * Two things are said in `lib/assets.js` and nowhere else: how an asset
 * number is made, and what "condition" and "status" mean.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../../../lib/supabaseClient';
import {
  CONDITIONS,
  STATUSES,
  STATUS_TONE,
  CONDITION_TONE,
  WITH_EMPLOYEE,
  assetNumbers,
  groupByCategory,
  assetFigures,
  warrantyTill,
} from '../../../lib/assets.js';
import { CADENCES } from '../../../lib/calendar.js';

/**
 * One field of the form.
 *
 * The form is long — an asset has a lot to say — so it is cut into sections
 * with a heading each, and every field says what it is for.
 */
function Field({ id, label, hint, children }) {
  return (
    <div>
      <label className="field-label" htmlFor={id}>{label}</label>
      {children}
      {hint && <span className="text-[11px] text-ink-muted mt-1 block">{hint}</span>}
    </div>
  );
}

/** One part of the form, under a heading. */
function Section({ title, hint, cols = 3, children }) {
  const columns = cols === 2 ? 'md:grid-cols-2' : cols === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3';
  return (
    <div className="mb-6">
      <h3 className="font-serif text-base mb-1">{title}</h3>
      {hint && <p className="text-[11px] text-ink-muted mb-3">{hint}</p>}
      <div className={`grid grid-cols-1 ${columns} gap-4`}>{children}</div>
    </div>
  );
}

const EMPTY_FORM = {
  category_id: '',
  type_id: '',
  location_id: '',
  name: '',
  quantity: '1',
  brand: '',
  model_name: '',
  condition: 'Brand New',
  status: 'Available',
  assigned_employee_id: '',
  purchase_date: '',
  purchase_price: '',
  warranty_months: '12',
  extended_warranty: false,
  extended_warranty_months: '0',
  warranty_contact: '',
  vendor_id: '',
  invoice_url: '',
  notes: '',
  maintenance_cadence: '',
  maintenance_task: '',
};

export default function AssetsPage() {
  const supabase = useMemo(() => createClient(), []);

  const [assets, setAssets] = useState([]);
  const [categories, setCategories] = useState([]);
  const [types, setTypes] = useState([]);
  const [locations, setLocations] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [openGroups, setOpenGroups] = useState({});

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // The two files that belong to an asset: a photograph of the thing, and the
  // invoice it was bought on. They are chosen here and uploaded once the
  // assets are on the books.
  const [photoFile, setPhotoFile] = useState(null);
  const [invoiceFile, setInvoiceFile] = useState(null);

  /** The bearer token the API route needs, so the database's own rules apply. */
  const authHeaders = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, [supabase]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/assets', { headers: await authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The asset register could not be read.');
      setAssets(json.assets || []);
      setCategories(json.categories || []);
      setTypes(json.types || []);
      setLocations(json.locations || []);
      setEmployees(json.employees || []);
      setVendors(json.vendors || []);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => { load(); }, [load]);

  const employeeById = useMemo(
    () => new Map(employees.map(e => [e.employee_id, e])),
    [employees],
  );
  const typeById = useMemo(() => new Map(types.map(t => [t.id, t])), [types]);

  // The types that belong to the category chosen in the form.
  //
  // **Nothing until a category is picked** — the type list belongs to a
  // category, and offering every type at once offered a type with no
  // category behind it.
  const typesForForm = useMemo(() => {
    if (!form.category_id) return [];
    const categoryName = categories.find(c => String(c.id) === String(form.category_id))?.name;
    return types.filter(t => t.category === categoryName);
  }, [types, categories, form.category_id]);

  /**
   * The numbers this form is about to hand out.
   *
   * The same working-out the server does, so a person can see what is coming
   * before they save it — twelve chairs become twelve numbers, not one row
   * saying twelve.
   */
  const previewNumbers = useMemo(() => {
    const category = categories.find(c => String(c.id) === String(form.category_id));
    const type = types.find(t => String(t.id) === String(form.type_id));
    if (!category || !type) return [];
    const quantity = Math.max(1, Number(form.quantity) || 1);
    return assetNumbers(
      category.prefix,
      type.prefix,
      quantity,
      assets.map(a => a.asset_number).filter(Boolean),
    );
  }, [form.category_id, form.type_id, form.quantity, categories, types, assets]);

  /** The warranty's last day — the same working-out the register and the calendar do. */
  const warrantyEnd = useMemo(
    () => warrantyTill(form.purchase_date, Number(form.warranty_months) || 0),
    [form.purchase_date, form.warranty_months],
  );

  /** Whether the holder is asked for at all. */
  const wantsHolder = form.status === WITH_EMPLOYEE;

  const figures = useMemo(() => assetFigures(assets), [assets]);

  const groups = useMemo(() => groupByCategory(assets, categories), [assets, categories]);

  // What the search and the filter leave.
  const visibleGroups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return groups
      .map(group => {
        let list = group.assets;
        if (filter === 'maintenance') list = list.filter(a => (a.open_maintenance_jobs || []).length > 0);
        else if (filter === 'holder') list = list.filter(a => !!a.assigned_employee_id);
        else if (filter === 'available') list = list.filter(a => a.status === 'Available');
        if (needle) {
          list = list.filter(a => [
            a.asset_number, a.name, a.brand, a.model_name, a.location_name, a.type_name,
          ].filter(Boolean).join(' ').toLowerCase().includes(needle));
        }
        return { ...group, assets: list };
      })
      .filter(group => group.assets.length > 0 || (!needle && filter === 'all'));
  }, [groups, search, filter]);

  const toggleGroup = (id) => setOpenGroups(prev => ({ ...prev, [id]: !prev[id] }));

  const setField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));

  /**
   * The status changed.
   *
   * A holder only means something when the status says the thing is with
   * somebody, so moving away from that status lets the person go.
   */
  const setStatus = (value) => setForm(prev => ({
    ...prev,
    status: value,
    assigned_employee_id: value === WITH_EMPLOYEE ? prev.assigned_employee_id : '',
  }));

  const openForm = () => {
    setForm({ ...EMPTY_FORM });
    setPhotoFile(null);
    setInvoiceFile(null);
    setError('');
    setMessage('');
    setShowForm(true);
  };

  /**
   * Put a file into Drive and attach it to the assets it belongs to.
   *
   * One file can serve a whole batch: twelve chairs bought together share the
   * invoice, and one photograph of the model covers all twelve.
   */
  const uploadFile = async (kind, file, numbers) => {
    const body = new FormData();
    body.append('file', file);
    body.append('kind', kind);
    body.append('asset_numbers', numbers.join(','));
    const res = await fetch('/api/assets/files', {
      method: 'POST',
      headers: await authHeaders(),
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: json.error || 'The file could not be uploaded.' };
    return { ok: true, name: json.name };
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const quantity = Math.max(1, Number(form.quantity) || 1);
      const status = form.status || 'Available';
      const body = {
        category_id: form.category_id || null,
        type_id: form.type_id || null,
        location_id: form.location_id || null,
        name: form.name || typeById.get(Number(form.type_id))?.name || '',
        quantity,
        brand: form.brand || null,
        model_name: form.model_name || null,
        condition: form.condition,
        status,
        // The holder belongs to the status: only a thing that is *with* an
        // employee is assigned to one.
        assigned_employee_id: status === WITH_EMPLOYEE ? (form.assigned_employee_id || null) : null,
        purchase_date: form.purchase_date || null,
        purchase_price: form.purchase_price === '' ? null : Number(form.purchase_price),
        warranty_months: Number(form.warranty_months) || 0,
        warranty_till: warrantyEnd,
        extended_warranty: form.extended_warranty,
        extended_warranty_months: Number(form.extended_warranty_months) || 0,
        warranty_contact: form.warranty_contact || null,
        vendor_id: form.vendor_id || null,
        invoice_url: form.invoice_url || null,
        notes: form.notes || null,
        // The service schedule. Most things have none, and that is fine —
        // only the equipment that needs looking after gets one.
        maintenance_cadence: form.maintenance_cadence || null,
        maintenance_task: form.maintenance_task || null,
      };

      const res = await fetch('/api/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The asset could not be saved.');

      const created = (json.assets || []).map(a => a.asset_number);

      // **The assets go on the books first, then the files go up.** A failed
      // upload must never lose the asset itself, so the two are separate
      // steps and a failure in the second is said out loud.
      const problems = [];
      for (const [kind, file] of [['invoice', invoiceFile], ['photo', photoFile]]) {
        if (!file || created.length === 0) continue;
        const up = await uploadFile(kind, file, created);
        if (!up.ok) problems.push(`${kind === 'photo' ? 'The photograph' : 'The invoice'} could not be uploaded: ${up.error}`);
      }

      const added = json.created === 1
        ? 'Added to the register.'
        : `${json.created} assets added to the register.`;
      setMessage(problems.length ? `${added} ${problems.join(' ')}` : added);
      setPhotoFile(null);
      setInvoiceFile(null);
      setShowForm(false);
      await load();
      // Open the category the new things landed in, so they can be seen
      // rather than filed away behind a collapsed row.
      if (form.category_id) {
        setOpenGroups(prev => ({ ...prev, [form.category_id]: true }));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (assetNumber) => {
    if (!window.confirm(`Take ${assetNumber} off the register?`)) return;
    setError('');
    try {
      const res = await fetch(`/api/assets?asset_number=${encodeURIComponent(assetNumber)}`, {
        method: 'DELETE',
        headers: await authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'The asset could not be removed.');
      setMessage(`${assetNumber} was taken off the register.`);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const statusPill = (asset) => {
    const tone = STATUS_TONE[asset.status] || 'quiet';
    const jobs = asset.open_maintenance_jobs || [];
    if (jobs.length > 0) {
      return (
        <span className={`pill pill-${tone} text-xs`} title={jobs.map(j => `${j.id} — ${j.status}`).join('\n')}>
          In maintenance
        </span>
      );
    }
    return <span className={`pill pill-${tone} text-xs`}>{asset.status}</span>;
  };

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/operations" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">← Operations</Link>
          <span className="text-ink-muted text-sm">Module / Operations</span>
        </div>

        <div className="page-head mb-10">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Assets</h1>
          <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
            Everything the restaurant owns — by category, then one by one.
          </p>
        </div>

        {loadError && (
          <div className="panel bg-surface border border-bad/40 rounded-card mb-6">
            <div className="panel-body p-5 text-sm text-bad">The register could not be loaded: {loadError}</div>
          </div>
        )}

        {message && (
          <div className="panel bg-surface border border-rule-soft rounded-card mb-6">
            <div className="panel-body p-5 text-sm text-good">{message}</div>
          </div>
        )}
        {error && (
          <div className="panel bg-surface border border-bad/40 rounded-card mb-6">
            <div className="panel-body p-5 text-sm text-bad">{error}</div>
          </div>
        )}

        {/* ---- the three figures ---- */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 lg:gap-6 mb-8">
          <div className="panel bg-surface border border-rule-soft rounded-card">
            <div className="panel-body p-6">
              <p className="figure-label">Assets on the books</p>
              <p className="figure">{figures.total}</p>
              <p className="note mt-1">Everything we own, counted</p>
            </div>
          </div>
          <div className="panel bg-surface border border-rule-soft rounded-card">
            <div className="panel-body p-6">
              <p className="figure-label">In maintenance</p>
              <p className="figure">{figures.inMaintenance}</p>
              <p className="note mt-1">Something is open on it</p>
            </div>
          </div>
          <div className="panel bg-surface border border-rule-soft rounded-card">
            <div className="panel-body p-6">
              <p className="figure-label">With a person</p>
              <p className="figure">{figures.withHolder}</p>
              <p className="note mt-1">Signed out to a member of staff</p>
            </div>
          </div>
        </div>

        {/* ---- the toolbar ---- */}
        <div className="flex flex-wrap items-center gap-3 mb-6">
          <button onClick={openForm} className="btn-primary text-sm px-4 py-2">+ Add assets</button>
          <div className="flex gap-2">
            {[
              ['all', 'All'],
              ['maintenance', 'In maintenance'],
              ['holder', 'With a person'],
              ['available', 'Available'],
            ].map(([value, label]) => (
              <button
                key={value}
                onClick={() => setFilter(value)}
                className={`text-xs px-3 py-1.5 rounded-control border transition-colors ${
                  filter === value ? 'border-accent text-accent bg-accent-wash' : 'border-rule text-ink-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            className="field text-sm flex-1 min-w-[220px]"
            placeholder="Find something — a name, a number, a brand"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {/* ---- the form ---- */}
        {showForm && (
          <form onSubmit={save} className="panel bg-surface border border-rule rounded-card mb-8">
            <div className="panel-body p-6 lg:p-8">
              <div className="flex items-center justify-between mb-6">
                <h2 className="font-serif text-xl">Add to the register</h2>
                <button type="button" onClick={() => setShowForm(false)} className="btn-quiet text-xs px-2.5 py-1.5">Cancel</button>
              </div>

              {/* ---- what it is ---- */}
              <Section
                title="What it is"
                hint="The number is made from the category and the type, and it is worked out in the order the register already holds them."
              >
                <Field id="asset-category" label="Category">
                  <select
                    className="field text-sm bg-surface"
                    id="asset-category" value={form.category_id}
                    onChange={e => { setField('category_id', e.target.value); setField('type_id', ''); }}
                  >
                    <option value="">Choose</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </Field>
                <Field id="asset-type" label="Type">
                  <select
                    className="field text-sm bg-surface" id="asset-type" value={form.type_id}
                    onChange={e => setField('type_id', e.target.value)} required
                  >
                    <option value="">Choose</option>
                    {typesForForm.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </Field>
                <Field id="asset-quantity" label="How many" hint="More than one gives each one its own number.">
                  <input
                    type="number" min="1" max="200" className="field text-sm"
                    id="asset-quantity" value={form.quantity}
                    onChange={e => setField('quantity', e.target.value)}
                  />
                </Field>
              </Section>

              {/* The numbers it is about to hand out. */}
              <div className="-mt-4 mb-6">
                {previewNumbers.length === 0 ? (
                  <p className="text-[11px] text-ink-muted">
                    Choose a type and the number it will carry is shown here.
                  </p>
                ) : (
                  <p className="text-[11px] text-ink-muted">
                    The number{previewNumbers.length > 1 ? 's' : ''} it will carry:{' '}
                    <span className="font-medium text-ink">
                      {previewNumbers.length > 1
                        ? `${previewNumbers[0]} – ${previewNumbers[previewNumbers.length - 1]}`
                        : previewNumbers[0]}
                    </span>
                    {previewNumbers.length > 1 && (
                      <span> — {previewNumbers.length} of them, one each.</span>
                    )}
                  </p>
                )}
              </div>

              {/* ---- which one ---- */}
              <Section title="Which one" cols={3}>
                <Field id="asset-name" label="Name" hint="Leave blank to use the type.">
                  <input className="field text-sm" id="asset-name" value={form.name} onChange={e => setField('name', e.target.value)} />
                </Field>
                <Field id="asset-brand" label="Brand">
                  <input className="field text-sm" id="asset-brand" value={form.brand} onChange={e => setField('brand', e.target.value)} />
                </Field>
                <Field id="asset-model" label="Model">
                  <input className="field text-sm" id="asset-model" value={form.model_name} onChange={e => setField('model_name', e.target.value)} />
                </Field>
              </Section>

              {/* ---- where it is and who has it ---- */}
              <Section title="Where it is, and who has it" cols={4}>
                <Field id="asset-location" label="Where it is">
                  <select className="field text-sm bg-surface" id="asset-location" value={form.location_id} onChange={e => setField('location_id', e.target.value)}>
                    <option value="">Not set</option>
                    {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </Field>
                <Field id="asset-condition" label="Condition">
                  <select className="field text-sm bg-surface" id="asset-condition" value={form.condition} onChange={e => setField('condition', e.target.value)}>
                    {CONDITIONS.map(c => <option key={c}>{c}</option>)}
                  </select>
                </Field>
                <Field id="asset-status" label="Status">
                  <select className="field text-sm bg-surface" id="asset-status" value={form.status} onChange={e => setStatus(e.target.value)}>
                    {STATUSES.map(s => <option key={s}>{s}</option>)}
                  </select>
                </Field>
                {wantsHolder && (
                  <Field id="asset-holder" label="With" hint="Only the people still with us.">
                    <select
                      className="field text-sm bg-surface" id="asset-holder" value={form.assigned_employee_id}
                      onChange={e => setField('assigned_employee_id', e.target.value)} required
                    >
                      <option value="">Choose</option>
                      {employees.map(e => <option key={e.employee_id} value={e.employee_id}>{e.name}</option>)}
                    </select>
                  </Field>
                )}
              </Section>

              {/* ---- the money and the warranty ---- */}
              <Section
                title="What it cost, and what it is covered for"
                cols={3}
                hint="The warranty runs from the day it was bought, and its last day comes up on the calendar."
              >
                <Field id="asset-purchased" label="Bought on">
                  <input type="date" className="field text-sm" id="asset-purchased" value={form.purchase_date} onChange={e => setField('purchase_date', e.target.value)} />
                </Field>
                <Field id="asset-price" label="Buying price (₹)">
                  <input type="number" min="0" className="field text-sm" id="asset-price" value={form.purchase_price} onChange={e => setField('purchase_price', e.target.value)} />
                </Field>
                <Field id="asset-vendor" label="Bought from">
                  <select className="field text-sm bg-surface" id="asset-vendor" value={form.vendor_id} onChange={e => setField('vendor_id', e.target.value)}>
                    <option value="">Not set</option>
                    {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </Field>
                <Field id="asset-warranty" label="Warranty (months)">
                  <input type="number" min="0" className="field text-sm" id="asset-warranty" value={form.warranty_months} onChange={e => setField('warranty_months', e.target.value)} />
                </Field>
                <Field id="asset-warranty-until" label="Covered until">
                  <input className="field text-sm bg-page text-ink-muted" disabled id="asset-warranty-until" value={warrantyEnd || '—'} />
                </Field>
                <Field id="asset-warranty-contact" label="Warranty contact">
                  <input className="field text-sm" id="asset-warranty-contact" value={form.warranty_contact} onChange={e => setField('warranty_contact', e.target.value)} />
                </Field>
                <Field id="asset-extended" label="Extended warranty">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox" id="asset-extended" className="h-4 w-4"
                      checked={form.extended_warranty}
                      onChange={e => setField('extended_warranty', e.target.checked)}
                    />
                    <span>Yes</span>
                    {form.extended_warranty && (
                      <input
                        type="number" min="0" placeholder="Months" className="field text-sm w-24 ml-2"
                        value={form.extended_warranty_months}
                        onChange={e => setField('extended_warranty_months', e.target.value)}
                      />
                    )}
                  </div>
                </Field>
              </Section>

              {/* ---- the paperwork ---- */}
              <Section
                title="The paperwork"
                cols={2}
                hint="Both files go into the restaurant's own Google Drive, and the site serves them back — one photograph covers the whole batch, and one invoice covers everything bought on it."
              >
                <Field id="asset-photo" label="A photograph of it" hint="A JPEG, a PNG or a WebP.">
                  <input
                    type="file" id="asset-photo" accept="image/jpeg,image/png,image/webp"
                    className="field text-sm"
                    onChange={e => setPhotoFile(e.target.files?.[0] || null)}
                  />
                  {photoFile && <span className="text-[11px] text-ink-muted mt-1 block">{photoFile.name}</span>}
                </Field>
                <Field id="asset-invoice" label="The invoice it was bought on" hint="A PDF or a photograph of it.">
                  <input
                    type="file" id="asset-invoice" accept="application/pdf,image/jpeg,image/png"
                    className="field text-sm"
                    onChange={e => setInvoiceFile(e.target.files?.[0] || null)}
                  />
                  {invoiceFile && <span className="text-[11px] text-ink-muted mt-1 block">{invoiceFile.name}</span>}
                </Field>
              </Section>

              {/* ---- the service schedule ---- */}
              <Section
                title="Service schedule"
                cols={2}
                hint="Most things need none. The ones that do — an AC that is serviced twice a year, a gas burner that is cleaned every three months — come round on the calendar."
              >
                <Field id="asset-cadence" label="How often">
                  <select className="field text-sm bg-surface" id="asset-cadence" value={form.maintenance_cadence} onChange={e => setField('maintenance_cadence', e.target.value)}>
                    <option value="">No scheduled service</option>
                    {CADENCES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </Field>
                <Field id="asset-task" label="What is done">
                  <input className="field text-sm" id="asset-task" placeholder="Cleaning, servicing…" value={form.maintenance_task} onChange={e => setField('maintenance_task', e.target.value)} />
                </Field>
              </Section>

              {/* ---- notes ---- */}
              <div className="mb-6">
                <label className="field-label" htmlFor="asset-notes">Notes</label>
                <textarea className="field text-sm" rows={2} id="asset-notes" value={form.notes} onChange={e => setField('notes', e.target.value)} />
              </div>

              <button type="submit" disabled={saving} className="btn-primary text-sm px-4 py-2">
                {saving ? 'Saving…' : 'Add to the register'}
              </button>
            </div>
          </form>
        )}

        {/* ---- the register ---- */}
        {loading ? (
          <p className="text-sm text-ink-muted">Loading the register…</p>
        ) : visibleGroups.length === 0 ? (
          <div className="panel bg-surface border border-rule-soft rounded-card">
            <div className="panel-body p-8 text-center">
              <p className="font-serif text-xl mb-2">Nothing on the register yet</p>
              <p className="text-sm text-ink-muted">
                Start with what is in the kitchen — the chillers, the freezer, the tables — and add each one.
              </p>
              <button onClick={openForm} className="btn-primary text-sm px-4 py-2 mt-5">+ Add assets</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleGroups.map(group => {
              const isOpen = openGroups[group.id] || search.trim().length > 0;
              return (
                <div key={group.id} className="panel bg-surface border border-rule-soft rounded-card">
                  <div className="panel-body p-0">
                    <button
                      onClick={() => toggleGroup(group.id)}
                      className="w-full text-left px-6 lg:px-8 py-5 flex items-center justify-between hover:bg-page/60 transition-colors"
                    >
                      <div className="flex items-baseline gap-3">
                        <h3 className="font-serif text-xl">{group.name}</h3>
                        <span className="text-sm text-ink-muted">
                          {group.assets.length} {group.assets.length === 1 ? 'asset' : 'assets'}
                        </span>
                        {group.openJobs > 0 && (
                          <span className="pill pill-bad text-xs">{group.openJobs} open</span>
                        )}
                      </div>
                      <span className="btn-secondary text-xs px-3 py-1">{isOpen ? 'Collapse' : 'Expand'}</span>
                    </button>

                    {isOpen && group.assets.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-y border-rule-soft bg-page">
                              <th className="table-head text-left px-6 lg:px-8 py-2.5">Asset #</th>
                              <th className="table-head text-left px-4 py-2.5">What it is</th>
                              <th className="table-head text-left px-4 py-2.5">Condition</th>
                              <th className="table-head text-left px-4 py-2.5">Status</th>
                              <th className="table-head text-left px-4 py-2.5">Where</th>
                              <th className="table-head text-left px-4 py-2.5">With</th>
                              <th className="table-head text-right px-6 lg:px-8 py-2.5">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.assets.map(asset => (
                              <tr key={asset.asset_number} className="border-b border-rule-soft hover:bg-page/60">
                                <td className="table-cell px-6 lg:px-8 py-3 font-medium">
                                  <Link href={`/operations/assets/${encodeURIComponent(asset.asset_number)}`} className="hover:underline">
                                    {asset.asset_number}
                                  </Link>
                                </td>
                                <td className="table-cell px-4 py-3">
                                  <div>{asset.name}</div>
                                  <div className="text-xs text-ink-muted">
                                    {[asset.brand, asset.model_name].filter(Boolean).join(' · ') || asset.type_name || '—'}
                                  </div>
                                </td>
                                <td className="table-cell px-4 py-3">
                                  <span className={`pill pill-${CONDITION_TONE[asset.condition] || 'quiet'} text-xs`}>
                                    {asset.condition || '—'}
                                  </span>
                                </td>
                                <td className="table-cell px-4 py-3">{statusPill(asset)}</td>
                                <td className="table-cell px-4 py-3 text-xs">{asset.location_name || '—'}</td>
                                <td className="table-cell px-4 py-3 text-xs">
                                  {asset.assigned_employee_id
                                    ? (employeeById.get(asset.assigned_employee_id)?.name || asset.assigned_employee_id)
                                    : '—'}
                                </td>
                                <td className="table-cell px-6 lg:px-8 py-3 text-right whitespace-nowrap">
                                  <button onClick={() => remove(asset.asset_number)} className="btn-quiet text-xs px-2 py-1">Remove</button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
