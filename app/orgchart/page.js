'use client';
import { useEffect, useState } from 'react';
import { createClient } from '../../lib/supabaseClient';
import { hasLeft, isEmployed } from '../../lib/employmentStatus';

function OrgNode({ emp, childrenMap, allEmployees, onReassign, depth = 0 }) {
  const [collapsed, setCollapsed] = useState(false);
  const kids = childrenMap[emp.employee_id] || [];
  const isExited = hasLeft(emp.status);
  const hasReports = kids.length > 0;
  const flagged = isExited && hasReports;

  const initials = String(emp.name || 'E')
    .split(/\s+/)
    .map(n => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div className="flex flex-col items-center">
      {/* Connector line from parent */}
      {depth > 0 && (
        <div className="w-0.5 h-4 bg-rule" />
      )}

      {/* Node Card */}
      <div
        className={
          flagged
            ? 'relative flex items-center gap-3 rounded-card border border-warn bg-warn-wash px-3 py-2 min-w-[180px] max-w-[240px]'
            : 'panel relative flex items-center gap-3 px-3 py-2 min-w-[180px] max-w-[240px]'
        }
      >
        {/* Avatar */}
        <div
          className={
            isExited
              ? 'w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium shrink-0 border border-bad/30 bg-bad-wash text-bad'
              : 'w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium shrink-0 border border-rule bg-page text-ink-muted'
          }
        >
          {emp.passport_photo_url ? (
            <img
              src={`https://wzxswmopfxnucmeygqeg.supabase.co/storage/v1/object/public/documents/${emp.passport_photo_url}`}
              alt=""
              onError={(e) => { e.target.style.display = 'none'; }}
              className="w-full h-full rounded-full object-cover"
            />
          ) : initials}
        </div>

        {/* Info */}
        <div className="flex-1 min-w-20">
          <div className="flex items-center gap-2 flex-wrap">
            <a
              href={`/employees/${emp.employee_id}`}
              className="text-sm font-medium text-ink hover:text-accent"
            >
              {emp.name}
            </a>
            {isExited && (
              <span className="pill pill-bad text-2xs">Exited</span>
            )}
          </div>

          <div className="text-2xs text-ink-muted mt-1">
            <span className="font-medium text-ink-soft">{emp.designation || 'Staff'}</span>
            {emp.department && (
              <span> · {emp.department}</span>
            )}
          </div>

          {flagged && (
            <div className="mt-2 text-2xs text-warn">
              Exited Manager — {kids.length} direct report(s) need reassignment:
              <div className="mt-1">
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      kids.forEach(k => onReassign(k.employee_id, e.target.value));
                    }
                  }}
                  className="field text-2xs py-1"
                >
                  <option value="">Reassign all reports to…</option>
                  {allEmployees.filter(m => isEmployed(m.status) && m.employee_id !== emp.employee_id).map(m => (
                    <option key={m.employee_id} value={m.employee_id}>{m.name} ({m.designation || 'Staff'})</option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        {/* Collapse / Expand Toggle for Managers */}
        {hasReports && (
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            title={collapsed ? 'Expand team' : 'Collapse team'}
            className="absolute -top-2 -right-2 w-5 h-5 rounded-full border border-rule bg-surface text-ink-muted text-2xs leading-none flex items-center justify-center hover:bg-page"
          >
            {collapsed ? '+' : '−'}
          </button>
        )}
      </div>

      {/* Child Nodes — rendered in a single horizontal row (family tree style) */}
      {!collapsed && kids.length > 0 && (
        <div className="relative mt-4 flex flex-col items-center">
          {/* Vertical connector from manager down to horizontal bar */}
          <div className="w-0.5 h-4 bg-rule" />

          {/* Horizontal connector bar spanning all reports */}
          {kids.length > 1 && (
            <div
              className="absolute top-4 h-0.5 bg-rule"
              style={{ width: `${Math.max(kids.length * 180, 200)}px` }}
            />
          )}

          {/* Reports row — all direct reports side by side on one line, sorted A→Z */}
          <div
            className={
              kids.length > 1
                ? 'flex gap-4 flex-nowrap justify-center mt-4 overflow-x-auto max-w-full'
                : 'flex gap-4 flex-nowrap justify-center overflow-x-auto max-w-full'
            }
          >
            {[...kids].sort((a, b) => a.name.localeCompare(b.name)).map(k => (
              <OrgNode
                key={k.employee_id}
                emp={k}
                childrenMap={childrenMap}
                allEmployees={allEmployees}
                onReassign={onReassign}
                depth={depth + 1}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function OrgChartPage() {
  const supabase = createClient();
  const [tree, setTree] = useState({ roots: [], map: {} });
  const [allEmployees, setAllEmployees] = useState([]);
  const [loading, setLoading] = useState(true);

  async function loadTree() {
    setLoading(true);
    const { data } = await supabase.from('employees').select('*').is('deleted_at', null).order('name');
    if (data) {
      setAllEmployees(data);
      const map = {};
      data.forEach(e => {
        if (!e.reporting_manager_id) return;
        map[e.reporting_manager_id] = map[e.reporting_manager_id] || [];
        map[e.reporting_manager_id].push(e);
      });

      // Roots: employees still here without a manager, or managers who have
      // left but still have unreassigned reports
      const roots = data.filter(e =>
        isEmployed(e.status) ? !e.reporting_manager_id : (map[e.employee_id] || []).length > 0
      );

      setTree({ roots, map });
    }
    setLoading(false);
  }

  useEffect(() => {
    loadTree();
  }, []);

  async function handleReassign(employeeId, newManagerId) {
    await supabase.from('employees').update({ reporting_manager_id: newManagerId || null }).eq('employee_id', employeeId);
    loadTree();
  }

  return (
    <div className="pb-16">
      {/* Header */}
      <div className="page-head">
        <div className="flex-1 min-w-0">
          <h1 className="page-title">Organization Chart</h1>
          <p className="page-purpose">
            Visual team reporting structure built automatically from each employee&apos;s assigned reporting manager
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a href="/employees" className="btn-secondary">← Back to Employees</a>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-ink-muted">
          Building organizational hierarchy...
        </div>
      ) : tree.roots.length === 0 ? (
        <div className="note text-center">
          No active employees found, or no top-level managers without an assigned reporting manager.
        </div>
      ) : (
        <div className="bg-page border border-rule-soft rounded-card p-8 overflow-x-auto min-h-[calc(100vh-200px)]">
          <div className="text-2xs uppercase tracking-wide text-ink-muted mb-5">
            Top of Hierarchy ({tree.roots.length} Root Lead{tree.roots.length !== 1 ? 's' : ''})
          </div>

          {/* Family Tree - roots displayed horizontally */}
          <div className="flex gap-10 flex-nowrap justify-center items-start overflow-x-auto max-w-full">
            {[...tree.roots].sort((a, b) => a.name.localeCompare(b.name)).map(r => (
              <OrgNode
                key={r.employee_id}
                emp={r}
                childrenMap={tree.map}
                allEmployees={allEmployees}
                onReassign={handleReassign}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
