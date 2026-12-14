'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { createClient } from '../../../../lib/supabaseClient';
import { EMPLOYEE_DIRECTORY_COLUMNS } from '../../../../lib/employeeSalary';

export default function WorkCertificate() {
  const { id } = useParams();
  const supabase = createClient();
  const [employee, setEmployee] = useState(null);

  useEffect(() => {
    supabase.from('employees').select(EMPLOYEE_DIRECTORY_COLUMNS).eq('employee_id', id).single().then(({ data }) => setEmployee(data));
  }, [id]);

  if (!employee) return <p>Loading…</p>;

  const period = employee.date_of_leaving
    ? `from ${employee.date_of_joining} to ${employee.date_of_leaving}`
    : `since ${employee.date_of_joining}`;

  return (
    <div className="pb-16">
      <div className="no-print page-head">
        <div>
          <h1 className="page-title">Certificate of Employment</h1>
          <p className="page-purpose">For {employee.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <a href={`/employees/${id}`} className="btn-secondary">← Back to employee</a>
          <button onClick={() => window.print()} className="btn-primary">Print</button>
        </div>
      </div>

      <div className="bg-surface border border-rule rounded-card p-8 max-w-2xl mx-auto">
        <h1 className="text-center font-serif text-2xl text-ink">Atelier</h1>
        <h2 className="text-center font-serif text-lg text-ink-soft">Certificate of Employment</h2>

        <p className="mt-10 text-sm leading-relaxed text-ink-soft">
          This is to certify that <strong className="text-ink">{employee.name}</strong> was employed with Atelier
          as <strong className="text-ink">{employee.designation}</strong> in the {employee.department} department,
          {' '}{period}.
        </p>

        <p className="mt-4 text-sm leading-relaxed text-ink-soft">
          During this period, {employee.name.split(' ')[0]}'s conduct and performance were found to be satisfactory.
          We wish them the very best in their future endeavors.
        </p>

        <p className="mt-16 text-sm text-ink-soft">Date: _____________________</p>

        <div className="mt-16 text-sm text-ink-soft">
          _____________________<br />
          Authorized signatory, Atelier
        </div>
      </div>

      <style jsx global>{`
        @media print {
          nav, .no-print { display: none !important; }
          body { background: white !important; }
        }
      `}</style>
    </div>
  );
}
