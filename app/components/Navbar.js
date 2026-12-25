'use client';
import { useState, useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';
import { can } from '../../lib/permissions.js';
import { toolNavLinks } from '../../lib/tools.js';

const ADMIN_NAV = [
  {
    label: 'Employees',
    links: [
      { href: '/recruitment', label: 'Recruitment' },
      { href: '/employees', label: 'Employees' },
      { href: '/orgchart', label: 'Org Chart' },
    ]
  },
  {
    label: 'Operations',
    links: [
      { href: '/checklists', label: 'Checklists' },
      { href: '/tasks', label: 'Tasks' },
      { href: '/operations/assets', label: 'Assets' },
      { href: '/operations/maintenance', label: 'Maintenance' },
      { href: '/operations/compliance', label: 'Compliance' },
      { href: '/operations/logbook', label: 'Logbook' },
    ]
  },
  {
    label: 'Payroll',
    links: [
      { href: '/payroll', label: 'Payroll' },
      { href: '/payroll/processing', label: 'Salary Processing' },
      { href: '/my-variable-pay', label: 'My Variable Pay' },
      { href: '/payroll/variable-pay/attainment', label: 'Attainment' },
      { href: '/payslips', label: 'Payslips' },
    ]
  },
  {
    label: 'Documents',
    links: [
      { href: '/documents?category=sop', label: 'SOPs and Workflows' },
      { href: '/documents?category=training', label: 'Training Material' },
      { href: '/documents?category=targets', label: 'Variable Pay Targets' },
      { href: '/documents?category=policy', label: 'Company Policies' },
      { href: '/documents?category=onboarding_documentation', label: 'Onboarding Terms & Clauses' },
    ]
  },
  {
    label: 'Sales',
    links: [
      { href: '/sales', label: 'Sales' },
      { href: '/sales/trading', label: 'Trading' },
      { href: '/sales/products', label: 'Products' },
      { href: '/sales/channels', label: 'Channels' },
      { href: '/sales/bulk', label: 'Bulk' },
      { href: '/sales/ceo', label: 'CEO Dashboard' },
    ]
  },
  {
    label: 'Marketing',
    links: [
      { href: '/marketing', label: 'Spends & ROI' },
    ]
  },
];

const ADMIN_STANDALONE = [
  { href: '/export', label: 'Export/Import', perm: 'export_data' },
  { href: '/settings', label: 'Settings', perm: 'manage_settings' },
];

const EMPLOYEE_NAV = [
  {
    label: 'Operations',
    links: [
      { href: '/checklists', label: 'Checklists' },
      { href: '/tasks', label: 'Tasks' },
      { href: '/operations/assets', label: 'Assets' },
      { href: '/operations/maintenance', label: 'Maintenance' },
      { href: '/operations/compliance', label: 'Compliance' },
      { href: '/operations/logbook', label: 'Logbook' },
    ]
  },
  {
    label: 'Payroll',
    links: [
      { href: '/my-variable-pay', label: 'My Variable Pay' },
      { href: '/my-payslips', label: 'My Payslips' },
    ]
  },
  {
    label: 'Documents',
    links: [
      { href: '/documents?category=sop', label: 'SOPs and Workflows' },
      { href: '/documents?category=training', label: 'Training Material' },
      { href: '/documents?category=targets', label: 'Variable Pay Targets' },
      { href: '/documents?category=policy', label: 'Company Policies' },
    ]
  },
];

function isLinkActive(pathname, href) {
  const pathOnly = href.split('?')[0];
  if (pathOnly === '/tasks') return pathname === '/tasks';
  if (pathOnly === '/checklists') return pathname === '/checklists';
  if (pathOnly === '/documents') return pathname === '/documents';
  // The Customer section is a module with a landing page of its own, so the
  // landing must not stay lit while one of its sub-pages is open.
  if (pathOnly === '/customers') return pathname === '/customers';
  // The Operations section has a landing page too — the four blocks.
  if (pathOnly === '/operations') return pathname === '/operations';
  // "All Customers" also stands for one customer's own page.
  if (pathOnly === '/customers/list') {
    return pathname === '/customers/list' || /^\/customers\/\d{10}$/.test(pathname || '');
  }
  // "Feedback" is the answers; "Record Feedback" is the form. They are two
  // different things, so only one of them is ever lit.
  if (pathOnly === '/customers/feedback') return pathname === '/customers/feedback';
  // **The Tools module's links are exact** — "Invoice Entry" and "Petty Cash"
  // are two different tools, so only one of them is ever lit.
  if (pathOnly === '/finance/invoice-entry') return pathname === '/finance/invoice-entry';
  if (pathOnly === '/finance/invoice-entry/petty') return pathname === '/finance/invoice-entry/petty';
  if (pathOnly === '/quotes') return pathname === '/quotes';
  return pathname === pathOnly || pathname?.startsWith(`${pathOnly}/`);
}

function hasActiveChild(pathname, links) {
  return links.some(link => isLinkActive(pathname, link.href));
}

export default function Navbar() {
  const supabase = createClient();
  const pathname = usePathname();
  const router = useRouter();

  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeDropdown, setActiveDropdown] = useState(null);

  const dropdownRef = useRef(null);

  useEffect(() => {
    checkUser();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user || null);
      if (session?.user) {
        checkUserRole(session.user);
      } else {
        setIsAdmin(false);
        setProfile(null);
      }
    });

    return () => {
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  // Close menus on page change
  useEffect(() => {
    setMenuOpen(false);
    setActiveDropdown(null);
  }, [pathname]);

  // Click outside to close desktop dropdown
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setActiveDropdown(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  async function checkUser() {
    const { data: { user: u } } = await supabase.auth.getUser();
    setUser(u);
    if (u) {
      await checkUserRole(u);
    }
    setLoading(false);
  }

  async function checkUserRole(userObj) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, is_super_admin, permissions')
      .eq('id', userObj.id)
      .maybeSingle();

    const isManagement = profile?.is_super_admin ||
      profile?.role === 'admin' ||
      profile?.role === 'super_admin' ||
      profile?.role === 'hr_manager' ||
      profile?.role === 'department_head' ||
      profile?.permissions?.manage_users ||
      profile?.permissions?.edit_employees ||
      profile?.permissions?.manage_settings ||
      profile?.permissions?.view_payroll;

    // **The profile itself** — the menu asks it what the person may open, so
    // it has to be here, not just the answer to "is this an administrator".
    setProfile(profile || null);
    setIsAdmin(!!isManagement);
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    setUser(null);
    setIsAdmin(false);
    router.push('/login');
    router.refresh();
  }

  const isLoginPage = pathname === '/login';
  const isLandingPage = pathname === '/';
  if (isLoginPage) return null;

  // **The quote book lives in the Tools module now** — it was a main module
  // of its own, and the owner brought it in. So `/quotes` is part of Tools.
  const currentModule = pathname.startsWith('/operations') ? 'operations' :
                        pathname.startsWith('/calendar') ? 'calendar' :
                        pathname.startsWith('/sales') ? 'sales' :
                        pathname.startsWith('/marketing') ? 'marketing' :
                        pathname.startsWith('/customers') ? 'customers' :
                        pathname.startsWith('/tools') ? 'tools' :
                        pathname.startsWith('/quotes') ? 'tools' :
                        pathname.startsWith('/finance') ? 'finance' : 'hrms';

  // Define module-specific navigations.
  //
  // **Every link carries the permission it needs.** The menu is not a lock —
  // the route checks too — but a person who may not open a page should not
  // be offered it either, and the two answers come from the same catalogue.
  const MODULE_NAV = {
    hrms: {
      admin: [
        { label: 'Employees', links: [
          { href: '/recruitment', label: 'Recruitment', perm: 'view_recruitment' },
          { href: '/employees', label: 'Employees', perm: 'view_employees' },
          { href: '/orgchart', label: 'Org Chart', perm: 'view_orgchart' },
        ] },
        { label: 'Operations', links: [
          { href: '/checklists', label: 'Checklists', perm: 'view_checklists' },
          { href: '/tasks', label: 'Tasks', perm: 'view_tasks' },
        ] },
        { label: 'Payroll', links: [
          { href: '/payroll', label: 'Payroll', perm: 'view_payroll' },
          { href: '/payroll/processing', label: 'Salary Processing', perm: 'process_payments' },
          { href: '/my-variable-pay', label: 'My Variable Pay', perm: 'view_own_variable_pay' },
          { href: '/payroll/variable-pay/attainment', label: 'Attainment', perm: 'view_attainment' },
          { href: '/payslips', label: 'Payslips', perm: 'view_all_payslips' },
        ] },
        { label: 'Documents', links: [
          { href: '/documents?category=sop', label: 'SOPs and Workflows', perm: 'view_documents' },
          { href: '/documents?category=training', label: 'Training Material', perm: 'view_documents' },
          { href: '/documents?category=targets', label: 'Variable Pay Targets', perm: 'view_documents' },
          { href: '/documents?category=policy', label: 'Company Policies', perm: 'view_documents' },
          { href: '/documents?category=onboarding_documentation', label: 'Onboarding Terms & Clauses', perm: 'view_documents' },
        ] },
      ],
      employee: [
        { label: 'Operations', links: [
          { href: '/checklists', label: 'Checklists', perm: 'view_checklists' },
          { href: '/tasks', label: 'Tasks', perm: 'view_tasks' },
        ] },
        { label: 'Payroll', links: [
          { href: '/my-variable-pay', label: 'My Variable Pay', perm: 'view_own_variable_pay' },
          { href: '/my-payslips', label: 'My Payslips', perm: 'view_own_payslips' },
        ] },
        { label: 'Documents', links: [
          { href: '/documents?category=sop', label: 'SOPs and Workflows', perm: 'view_documents' },
          { href: '/documents?category=training', label: 'Training Material', perm: 'view_documents' },
          { href: '/documents?category=targets', label: 'Variable Pay Targets', perm: 'view_documents' },
          { href: '/documents?category=policy', label: 'Company Policies', perm: 'view_documents' },
        ] },
      ]
    },
    operations: {
      admin: [
        { label: 'Operations', links: [
          { href: '/operations', label: 'Overview', perm: 'view_operations' },
          { href: '/operations/assets', label: 'Assets', perm: 'view_assets' },
          { href: '/operations/maintenance', label: 'Maintenance', perm: 'view_maintenance' },
          { href: '/operations/maintenance-pocs', label: 'Maintenance POCs', perm: 'view_maintenance_pocs' },
          { href: '/operations/compliance', label: 'Compliance', perm: 'view_compliance' },
          { href: '/operations/logbook', label: 'Logbook', perm: 'view_logbook' },
        ] },
        { label: 'Settings', links: [
          { href: '/settings/assets-config', label: 'Asset Config', perm: 'manage_settings' },
          { href: '/operations/vendors', label: 'Vendors', perm: 'manage_operation_vendors' },
        ] },
      ],
      employee: [
        { label: 'Operations', links: [
          { href: '/operations', label: 'Overview', perm: 'view_operations' },
          { href: '/operations/assets', label: 'Assets', perm: 'view_assets' },
          { href: '/operations/maintenance', label: 'Maintenance', perm: 'view_maintenance' },
          { href: '/operations/maintenance-pocs', label: 'Maintenance POCs', perm: 'view_maintenance_pocs' },
          { href: '/operations/compliance', label: 'Compliance', perm: 'view_compliance' },
          { href: '/operations/logbook', label: 'Logbook', perm: 'view_logbook' },
        ] },
        { label: 'Settings', links: [
          { href: '/settings/assets-config', label: 'Asset Config', perm: 'manage_settings' },
        ] },
      ]
    },
    calendar: {
      admin: [
        { label: 'Calendar', links: [{ href: '/calendar', label: 'Coming Up', perm: 'view_calendar' }] },
      ],
      employee: [
        { label: 'Calendar', links: [{ href: '/calendar', label: 'Coming Up', perm: 'view_calendar' }] },
      ]
    },
    sales: {
      admin: [
        { label: 'Sales', links: [
          { href: '/sales', label: 'Overview', perm: 'view_sales' },
          { href: '/sales/trading', label: 'Trading', perm: 'view_sales' },
          { href: '/sales/products', label: 'Products', perm: 'view_sales' },
          { href: '/sales/channels', label: 'Channels', perm: 'view_sales' },
          { href: '/sales/bulk', label: 'Bulk', perm: 'view_sales' },
          { href: '/sales/ceo', label: 'CEO Dashboard', perm: 'view_ceo_dashboard' },
        ] },
      ],
      employee: [
        { label: 'Sales', links: [
          { href: '/sales', label: 'Overview', perm: 'view_sales' },
          { href: '/sales/trading', label: 'Trading', perm: 'view_sales' },
          { href: '/sales/products', label: 'Products', perm: 'view_sales' },
          { href: '/sales/channels', label: 'Channels', perm: 'view_sales' },
          { href: '/sales/bulk', label: 'Bulk', perm: 'view_sales' },
          { href: '/sales/ceo', label: 'CEO Dashboard', perm: 'view_ceo_dashboard' },
        ] },
      ]
    },
    marketing: {
      admin: [
        { label: 'Marketing', links: [{ href: '/marketing', label: 'Spends & ROI', perm: 'view_marketing' }] },
      ],
      employee: [
        { label: 'Marketing', links: [{ href: '/marketing', label: 'Spends & ROI', perm: 'view_marketing' }] },
      ]
    },
    // **The Tools module has no links of its own here** — its group is added
    // to every module below, so the toolbox is one click away from anywhere.
    tools: { admin: [], employee: [] },
    finance: {
      admin: [
        { label: 'Finance', links: [
          { href: '/finance', label: 'Overview', perm: 'view_finance' },
          { href: '/finance/invoice-entry', label: 'Invoice Entry', perm: 'enter_bills' },
          { href: '/finance/invoice-entry/petty', label: 'Petty Cash', perm: 'enter_bills' },
          { href: '/finance/costs', label: 'Costs & Expenses', perm: 'view_finance' },
          { href: '/finance/platform-charges', label: 'Platform charges', perm: 'view_platform_charges' },
          { href: '/finance/month-on-month', label: 'Month on Month', perm: 'view_finance' },
          { href: '/finance/bills', label: 'Bills', perm: 'view_bills' },
          { href: '/finance/vendors', label: 'Suppliers', perm: 'view_suppliers' },
          { href: '/finance/cash-record', label: 'Cash record', perm: 'view_cash_record' },
          { href: '/finance/pnl', label: 'P&L Statement', perm: 'view_pnl' },
          { href: '/finance/day-closing', label: 'Day Closing', perm: 'view_day_closing' },
        ] },
      ],
      employee: [
        { label: 'Finance', links: [
          { href: '/finance', label: 'Overview', perm: 'view_finance' },
          { href: '/finance/day-closing', label: 'Day Closing', perm: 'view_day_closing' },
        ] },
      ]
    },
    customers: {
      admin: [
        { label: 'Customers', links: [
          { href: '/customers/overview', label: 'Overview', perm: 'view_customers' },
          { href: '/customers/list', label: 'All Customers', perm: 'view_customers' },
          { href: '/customers/reviews', label: 'Reviews', perm: 'view_reviews' },
          { href: '/customers/feedback', label: 'Feedback', perm: 'manage_feedback' },
          { href: '/customers/feedback/new', label: 'Record Feedback', perm: 'record_feedback' },
        ] },
      ],
      employee: [
        { label: 'Customers', links: [
          { href: '/customers/overview', label: 'Overview', perm: 'view_customers' },
          { href: '/customers/list', label: 'All Customers', perm: 'view_customers' },
          { href: '/customers/reviews', label: 'Reviews', perm: 'view_reviews' },
          { href: '/customers/feedback', label: 'Feedback', perm: 'manage_feedback' },
          { href: '/customers/feedback/new', label: 'Record Feedback', perm: 'record_feedback' },
        ] },
      ]
    }
  };

  // **The toolbox is always in the menu.** The owner asked for one window
  // holding every tool a person uses, so it must be reachable from wherever
  // they are — not only from its own landing page.
  const TOOLS_GROUP = { label: 'Tools', links: toolNavLinks() };

  const moduleGroups = isLandingPage
    ? []
    : (isAdmin ? MODULE_NAV[currentModule]?.admin : MODULE_NAV[currentModule]?.employee) || [];

  const groups = isLandingPage
    ? []
    : moduleGroups.concat([TOOLS_GROUP]);

  // **The menu shows what the person may open.** A link whose feature they
  // may not open is not offered, and a group left with no links is not
  // offered either — so the menu and the access agree.
  //
  // A link may need **one** power, or **any of several** — the toolbox itself
  // needs any one of the tools' powers to be worth offering.
  const navGroups = groups
    .map(group => ({
      ...group,
      links: group.links.filter(link => (
        link.perms
          ? link.perms.some(perm => can(profile, perm))
          : can(profile, link.perm)
      )),
    }))
    .filter(group => group.links.length > 0);
  const standaloneLinks = isLandingPage
    ? []
    : (isAdmin ? (currentModule === 'hrms' ? ADMIN_STANDALONE : []) : [])
      .filter(link => can(profile, link.perm));

  const linkClass = (href) => [
    'px-3 py-1.5 rounded-control text-sm transition-colors whitespace-nowrap',
    isLinkActive(pathname, href)
      ? 'text-ink font-medium bg-page'
      : 'text-ink-muted hover:text-ink hover:bg-page/70',
  ].join(' ');

  const toggleDropdown = (label) => {
    setActiveDropdown(prev => (prev === label ? null : label));
  };

  return (
    <nav className="no-print sticky top-0 z-40 border-b border-rule bg-surface/95 backdrop-blur" ref={dropdownRef}>
      <div className="mx-auto flex max-w-shell flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 py-3.5 sm:px-10">
        <a
          href="/"
          className="font-serif text-[1.3rem] leading-none tracking-tight text-ink hover:opacity-80 transition-opacity"
        >
          Atelier
        </a>

        {loading ? null : user ? (
          <>
            {/* Desktop Navigation with Dropdowns */}
            <div className="hidden items-center gap-1.5 lg:flex">
              {navGroups.map(group => {
                const isOpen = activeDropdown === group.label;
                const hasActive = hasActiveChild(pathname, group.links);

                return (
                  <div key={group.label} className="relative">
                    <button
                      type="button"
                      onClick={() => toggleDropdown(group.label)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-control text-sm transition-colors ${
                        hasActive || isOpen
                          ? 'text-ink font-medium bg-page'
                          : 'text-ink-muted hover:text-ink hover:bg-page/60'
                      }`}
                      aria-expanded={isOpen}
                    >
                      <span>{group.label}</span>
                      <svg
                        className={`w-3.5 h-3.5 text-ink-muted transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-ink' : ''
                        }`}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>

                    {isOpen && (
                      <div className="absolute top-full left-0 mt-1.5 w-56 rounded-card border border-rule bg-surface shadow-float z-50 py-1.5 animate-settle">
                        {group.links.map(link => (
                          <a
                            key={link.href}
                            href={link.href}
                            onClick={() => setActiveDropdown(null)}
                            className={`block px-4 py-2 text-sm transition-colors ${
                              isLinkActive(pathname, link.href)
                                ? 'text-ink font-medium bg-page'
                                : 'text-ink-muted hover:text-ink hover:bg-page/70'
                            }`}
                          >
                            {link.label}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {standaloneLinks.map(link => (
                <a
                  key={link.href}
                  href={link.href}
                  className={linkClass(link.href)}
                >
                  {link.label}
                </a>
              ))}

              <div className="ml-2 pl-2 border-l border-rule-soft">
                <button
                  onClick={handleLogout}
                  className="btn-quiet text-xs px-2.5 py-1.5"
                >
                  Sign out
                </button>
              </div>
            </div>

            {/* Mobile Menu Trigger */}
            <button
              onClick={() => setMenuOpen(o => !o)}
              className="btn-secondary px-3 py-1.5 text-xs lg:hidden flex items-center gap-1.5"
              aria-expanded={menuOpen}
              aria-controls="mobile-navigation"
            >
              <span>{menuOpen ? 'Close' : 'Menu'}</span>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {menuOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>

            {/* Mobile Drawer Navigation */}
            {menuOpen && (
              <div
                id="mobile-navigation"
                className="w-full animate-settle border-t border-rule-soft pt-3 mt-2 lg:hidden"
              >
                <div className="flex flex-col gap-1.5 pb-2">
                  {navGroups.map(group => {
                    const isExpanded = activeDropdown === group.label || hasActiveChild(pathname, group.links);

                    return (
                      <div key={group.label} className="rounded-control border border-rule/50 bg-surface/50 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleDropdown(group.label)}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-sm font-medium text-ink"
                        >
                          <span>{group.label}</span>
                          <svg
                            className={`w-4 h-4 text-ink-muted transition-transform duration-200 ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                          </svg>
                        </button>

                        {isExpanded && (
                          <div className="border-t border-rule-soft/60 bg-page/40 px-2 py-1.5 space-y-1">
                            {group.links.map(link => (
                              <a
                                key={link.href}
                                href={link.href}
                                onClick={() => setMenuOpen(false)}
                                className={`block px-3 py-2 rounded-control text-sm transition-colors ${
                                  isLinkActive(pathname, link.href)
                                    ? 'text-ink font-medium bg-surface'
                                    : 'text-ink-muted hover:text-ink hover:bg-surface/50'
                                }`}
                              >
                                {link.label}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {standaloneLinks.map(link => (
                    <a
                      key={link.href}
                      href={link.href}
                      onClick={() => setMenuOpen(false)}
                      className={`block px-3.5 py-2.5 rounded-control text-sm font-medium border border-rule/50 ${
                        isLinkActive(pathname, link.href)
                          ? 'text-ink bg-page'
                          : 'text-ink-muted bg-surface/50 hover:text-ink'
                      }`}
                    >
                      {link.label}
                    </a>
                  ))}

                  <div className="pt-2">
                    <button
                      onClick={handleLogout}
                      className="btn-quiet w-full justify-center text-xs py-2"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
          <a href="/login" className="btn-primary text-xs">Sign in</a>
        )}
      </div>
    </nav>
  );
}
