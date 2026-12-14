'use client';
import { useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabaseClient';
import { EMPLOYEE_DIRECTORY_COLUMNS } from '../../../lib/employeeSalary';

export default function DeletedEmployees() {
  const supabase = createClient();
  const [employees, setEmployees] = useState([]);
  const [error, setError] = useState('');

  async function load() {
    const { data, error } = await supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).not('deleted_at', 'is', null).order('deleted_at', { ascending: false });
    if (error) setError(error.message + ' (only admins can view deleted employees)');
    else setEmployees(data);
  }

  useEffect(() => { load(); }, []);

  async function restore(emp) {
    const { error } = await supabase.from('employees').update({ deleted_at: null }).eq('employee_id', emp.employee_id);
    if (error) { setError(error.message); return; }
    await supabase.from('audit_log').insert([{
      actor: (await supabase.auth.getUser()).data.user?.email || 'unknown',
      action: 'restored employee',
      record_affected: `${emp.employee_id} (${emp.name})`
    }]);
    load();
  }

  return (
    <div className="pb-10">
      <div className="page-head">
        <div>
          <h1 className="page-title">Deleted employees</h1>
          <p className="page-purpose">Restoring puts them back on every list, dropdown, and export exactly as they were</p>
        </div>
        <div className="flex items-center gap-2">
          <a href="/employees" className="btn-secondary">← Back to employees</a>
        </div>
      </div>

      {error && (
        <div className="panel bg-bad-wash border-bad rounded-card p-4 mb-6 text-sm text-bad">
          {error}
        </div>
      )}

      <div className="panel overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="table-head">Name</th>
              <th className="table-head">Designation</th>
              <th className="table-head">Department</th>
              <th className="table-head">Deleted on</th>
              <th className="table-head"></th>
            </tr>
          </thead>
          <tbody>
            {employees.map(emp => (
              <tr key={emp.employee_id}>
                <td className="table-cell">{emp.name}</td>
                <td className="table-cell">{emp.designation}</td>
                <td className="table-cell">{emp.department}</td>
                <td className="table-cell">{new Date(emp.deleted_at).toLocaleString()}</td>
                <td className="table-cell">
                  <button onClick={() => restore(emp)} className="btn-secondary text-xs">Restore</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {employees.length === 0 && <div className="note mt-6">Nothing deleted.</div>}
    </div>
  );
}
