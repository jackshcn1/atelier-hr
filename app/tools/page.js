'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '../../lib/supabaseClient';
import { can } from '../../lib/permissions.js';
import { toolsFor } from '../../lib/tools.js';

/**
 * app/tools/page.js — the toolbox's front door.
 *
 * The owner asked for this: **the tools an employee needs to use, in one
 * window, as a main module.** So this page is a directory of them — the quote
 * book, the bill entry, the petty cash float, the feedback form, the checklists
 * and the tasks.
 *
 * **Each tool still lives where it lived.** Nothing is copied here: a card is a
 * link to the tool's own page, and that page does the work. The quote book
 * came in from being a main module of its own; everything else keeps its place
 * in Finance, in Customers and in Operations, and this page is the one place
 * where all of them can be found.
 *
 * **A tool the person may not open is not offered** — the toolbox and the
 * access agree, the same way the navigation and the access agree.
 */

export default function ToolsModulePage() {
  const supabase = createClient();

  // The person's own access, so the toolbox is honest.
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

  // Until the profile has arrived the list is complete, so nothing flickers
  // away on arrival.
  const tools = profileLoaded ? toolsFor(profile, can) : toolsFor({}, () => true);

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/" className="btn-secondary text-xs px-3 py-1.5 inline-flex items-center gap-1.5">
            ← Home
          </Link>
          <span className="text-ink-muted text-sm">Module / Tools</span>
        </div>

        <div className="page-head mb-12">
          <h1 className="page-title font-serif text-4xl lg:text-5xl">Tools</h1>
          <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
            Everything you need to put something in — the quote book, a bill, the
            cash in the drawer, a customer&rsquo;s answer, the checklists and the
            tasks. Each one still lives in its own module; this is where they are
            all together.
          </p>
        </div>

        {tools.length === 0 ? (
          <div className="panel bg-white border border-rule-soft rounded-card shadow-sm p-8 text-ink-muted">
            There is nothing here for you yet. Ask an administrator to open the
            tools you need.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8">
            {tools.map((tool) => (
              <Link
                key={tool.key}
                href={tool.href}
                className="panel bg-white border border-rule-soft rounded-card shadow-sm hover:shadow-md transition-all duration-300 block hover:-translate-y-0.5"
              >
                <div className="panel-body p-8 lg:p-10 flex flex-col h-full">
                  <div className="flex items-start justify-between gap-4 mb-2">
                    <h2 className="font-serif text-2xl text-ink">{tool.title}</h2>
                    {tool.lives && tool.lives !== 'This module' && (
                      <span className="pill pill-quiet text-[10px] shrink-0 mt-1">
                        Also in {tool.lives}
                      </span>
                    )}
                  </div>
                  <p className="text-accent text-sm font-medium mb-3 tracking-wide uppercase">
                    {tool.subtitle}
                  </p>
                  <p className="text-ink-muted text-sm leading-relaxed mb-6">
                    {tool.description}
                  </p>
                  <div className="mt-auto flex items-center gap-5 flex-wrap">
                    <span className="text-sm font-medium text-accent inline-flex items-center gap-1">
                      Open Tool →
                    </span>
                    {(tool.also || [])
                      .filter(link => link.perms.some(perm => can(profile, perm)))
                      .map(link => (
                        <Link
                          key={link.href}
                          href={link.href}
                          className="text-sm font-medium text-ink-muted hover:text-accent inline-flex items-center gap-1"
                        >
                          {link.label} →
                        </Link>
                      ))}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
