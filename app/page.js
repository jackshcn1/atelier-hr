'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '../lib/supabaseClient';
import { can } from '../lib/permissions.js';
import { TOOL_PERMS } from '../lib/tools.js';

export default function Home() {
  const router = useRouter();
  const supabase = createClient();

  // **The person's own access**, so the module list is honest: a module they
  // may not open is not offered. The profile is read once, on arrival.
  const [profile, setProfile] = useState(null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data } = await supabase
            .from('profiles')
            .select('display_name, role, is_super_admin, permissions, access_status')
            .eq('id', user.id)
            .maybeSingle();
          setProfile(data || null);
        }
      } finally {
        setProfileLoaded(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const modules = [
    {
      title: 'HRMS',
      subtitle: 'Employee Management & Operations',
      description: 'Employees, onboarding, payroll, checklists, tasks, and documents',
      href: '/employees',
      accent: '#7c5c3b',
      perms: ['view_employees'],
    },
    {
      title: 'Operations',
      subtitle: 'Assets, Maintenance & Compliance',
      description: 'Asset inventory with employee linking, work orders, maintenance POCs, compliance licenses',
      href: '/operations',
      accent: '#8b6f4e',
      perms: ['view_operations'],
    },
    {
      title: 'Sales',
      subtitle: 'Trading, Products & Channels',
      description: 'How we have traded, from the real bills — day by day, what we sold, and where the money came in through',
      href: '/sales',
      accent: '#6b4423',
      perms: ['view_sales'],
    },
    {
      title: 'Marketing',
      subtitle: 'Spends & ROI',
      description: 'Track manual advertising spend by job listing and aggregate ROI',
      href: '/marketing',
      accent: '#5e7d5e',
      perms: ['view_marketing'],
    },
    {
      title: 'Finance',
      subtitle: 'Costs, Cashflow & P&L',
      description: 'Track operational costs, cashflow, and profit and loss statements',
      href: '/finance',
      accent: '#4a6b82',
      perms: ['view_finance'],
    },
    {
      title: 'Customers',
      subtitle: 'Value, Reviews & Feedback',
      description: 'Who our customers are, what they are worth, what they say, and what they want improved',
      href: '/customers',
      accent: '#8a5a3c',
      perms: ['view_customers'],
    },
    {
      title: 'Calendar',
      subtitle: 'Everything Coming Up',
      description: 'Routine service dates, compliance renewals and warranty expiries — with the job scheduled from here',
      href: '/calendar',
      accent: '#6b6b8a',
      perms: ['view_calendar'],
    },
    {
      // **The quote book came in to the Tools module** — it was a main module
      // of its own, and the owner brought it in with the rest of the toolbox.
      title: 'Tools',
      subtitle: 'The Employee Toolbox',
      description: 'Everything to put something in — quotes, a bill, the petty cash float, customer feedback, checklists and tasks',
      href: '/tools',
      accent: '#4a6b5c',
      perms: TOOL_PERMS,
    },
    {
      title: 'Settings',
      subtitle: 'Each Module & Who May Open What',
      description: 'The settings of every module in one place, and the access each person has to each feature',
      href: '/settings',
      accent: '#5a5a6b',
      perms: ['manage_settings', 'manage_user_access', 'manage_users'],
    },
  ];

  // **A module the person may not open is not offered.** Until the profile
  // has arrived the list is complete, so nothing flickers away on arrival.
  const shown = profileLoaded
    ? modules.filter(m => m.perms.some(p => can(profile, p)))
    : modules;

  const name = profile?.display_name?.split(' ')[0] || '';

  return (
    <main className="min-h-screen bg-[#f6f4f2] text-[#1e1812] font-sans">
      <div className="max-w-shell mx-auto px-6 py-24 lg:py-32">
        {/* Page Header */}
        <div className="page-head mb-16 lg:mb-20 text-center">
          <h1 className="page-title font-serif text-4xl lg:text-6xl text-[#1e1812] mb-4 leading-tight tracking-tight">
            Atelier HR
          </h1>
          <p className="page-purpose text-[#6b635c] text-base lg:text-lg max-w-md mx-auto">
            {name ? `Welcome back, ${name}. ` : ''}Unified platform for Human Resources, Operations, and Sales
          </p>
        </div>

        {/* Module Selector Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
          {shown.map((mod) => (
            <Link
              key={mod.title}
              href={mod.href}
              className="group block"
            >
              <article className="panel bg-white border border-[#ebe8e4] rounded-card shadow-sm hover:shadow-md transition-all duration-300 h-full flex flex-col overflow-hidden hover:-translate-y-0.5">
                <div className="panel-body p-8 lg:p-10 flex flex-col h-full">
                  <div
                    className="w-3 h-3 rounded-full mb-6"
                    style={{ backgroundColor: mod.accent }}
                    aria-hidden="true"
                  />
                  <h2 className="font-serif text-2xl lg:text-3xl text-[#1e1812] mb-2 leading-snug">
                    {mod.title}
                  </h2>
                  <p className="text-[#8b6f4e] text-sm font-medium mb-4 tracking-wide uppercase">
                    {mod.subtitle}
                  </p>
                  <p className="text-[#6b635c] text-sm leading-relaxed mb-6">
                    {mod.description}
                  </p>
                  <div className="mt-auto pt-6 border-t border-[#ebe8e4]">
                    <span className="inline-flex items-center gap-2 text-sm font-medium text-[#1e1812] group-hover:text-[#8b6f4e] transition-colors">
                      Open Module
                      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2.5 7h9M8 3.5L12 7l-4 3.5" />
                      </svg>
                    </span>
                  </div>
                </div>
              </article>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
