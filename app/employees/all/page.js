'use client';
import { useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabaseClient';
import { hasLeft } from '../../../lib/employmentStatus';
import { EMPLOYEE_DIRECTORY_COLUMNS } from '../../../lib/employeeSalary';

export default function AllEmployeesPage() {
  const supabase = createClient();
  const [employees, setEmployees] = useState([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).is('deleted_at', null).order('name').then(({ data }) => {
      if (!data) return;
      // still employed first, then the ones who have gone; alphabetical within each group
      const order = { active: 0, 'on-notice': 1, exited: 2, left: 3, terminated: 4 };
      setEmployees([...data].sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5) || a.name.localeCompare(b.name)));
    });
  }, []);

  const filtered = employees.filter(e =>
    e.name.toLowerCase().includes(search.toLowerCase()) ||
    (e.designation || '').toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="pb-10">
      <div className="page-head">
        <div className="flex-1 min-w-0">
          <h1 className="page-title">All employees (all-time record)</h1>
          <p className="page-purpose">
            Every employee ever added, active first then past — useful for rehire checks and reference calls
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a href="/employees" className="btn-secondary">← Back to active employees</a>
          <a href="/orgchart" className="btn-primary">View Organization Chart →</a>
        </div>
      </div>

      <input placeholder="Search by name or designation…" value={search}
        onChange={e => setSearch(e.target.value)}
        className="field max-w-md mb-6" />

      <div className="panel overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="table-head">Name</th>
              <th className="table-head">Designation</th>
              <th className="table-head">Department</th>
              <th className="table-head">Status</th>
              <th className="table-head">Exit reason</th>
              <th className="table-head">Joined</th>
              <th className="table-head">Left</th>
              <th className="table-head"></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(emp => (
              <tr key={emp.employee_id} className={hasLeft(emp.status) ? 'opacity-60' : ''}>
                <td className="table-cell">{emp.name}</td>
                <td className="table-cell">{emp.designation}</td>
                <td className="table-cell">{emp.department}</td>
                <td className="table-cell">{emp.status}</td>
                <td className="table-cell">{emp.exit_reason ? emp.exit_reason.replace('_', ' ') : '—'}</td>
                <td className="table-cell whitespace-nowrap">{emp.date_of_joining}</td>
                <td className="table-cell whitespace-nowrap">{emp.date_of_leaving || '—'}</td>
                <td className="table-cell">
                  <a href={`/employees/${emp.employee_id}`} className="btn-quiet text-xs whitespace-nowrap">View →</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
