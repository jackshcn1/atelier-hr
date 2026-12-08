'use client';
import { useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabaseClient';
import { hasLeft } from '../../../lib/employmentStatus';

export default function AllEmployeesPage() {
  const supabase = createClient();
  const [employees, setEmployees] = useState([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    supabase.from('employees').select('*').is('deleted_at', null).order('name').then(({ data }) => {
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
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <a href="/employees" style={{ color: '#4b5563', textDecoration: 'none', fontSize: 13, fontWeight: 600 }}>
          ← Back to active employees
        </a>
        <a href="/orgchart" style={{ fontSize: 13, color: '#2563eb', textDecoration: 'none', fontWeight: 700, background: '#eff6ff', padding: '5px 12px', borderRadius: 6, border: '1px solid #bfdbfe' }}>
          👥 View Organization Chart →
        </a>
      </div>
      <h1>All employees (all-time record)</h1>
      <p style={{ color: '#777' }}>
        Every employee ever added, active first then past — useful for rehire checks and reference calls.
      </p>
      <input placeholder="Search by name or designation…" value={search}
        onChange={e => setSearch(e.target.value)}
        style={{ padding: 8, width: '100%', marginBottom: 16, boxSizing: 'border-box' }} />

      <table style={{ width: '100%', borderCollapse: 'collapse', background: 'white' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid #ddd' }}>
            <th style={{ padding: 8 }}>Name</th>
            <th>Designation</th>
            <th>Department</th>
            <th>Status</th>
            <th>Exit reason</th>
            <th>Joined</th>
            <th>Left</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {filtered.map(emp => (
            <tr key={emp.employee_id} style={{
              borderBottom: '1px solid #eee',
              opacity: hasLeft(emp.status) ? 0.65 : 1
            }}>
              <td style={{ padding: 8 }}>{emp.name}</td>
              <td>{emp.designation}</td>
              <td>{emp.department}</td>
              <td>{emp.status}</td>
              <td>{emp.exit_reason ? emp.exit_reason.replace('_', ' ') : '—'}</td>
              <td>{emp.date_of_joining}</td>
              <td>{emp.date_of_leaving || '—'}</td>
              <td><a href={`/employees/${emp.employee_id}`}>View →</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
