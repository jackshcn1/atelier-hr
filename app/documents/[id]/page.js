'use client';
import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabaseClient';

export default function DocumentReaderPage() {
  const params = useParams();
  const docId = params?.id;
  const router = useRouter();
  const supabase = createClient();

  const [document, setDocument] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [employeeProfile, setEmployeeProfile] = useState(null);
  const [pdfSignedUrl, setPdfSignedUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    // Intercept and block print/save keyboard shortcuts
    function handleKeyDown(e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P' || e.key === 's' || e.key === 'S' || e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (docId) loadDocument(docId);
  }, [docId]);

  async function loadDocument(id) {
    setLoading(true);
    setError('');

    // 1. Get current user & employee record for dynamic watermark
    const { data: { user } } = await supabase.auth.getUser();
    setCurrentUser(user);

    if (user) {
      const { data: emp } = await supabase
        .from('employees')
        .select('name, employee_id, department, designation')
        .ilike('email', user.email)
        .maybeSingle();

      setEmployeeProfile(emp || { name: user.email?.split('@')[0] || 'Admin', employee_id: null, department: null, designation: null });
    }

    // 2. Fetch company document
    const { data: doc, error: docErr } = await supabase
      .from('company_documents')
      .select('*')
      .eq('id', id)
      .single();

    if (docErr || !doc) {
      setError('Document not found or access restricted.');
      setLoading(false);
      return;
    }

    setDocument(doc);

    // If PDF, generate a signed URL from storage bucket
    if (doc.doc_type === 'pdf' && doc.file_url) {
      const { data: signedData, error: signedErr } = await supabase.storage
        .from('documents')
        .createSignedUrl(doc.file_url, 3600); // 1 hour temporary access

      if (!signedErr && signedData) {
        setPdfSignedUrl(signedData.signedUrl);
      }
    }

    setLoading(false);
  }

  // Dynamic forensic watermark text
  const viewerName = employeeProfile?.name || currentUser?.email?.split('@')[0] || 'User';
  const viewerId = employeeProfile?.employee_id ? `ID: ${employeeProfile.employee_id}` : '';
  const timestamp = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const watermarkText = `CONFIDENTIAL • ATELIER RESTAURANT • ${viewerName.toUpperCase()} ${viewerId} • ${timestamp}`;

  if (loading) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <p className="text-sm text-ink-muted">Loading document in protected viewer...</p>
        </div>
      </main>
    );
  }

  if (error || !document) {
    return (
      <main className="min-h-screen bg-page text-ink">
        <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">
          <div className="max-w-xl mx-auto text-center">
            <div className="note bg-bad-wash border-bad-rule text-bad">
              {error || 'Document not found.'}
            </div>
            <div className="mt-4">
              <a href="/documents" className="text-accent font-medium hover:underline">
                ← Back to Training & SOPs Hub
              </a>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-page text-ink">
      <div className="max-w-shell mx-auto px-6 py-16 lg:py-24">

        {/* Top Reader Navigation Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <a href="/documents" className="btn-secondary text-xs px-3 py-1.5">
              ← Back
            </a>
            <span className="text-ink-muted text-sm">Documents</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="pill pill-quiet">Protected Reader</span>
            <span className="text-xs text-ink-muted">Viewing as: {viewerName}</span>
          </div>
        </div>

        {/* The document, and the person reading it */}
        <div className="page-head mb-8">
          <div className="flex-1 min-w-0">
            <h1 className="page-title">{document.title}</h1>
            {document.description && (
              <p className="page-purpose text-ink-muted text-base lg:text-lg mt-3">
                {document.description}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <span className="pill pill-quiet">{document.category.toUpperCase()}</span>
          </div>
        </div>

        {/* Reader Container with Forensic Watermark Overlay */}
        <div
          onContextMenu={e => e.preventDefault()}
          className="relative mx-auto max-w-[900px] min-h-[85vh] select-none"
        >
          <div
            className={`relative bg-surface border border-rule rounded-card overflow-hidden ${document.doc_type === 'article' ? 'p-8' : ''}`}
          >
            {/* Repeating Dynamic Forensic Watermark Shield */}
            <div
              aria-hidden="true"
              className="absolute inset-0 z-20 opacity-[0.07] pointer-events-none flex flex-wrap content-around justify-around p-5 overflow-hidden"
            >
              {Array.from({ length: 24 }).map((_, i) => (
                <div
                  key={i}
                  className="rotate-[-28deg] text-2xs font-medium text-ink tracking-widest whitespace-nowrap m-6 select-none"
                >
                  {watermarkText}
                </div>
              ))}
            </div>

            {/* Content Type 1: In-App Authored Article / SOP */}
            {document.doc_type === 'article' ? (
              <div className="relative z-10">
                <div className="border-b-2 border-ink pb-4 mb-6">
                  <span className="text-2xs uppercase tracking-wide text-good">
                    Atelier Restaurant Standard Operating Procedure
                  </span>
                </div>

                {/* Rendered HTML Content */}
                <div
                  className="document-prose"
                  dangerouslySetInnerHTML={{ __html: document.content_html || '<p>No content added yet.</p>' }}
                />
              </div>
            ) : (
              /* Content Type 2: Embedded Protected PDF Viewer */
              <div className="relative h-[80vh] w-full">
                {pdfSignedUrl ? (
                  <iframe
                    src={`${pdfSignedUrl}#toolbar=0&navpanes=0&scrollbar=0`}
                    title={document.title}
                    className="block h-full w-full border-0"
                  />
                ) : (
                  <div className="p-10 text-center text-ink-muted">
                    Generating secure document link...
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Strict Anti-Print & Rich Article Content Styles */}
        <style jsx global>{`
          /* The Atelier tokens, spelled out for the article body. The HTML
             inside a document is written by hand and stored in the database,
             so it cannot carry Tailwind classes of its own — these are the
             same values the rest of the app uses. */
          :root {
            --doc-ink: #1A1613;
            --doc-ink-soft: #57504A;
            --doc-ink-muted: #7A7168;
            --doc-rule: #E2DCD2;
            --doc-rule-soft: #EFE9E0;
            --doc-page: #F7F4EF;
            --doc-surface: #FFFDFA;
            --doc-accent: #A8410F;
            --doc-accent-wash: #FBEEE3;
            --doc-good: #15803D;
            --doc-good-wash: #F1F6EF;
            --doc-good-rule: #C9E0C4;
            --doc-warn: #B45309;
            --doc-warn-wash: #FBF4E8;
            --doc-warn-rule: #EBD9B6;
          }
          @media print {
            body {
              display: none !important;
            }
          }
          .document-prose {
            font-size: 15px;
            line-height: 1.7;
            color: var(--doc-ink);
          }
          .document-prose h2 {
            font-size: 18px;
            font-weight: 500;
            color: var(--doc-ink);
            margin: 28px 0 12px 0;
            padding-bottom: 6px;
            border-bottom: 1px solid var(--doc-rule);
          }
          .document-prose h3 {
            font-size: 16px;
            font-weight: 500;
            color: var(--doc-ink-soft);
            margin: 22px 0 8px 0;
          }
          .document-prose h4 {
            font-size: 14px;
            font-weight: 500;
            color: var(--doc-ink-soft);
            margin: 16px 0 6px 0;
          }
          .document-prose p {
            margin: 0 0 12px 0;
          }
          .document-prose ul, .document-prose ol {
            margin: 0 0 16px 0;
            padding-left: 22px;
          }
          .document-prose li {
            margin-bottom: 6px;
          }
          .document-prose table {
            width: 100%;
            border-collapse: collapse;
            margin: 14px 0 20px 0;
            font-size: 13px;
            background: var(--doc-surface);
            border: 1px solid var(--doc-rule);
          }
          .document-prose th {
            background: var(--doc-page);
            color: var(--doc-ink);
            font-weight: 500;
            text-align: left;
            padding: 10px 12px;
            border-bottom: 1px solid var(--doc-rule);
          }
          .document-prose td {
            padding: 10px 12px;
            border-bottom: 1px solid var(--doc-rule-soft);
            vertical-align: top;
            color: var(--doc-ink-soft);
          }
          .document-prose tr:nth-child(even) {
            background: var(--doc-page);
          }
          .document-prose .badge-binary {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 500;
            background: var(--doc-warn-wash);
            color: var(--doc-warn);
            border: 1px solid var(--doc-warn-rule);
          }
          .document-prose .badge-proportional {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 500;
            background: var(--doc-accent-wash);
            color: var(--doc-accent);
            border: 1px solid var(--doc-warn-rule);
          }
          .document-prose .callout-box {
            background: var(--doc-good-wash);
            border: 1px solid var(--doc-good-rule);
            border-left: 3px solid var(--doc-good);
            border-radius: 2px;
            padding: 14px 16px;
            margin: 16px 0 20px 0;
            font-size: 13px;
            color: var(--doc-good);
          }
          .document-prose .example-box {
            background: var(--doc-page);
            border: 1px solid var(--doc-rule);
            border-left: 3px solid var(--doc-accent);
            border-radius: 2px;
            padding: 14px 16px;
            margin: 14px 0 20px 0;
            font-size: 13px;
            color: var(--doc-ink-soft);
          }
          .document-prose code {
            background: var(--doc-page);
            color: var(--doc-ink);
            padding: 2px 6px;
            border-radius: 2px;
            font-size: 12px;
            font-family: monospace;
          }
        `}</style>
      </div>
    </main>
  );
}
