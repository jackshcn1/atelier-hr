'use client';
import { useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabaseClient';

export default function DocTemplates() {
  const supabase = createClient();
  const [templates, setTemplates] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [form, setForm] = useState({ department: '', doc_name: '', description: '', required: true });
  const [error, setError] = useState('');

  async function load() {
    const { data: t, error } = await supabase.from('doc_templates').select('*').order('department');
    if (error) setError(error.message);
    else setTemplates(t);
    const { data: d } = await supabase.from('departments').select('*');
    setDepartments(d || []);
  }

  useEffect(() => { load(); }, []);

  async function addTemplate(e) {
    e.preventDefault();
    setError('');
    const { error } = await supabase.from('doc_templates').insert([form]);
    if (error) { setError(error.message); return; }
    setForm({ department: '', doc_name: '', description: '', required: true });
    load();
  }

  async function removeTemplate(id) {
    await supabase.from('doc_templates').delete().eq('id', id);
    load();
  }

  const grouped = templates.reduce((acc, t) => {
    acc[t.department] = acc[t.department] || [];
    acc[t.department].push(t);
    return acc;
  }, {});

  return (
    <div className="pb-20">
      <div className="page-head">
        <div>
          <h1 className="page-title">Document templates</h1>
          <p className="page-purpose">
            Define the onboarding paperwork checklist for each department
          </p>
        </div>
        <a href="/settings" className="btn-secondary">&larr; Settings</a>
      </div>

      {error && (
        <div className="mb-6 rounded-card border border-bad/30 bg-bad-wash px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}

      <form onSubmit={addTemplate} className="panel mb-8">
        <div className="panel-body">
          <div className="flex flex-wrap items-end gap-3">
            <select
              required
              value={form.department}
              onChange={e => setForm({ ...form, department: e.target.value })}
              className="field text-sm w-full sm:w-56"
            >
              <option value="">Select department…</option>
              {departments.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
            </select>
            <input
              placeholder="Document name (e.g. Asset handover form)"
              required
              value={form.doc_name}
              onChange={e => setForm({ ...form, doc_name: e.target.value })}
              className="field text-sm flex-1 min-w-[200px]"
            />
            <input
              placeholder="Description (optional)"
              value={form.description}
              onChange={e => setForm({ ...form, description: e.target.value })}
              className="field text-sm flex-1 min-w-[200px]"
            />
            <label className="flex items-center gap-2 text-sm text-ink whitespace-nowrap">
              <input
                type="checkbox"
                checked={form.required}
                onChange={e => setForm({ ...form, required: e.target.checked })}
                className="h-4 w-4 rounded-control accent-ink"
              />
              Required
            </label>
            <button type="submit" className="btn-primary">Add</button>
          </div>

          <p className="mt-4 text-xs text-ink-muted max-w-prose">
            These show up on every employee&rsquo;s page in that department, so you can
            see at a glance which documents are missing.
          </p>
        </div>
      </form>

      {Object.keys(grouped).length === 0 ? (
        <div className="note">
          No templates yet — add one above for each department.
        </div>
      ) : (
        Object.entries(grouped).map(([dept, docs]) => (
          <div key={dept} className="panel mb-6">
            <div className="panel-body">
              <h2 className="panel-title mb-3">{dept}</h2>
              <div className="hairline-list">
                {docs.map(d => (
                  <div key={d.id} className="flex flex-wrap items-baseline justify-between gap-3 py-3">
                    <span className="text-sm text-ink">
                      <span className="font-medium">{d.doc_name}</span>{' '}
                      <span className="text-ink-muted">
                        {d.required ? '(required)' : '(optional)'}
                      </span>
                      {d.description && <span className="text-ink-muted"> — {d.description}</span>}
                    </span>
                    <button
                      onClick={() => removeTemplate(d.id)}
                      className="btn-quiet text-xs text-bad"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
