'use client';
import { useState, useEffect, Suspense } from 'react';
import { createClient } from '../../../lib/supabaseClient';

function VariablePayConfigContent() {
  const supabase = createClient();

  const [schemes, setSchemes] = useState([]);
  const [selectedSchemeId, setSelectedSchemeId] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [editingScheme, setEditingScheme] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    loadSchemes();
  }, []);

  async function loadSchemes() {
    setLoading(true);
    setError('');

    const { data: depts } = await supabase.from('departments').select('name').order('name');
    setDepartments((depts || []).map(d => d.name));

    const { data: schemeList, error: sErr } = await supabase
      .from('variable_pay_schemes')
      .select('*')
      .order('id', { ascending: true });

    if (sErr) setError(sErr.message);
    else {
      setSchemes(schemeList || []);
      if (schemeList && schemeList.length > 0 && !selectedSchemeId) {
        setSelectedSchemeId(schemeList[0].id);
        setEditingScheme(JSON.parse(JSON.stringify(schemeList[0])));
      }
    }

    setLoading(false);
  }

  function handleSelectScheme(scheme) {
    setSelectedSchemeId(scheme.id);
    setEditingScheme(JSON.parse(JSON.stringify(scheme)));
    setError('');
    setMessage('');
  }

  function handleAddMetric() {
    if (!editingScheme) return;
    const newMetric = {
      id: `metric_${Date.now()}`,
      name: 'New Performance Metric',
      weight: 0.10,
      type: 'binary',
      direction: 'higher',
      target: 100,
      floor: null,
      ceiling: null,
      unit: '%',
      scope: 'individual',
      comments: 'Describe measurement criteria'
    };

    setEditingScheme(prev => ({
      ...prev,
      metrics: [...(prev.metrics || []), newMetric]
    }));
  }

  function handleRemoveMetric(index) {
    setEditingScheme(prev => {
      const updated = [...prev.metrics];
      updated.splice(index, 1);
      return { ...prev, metrics: updated };
    });
  }

  function handleMetricChange(index, field, value) {
    setEditingScheme(prev => {
      const updated = [...prev.metrics];
      updated[index] = {
        ...updated[index],
        [field]: value
      };
      return { ...prev, metrics: updated };
    });
  }

  async function handleSaveScheme(e) {
    e.preventDefault();
    if (!editingScheme) return;

    // Validate total weight sums to 1.0 (100%)
    const totalWeight = (editingScheme.metrics || []).reduce((sum, m) => sum + Number(m.weight || 0), 0);
    const roundedTotal = Math.round(totalWeight * 100) / 100;

    if (roundedTotal !== 1.0) {
      if (!window.confirm(`Warning: Total metric distribution weights sum to ${(roundedTotal * 100)}% (expected 100%). Do you still want to save?`)) {
        return;
      }
    }

    setSaving(true);
    setError('');
    setMessage('');

    const { error: upErr } = await supabase
      .from('variable_pay_schemes')
      .update({
        display_name: editingScheme.display_name,
        department: editingScheme.department || null,
        metrics: editingScheme.metrics,
        policy_guidelines: editingScheme.policy_guidelines || null,
        terms_and_conditions: editingScheme.terms_and_conditions || null,
        updated_at: new Date().toISOString()
      })
      .eq('id', editingScheme.id);

    setSaving(false);
    if (upErr) {
      setError(`Failed to save scheme: ${upErr.message}`);
    } else {
      setMessage(`"${editingScheme.display_name}" variable pay scheme updated successfully.`);
      loadSchemes();
    }
  }

  const currentTotalWeight = (editingScheme?.metrics || []).reduce((sum, m) => sum + Number(m.weight || 0), 0);
  const totalWeightPct = Math.round(currentTotalWeight * 100);

  return (
    <div className="pb-20">
      {/* Top Header */}
      <div className="page-head">
        <div>
          <h1 className="page-title">Variable Pay Incentive Schemes</h1>
          <p className="page-purpose">
            Configure role-based metric distribution weights, qualification floors, and
            overachievement ceilings
          </p>
        </div>
        <a href="/settings" className="btn-secondary">&larr; Back to Settings</a>
      </div>

      {/* Notifications */}
      {message && (
        <div className="mb-6 rounded-card border border-good/30 bg-good-wash px-4 py-3 text-sm text-good">
          {message}
        </div>
      )}
      {error && (
        <div className="mb-6 rounded-card border border-bad/30 bg-bad-wash px-4 py-3 text-sm text-bad">
          {error}
        </div>
      )}

      {/* Layout: Schemes List on Left, Configurator on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Left Column: Schemes List */}
        <div className="panel">
          <div className="panel-body">
            <h2 className="text-2xs uppercase tracking-wide text-ink-muted mb-4">
              Configured Schemes ({schemes.length})
            </h2>

            <div className="flex flex-col gap-2">
              {schemes.map(s => {
                const isSelected = selectedSchemeId === s.id;
                const metricCount = (s.metrics || []).length;

                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSelectScheme(s)}
                    className={`text-left rounded-control border px-3 py-2 transition-colors ${
                      isSelected
                        ? 'border-accent bg-accent-wash'
                        : 'border-rule bg-surface hover:bg-page'
                    }`}
                  >
                    <span className="block text-sm font-medium text-ink">
                      {s.display_name}
                    </span>
                    <span className="block text-2xs text-ink-muted mt-1">
                      {s.department || 'All Departments'} • {metricCount} Metric{metricCount !== 1 ? 's' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Scheme Editor */}
        {editingScheme && (
          <div className="panel lg:col-span-2">
            <div className="panel-body">
              <form onSubmit={handleSaveScheme}>
                {/* Scheme Title & Dept */}
                <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
                  <div>
                    <h2 className="panel-title">{editingScheme.display_name}</h2>
                    <span className="block text-xs text-ink-muted mt-1">
                      System Identifier: <span className="text-ink tnum">{editingScheme.name}</span>
                    </span>
                  </div>

                  <span className={`pill ${totalWeightPct === 100 ? 'pill-good' : 'pill-warn'}`}>
                    Total Weight: {totalWeightPct}% {totalWeightPct === 100 ? '' : '(Must sum to 100%)'}
                  </span>
                </div>

                {/* Metrics Table / Cards */}
                <div className="flex flex-col gap-4 mb-6">
                  {(editingScheme.metrics || []).map((m, idx) => (
                    <div
                      key={m.id || idx}
                      className="rounded-card border border-rule bg-page p-4 flex flex-col gap-3"
                    >
                      {/* Row 1: Name, Weight, Type, Direction */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-start">
                        <div className="lg:col-span-2">
                          <label className="field-label min-h-8">Metric Name</label>
                          <input
                            type="text"
                            value={m.name}
                            onChange={e => handleMetricChange(idx, 'name', e.target.value)}
                            className="field"
                          />
                        </div>

                        <div>
                          <label className="field-label min-h-8">Distribution Weight (% of pool)</label>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            max="1"
                            value={m.weight}
                            onChange={e => handleMetricChange(idx, 'weight', Number(e.target.value))}
                            className="field tnum"
                          />
                          <span className="block text-2xs text-ink-muted mt-1">
                            = {Math.round(Number(m.weight || 0) * 100)}%
                          </span>
                        </div>

                        <div>
                          <label className="field-label min-h-8">Attainment Type</label>
                          <select
                            value={m.type || 'binary'}
                            onChange={e => handleMetricChange(idx, 'type', e.target.value)}
                            className="field"
                          >
                            <option value="binary">Binary (Hit / Miss)</option>
                            <option value="proportional">Proportional / Scaled</option>
                          </select>
                        </div>

                        <div>
                          <label className="field-label min-h-8">Direction (Better)</label>
                          <select
                            value={m.direction || 'higher'}
                            onChange={e => handleMetricChange(idx, 'direction', e.target.value)}
                            className="field"
                          >
                            <option value="higher">Higher is Better (Sales, Reviews)</option>
                            <option value="lower">Lower is Better (Wastage, Return)</option>
                          </select>
                        </div>
                      </div>

                      {/* Row 2: Target, Floor, Ceiling, Unit */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                        <div>
                          <label className="field-label">Target</label>
                          <input
                            type="number"
                            step="any"
                            value={m.target ?? ''}
                            onChange={e => handleMetricChange(idx, 'target', e.target.value === '' ? '' : Number(e.target.value))}
                            className="field tnum"
                          />
                        </div>

                        {m.type === 'proportional' && (
                          <>
                            <div>
                              <label className="field-label">Floor (Min required)</label>
                              <input
                                type="number"
                                step="any"
                                value={m.floor ?? ''}
                                onChange={e => handleMetricChange(idx, 'floor', e.target.value === '' ? null : Number(e.target.value))}
                                className="field tnum"
                              />
                            </div>

                            <div>
                              <label className="field-label">Ceiling (Max capped)</label>
                              <input
                                type="number"
                                step="any"
                                value={m.ceiling ?? ''}
                                onChange={e => handleMetricChange(idx, 'ceiling', e.target.value === '' ? null : Number(e.target.value))}
                                className="field tnum"
                              />
                            </div>
                          </>
                        )}

                        <div>
                          <label className="field-label">Unit / Scope</label>
                          <input
                            type="text"
                            value={m.unit || ''}
                            placeholder="e.g. ₹, %, count, mins"
                            onChange={e => handleMetricChange(idx, 'unit', e.target.value)}
                            className="field"
                          />
                        </div>

                        <div className="flex justify-end items-end">
                          <button
                            type="button"
                            onClick={() => handleRemoveMetric(idx)}
                            className="btn-quiet text-xs text-bad"
                          >
                            ✕ Remove
                          </button>
                        </div>
                      </div>

                      {/* Row 3: Comments / Rule Notes */}
                      <div>
                        <input
                          type="text"
                          placeholder="Guideline / Measurement comments for this metric"
                          value={m.comments || ''}
                          onChange={e => handleMetricChange(idx, 'comments', e.target.value)}
                          className="field text-xs"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Policy Document Guidelines & Signature Terms (Editable by Admin) */}
                <div className="rounded-card border border-rule bg-page p-4 mb-6">
                  <h3 className="panel-title mb-1">
                    Variable Pay Policy Document Wording &amp; Governance Terms
                  </h3>
                  <p className="text-xs text-ink-muted mb-4">
                    These terms are rendered on each employee&rsquo;s personalized target agreement document.
                  </p>

                  <div className="flex flex-col gap-4">
                    <div>
                      <label className="field-label">Governance &amp; Operational Guidelines (Bullet points)</label>
                      <textarea
                        rows={4}
                        value={editingScheme.policy_guidelines || ''}
                        onChange={e => setEditingScheme(prev => ({ ...prev, policy_guidelines: e.target.value }))}
                        placeholder={'• Measurement Period: 20th to 19th of each month...\n• Verification & Disbursal: Synced directly from Petpooja POS...\n• Attendance Floor: Minimum attendance threshold applies...'}
                        className="field"
                      />
                    </div>

                    <div>
                      <label className="field-label">Employee Acknowledgment Text</label>
                      <textarea
                        rows={2}
                        value={editingScheme.terms_and_conditions || ''}
                        onChange={e => setEditingScheme(prev => ({ ...prev, terms_and_conditions: e.target.value }))}
                        placeholder="I acknowledge and understand the performance criteria, weighted allocation, and target metrics specified in this policy document."
                        className="field"
                      />
                    </div>
                  </div>
                </div>

                {/* Add Metric & Save Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule-soft pt-4">
                  <button
                    type="button"
                    onClick={handleAddMetric}
                    className="btn-secondary"
                  >
                    + Add Metric to Scheme
                  </button>

                  <button
                    type="submit"
                    disabled={saving}
                    className="btn-primary"
                  >
                    {saving ? 'Saving Scheme...' : 'Save Variable Pay Scheme'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function VariablePayConfigPage() {
  return (
    <Suspense fallback={<div className="py-24 text-center text-sm text-ink-muted">Loading variable pay configuration…</div>}>
      <VariablePayConfigContent />
    </Suspense>
  );
}
