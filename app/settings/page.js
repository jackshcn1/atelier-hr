'use client';

/**
 * app/settings/page.js — the master settings page.
 *
 * Every module used to keep its own settings wherever it pleased, and the
 * owner had to know where to look. So **Settings is a module of its own**:
 * one page, and a tab for each of the modules whose settings there are.
 *
 *   General      the things that belong to no one module
 *   HR           payroll formula, deposits, departments, job descriptions
 *   Operations   the asset register's own configuration
 *   Finance      the money side
 *   Customers    the customer side
 *   Quotes       our own details — the address, the bank, the terms, the foot
 *   Users        **who may open what** — the access matrix
 *
 * The tab is in the address (`/settings?tab=quotes`), so a link can open a
 * particular one and the browser's back button works.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../../lib/supabaseClient';
import QuoteSettingsForm from '../components/QuoteSettingsForm.js';
import AccessMatrix from '../components/AccessMatrix.js';

const TABS = [
  { key: 'general', label: 'General' },
  { key: 'hr', label: 'HR' },
  { key: 'operations', label: 'Operations' },
  { key: 'finance', label: 'Finance' },
  { key: 'customers', label: 'Customers' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'users', label: 'Users' },
];

/** A link to a page that holds part of a module's settings. */
function SettingLink({ href, label, desc }) {
  return (
    <Link href={href} className="panel flex items-start justify-between p-4 hover:border-accent/40 transition-colors">
      <span>
        <span className="font-semibold text-sm text-ink block">{label}</span>
        {desc ? <span className="text-xs text-ink-muted mt-1 block">{desc}</span> : null}
      </span>
      <span className="text-accent ml-3 shrink-0">→</span>
    </Link>
  );
}

export default function SettingsPage() {
  const supabase = createClient();

  const [tab, setTab] = useState('general');

  // Payroll split settings
  const [floor, setFloor] = useState('');
  const [hraPct, setHraPct] = useState('');
  const [payrollSaved, setPayrollSaved] = useState(false);

  // Deposit amounts
  const [uniformDeposit, setUniformDeposit] = useState('');
  const [accommodationDeposit, setAccommodationDeposit] = useState('');
  const [depositsSaved, setDepositsSaved] = useState(false);

  // Google Drive — the account that invoices are uploaded as.
  const [drive, setDrive] = useState({ connected: false, email: null, configured: false });
  const [driveNote, setDriveNote] = useState('');
  const [driveBusy, setDriveBusy] = useState(false);

  const [error, setError] = useState('');

  // The tab comes out of the address, so a link can open a particular one.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('tab');
    if (wanted && TABS.some(t => t.key === wanted)) setTab(wanted);
  }, []);

  useEffect(() => {
    supabase.from('payroll_settings').select('*').eq('id', 1).single().then(({ data, error }) => {
      if (error) setError(error.message + ' (only admins can view/edit settings)');
      if (data) { setFloor(data.basic_da_floor); setHraPct(data.hra_split_percent); }
    });
    supabase.from('deposit_settings').select('*').eq('id', 1).single().then(({ data }) => {
      if (data) { setUniformDeposit(data.uniform_deposit_amount); setAccommodationDeposit(data.accommodation_deposit_amount); }
    });
  }, []);

  // Is a Google account connected, and what did Google say
  // when the person came back from the sign-in?
  useEffect(() => {
    fetch('/api/google-drive/status')
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setDrive(d.data);
        else setDriveNote(d.error || 'The connection could not be checked.');
      })
      .catch(() => setDriveNote('The connection could not be checked.'));

    const said = new URLSearchParams(window.location.search).get('drive');
    if (said === 'connected') setDriveNote('Google Drive is connected.');
    else if (said === 'declined') setDriveNote('The Google sign-in was cancelled. Nothing was changed.');
    else if (said === 'failed') {
      // The callback says what went wrong. Saying it here saves a round trip
      // through the server log every time a sign-in does not go through.
      const reason = new URLSearchParams(window.location.search).get('reason');
      const why = {
        state: 'The sign-in did not match this browser. Try again.',
        noauth: 'You were signed out while Google was asking. Sign in again, then try again.',
        'not-configured': 'The Google sign-in is not set up on the server yet.',
        'no-refresh-token': 'Google did not give the site permission to keep access. Try again.',
        exchange: 'Google could not hand over access. Try again — and if it keeps failing, say so and we will look at the server log.',
      };
      setDriveNote(why[reason] || 'The Google sign-in did not go through. Try again.');
    }
  }, []);

  async function disconnectDrive() {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        'Disconnect the connected Google account?\n\nThe site will stop acting as that account. The files already in Drive are not touched.',
      )
    ) {
      return;
    }
    setDriveBusy(true);
    setDriveNote('');
    try {
      const res = await fetch('/api/google-drive/disconnect', { method: 'DELETE' });
      const d = await res.json();
      if (!d.success) {
        setDriveNote(d.error || 'The account could not be disconnected.');
      } else {
        setDrive({ connected: false, email: null, configured: drive.configured });
        setDriveNote('Google Drive is disconnected. The site will not act as that account.');
      }
    } catch {
      setDriveNote('The account could not be disconnected.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function savePayroll(e) {
    e.preventDefault();
    setError(''); setPayrollSaved(false);
    const { error } = await supabase.from('payroll_settings')
      .update({ basic_da_floor: floor, hra_split_percent: hraPct, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (error) setError(error.message); else setPayrollSaved(true);
  }

  async function saveDeposits(e) {
    e.preventDefault();
    setError(''); setDepositsSaved(false);
    const { error } = await supabase.from('deposit_settings')
      .update({ uniform_deposit_amount: uniformDeposit, accommodation_deposit_amount: accommodationDeposit, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (error) setError(error.message); else setDepositsSaved(true);
  }

  const goTo = (key) => {
    setTab(key);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', key);
    window.history.replaceState(null, '', url);
  };

  return (
    <div className="pb-20 max-w-5xl mx-auto px-4 sm:px-6">
      <div className="mb-8 pt-2">
        <h1 className="font-serif text-2.5xl sm:text-3xl font-bold text-ink">Settings</h1>
        <p className="text-sm text-ink-muted mt-2">
          Each module’s own settings, and who may open what.
        </p>
      </div>
      {error && <p className="text-bad text-sm mb-4">{error}</p>}

      {/* The tabs: one for each module whose settings there are. */}
      <div className="flex flex-wrap gap-1 border-b border-rule-soft mb-8 -mx-1 px-1">
        {TABS.map(t => (
          <button
            key={t.key}
            type="button"
            onClick={() => goTo(t.key)}
            className={`px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
              tab === t.key
                ? 'border-accent text-ink font-medium'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'general' ? (
        <div className="space-y-6">
          <section className="panel panel-body">
            <h2 className="panel-title mb-2">Google Drive — invoice uploads</h2>
            <p className="text-sm text-ink-muted mb-4">
              A bill typed in by hand can have the invoice attached to it. The file is
              stored in the Drive folder the invoices live in, and the bill keeps the
              link to it. Google will not let the service account store files, so a
              Google account connects here, once — after that the upload goes in as
              that account. The account that connects is the one that owns the file,
              so it has to be able to write to the invoice folder. It can be
              disconnected again at any time — the files stay in Drive.
            </p>

            {drive.connected ? (
              <div className="flex items-center gap-3 flex-wrap">
                <span className="pill-good text-xs">✓ Connected</span>
                <span className="text-sm text-ink-muted">{drive.email || 'the connected Google account'}</span>
                <button type="button" className="btn-secondary text-xs" onClick={disconnectDrive} disabled={driveBusy}>
                  {driveBusy ? 'Disconnecting…' : 'Disconnect'}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3 flex-wrap">
                <a href="/api/google-drive/connect?next=%2Fsettings" className="btn-primary text-xs inline-flex items-center gap-2">
                  Connect Google Drive
                </a>
                <span className="text-xs text-ink-muted">
                  {drive.configured
                    ? 'Opens Google’s own sign-in — you only have to agree once.'
                    : 'The Google sign-in is not set up on the server yet.'}
                </span>
              </div>
            )}

            {driveNote && <p className="text-xs text-ink-muted mt-3">{driveNote}</p>}
          </section>
        </div>
      ) : null}

      {tab === 'hr' ? (
        <div className="space-y-6">
          <section className="panel panel-body">
            <h2 className="panel-title mb-4">Payroll formula</h2>
            <form onSubmit={savePayroll} className="space-y-4">
              <label className="field-label">Basic + DA floor (₹/month)
                <input type="number" value={floor} onChange={e => setFloor(e.target.value)} className="field" />
              </label>
              <label className="field-label">HRA % of surplus
                <input type="number" value={hraPct} onChange={e => setHraPct(e.target.value)} min="0" max="100" className="field" />
              </label>
              <button type="submit" className="btn-primary text-xs">Save</button>
              {payrollSaved && <span className="text-good text-xs ml-3">✓ Saved</span>}
            </form>
          </section>

          <section className="panel panel-body">
            <h2 className="panel-title mb-4">Deposits</h2>
            <form onSubmit={saveDeposits} className="space-y-4">
              <label className="field-label">Uniform deposit (₹)
                <input type="number" value={uniformDeposit} onChange={e => setUniformDeposit(e.target.value)} className="field" />
              </label>
              <label className="field-label">Accommodation deposit (₹)
                <input type="number" value={accommodationDeposit} onChange={e => setAccommodationDeposit(e.target.value)} className="field" />
              </label>
              <button type="submit" className="btn-primary text-xs">Save</button>
              {depositsSaved && <span className="text-good text-xs ml-3">✓ Saved</span>}
            </form>
          </section>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SettingLink href="/settings/departments-designations" label="Departments & Roles" desc="The departments, the designations and the roles" />
            <SettingLink href="/settings/job-descriptions" label="Job Descriptions" desc="What each role is for" />
            <SettingLink href="/settings/document-templates" label="Document Templates" desc="The templates a document is made from" />
            <SettingLink href="/settings/variable-pay" label="Variable Pay Schemes" desc="The schemes, the targets and the percentages" />
            <SettingLink href="/employees/deleted" label="Deleted Employees" desc="The employees taken off the books" />
          </div>
        </div>
      ) : null}

      {tab === 'operations' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <SettingLink href="/settings/assets-config" label="Asset Config" desc="The categories and the types the asset register runs on" />
          <SettingLink href="/operations/maintenance-pocs" label="Maintenance POCs" desc="The people we call, and the work they have done for us" />
          <SettingLink href="/operations/vendors" label="Vendors" desc="The maintenance vendors and the work they are given" />
          <SettingLink href="/operations/compliance" label="Compliance" desc="The licences, the certificates and the duties that repeat" />
        </div>
      ) : null}

      {tab === 'finance' ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            The money side is set on the pages themselves — the standing costs are
            what the month is expected to cost, and the suppliers carry their own
            details.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SettingLink href="/finance/costs/fixed" label="Standing Costs" desc="The expected monthly costs" />
            <SettingLink href="/finance/vendors" label="Suppliers" desc="The supplier list, with what is owed to each" />
            <SettingLink href="/finance/expenses/petty" label="Petty Cash" desc="The float, and what has gone in and out of it" />
          </div>
        </div>
      ) : null}

      {tab === 'customers' ? (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            Nothing to configure on this tab yet. The customers, their reviews and
            their feedback are on their own pages.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SettingLink href="/customers/reviews" label="Reviews" desc="What the four listings say" />
            <SettingLink href="/customers/feedback" label="Feedback" desc="The feedback form, answered" />
          </div>
        </div>
      ) : null}

      {tab === 'quotes' ? (
        <div>
          <p className="text-sm text-ink-muted mb-5">
            What every proforma prints about us. Change it here and every new
            quote carries it.
          </p>
          <QuoteSettingsForm />
        </div>
      ) : null}

      {tab === 'users' ? (
        <div className="space-y-6">
          <div>
            <h2 className="panel-title mb-1">Who may open what</h2>
            <p className="text-sm text-ink-muted mb-5">
              Every feature of the site, and every person. A tick is saved the
              moment it is clicked — there is no Save button to forget.
            </p>
            <AccessMatrix />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <SettingLink
              href="/settings/users"
              label="Administrators"
              desc="Add an administrator account, give it a preset, and revoke it again"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
