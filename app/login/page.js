'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';

export default function LoginPage() {
  const router = useRouter();
  const supabase = createClient();

  // Mode: 'employee' (OTP) | 'admin' (Password)
  const [loginMode, setLoginMode] = useState('employee');

  // **Already signed in?** The sign-in link the employee clicks in their email
  // brings them back here with the session already made, so they are sent
  // straight on to the module list rather than being asked to sign in again.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session && !cancelled) router.replace('/');
      } catch {
        // No session — the page carries on.
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Employee OTP state
  const [employeeEmail, setEmployeeEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  // **How many digits the code is** — the server says, so the page never
  // guesses and the employee is never told to type a code they cannot fit in.
  const [codeDigits, setCodeDigits] = useState(8);

  // Admin Password state
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [loggingInAdmin, setLoggingInAdmin] = useState(false);

  // Forgot Password state
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [sendingReset, setSendingReset] = useState(false);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  // 1. Employee: Send Email OTP
  //
  // **Only an employee who is still employed, with an email on file, is sent
  // a code.** The check is made against the employee record — the accounts
  // table is a consequence of it — so somebody who has never signed in is still
  // a member, an employee serving notice is still a member, and somebody who
  // has left is not, however old their account is.
  //
  // The code is made and sent by the server, which is the only way it can be
  // sent free of charge — and the server says how many digits it is, so this
  // page never has to guess.
  async function handleSendOtp(e) {
    e.preventDefault();
    setError('');
    setMessage('');

    const email = employeeEmail.trim().toLowerCase();
    if (!email) {
      setError('Please enter your registered email address.');
      return;
    }

    setSendingOtp(true);

    try {
      const res = await fetch('/api/auth/login-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const answer = await res.json().catch(() => ({}));

      if (!answer.ok) {
        setSendingOtp(false);

        // **The mail could not go out.** A sign-in link does not depend on our
        // mail working, so the employee is sent that instead — they click it
        // and they are in. Being locked out is not an option.
        if (answer.fallback === 'link') {
          const { error: linkErr } = await supabase.auth.signInWithOtp({
            email,
            options: {
              shouldCreateUser: false,
              emailRedirectTo: window.location.origin,
            },
          });
          if (linkErr) {
            setError('The login code could not be sent. Please try again in a moment, or contact management.');
          } else {
            setMessage(`✓ We could not send a code, so we have emailed you a sign-in link instead. Open it and you will be signed in.`);
          }
          return;
        }

        setError(answer.message || 'The code could not be sent. Please try again.');
        return;
      }

      setCodeDigits(answer.digits || 8);
      setOtpSent(true);
      setMessage(`✓ A ${answer.digits || 8}-digit login code has been sent to ${email}. Please check your inbox.`);
      setSendingOtp(false);
    } catch {
      setSendingOtp(false);
      setError('The code could not be sent. Please try again in a moment.');
    }
  }

  // 2. Employee: Verify Email OTP
  async function handleVerifyOtp(e) {
    e.preventDefault();
    setError('');
    setMessage('');

    const email = employeeEmail.trim().toLowerCase();
    const token = otpCode.trim();

    if (!token) {
      setError('Please enter the code received on your email.');
      return;
    }

    setVerifyingOtp(true);
    const { data, error: verifyErr } = await supabase.auth.verifyOtp({
      email,
      token,
      type: 'email'
    });

    setVerifyingOtp(false);
    if (verifyErr) {
      setError(verifyErr.message || 'Invalid or expired login code. Please try again.');
    } else {
      // Check if user is an admin or employee to route accordingly
      const { data: profile } = await supabase
        .from('profiles')
        .select('role, is_super_admin, permissions, access_status')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profile?.access_status === 'revoked' || profile?.access_status === 'inactive') {
        await supabase.auth.signOut();
        setError('Your platform access has been revoked or expired. Please contact management.');
        return;
      }

      // **The module list is the landing page** — every module, in one
      // screen — for an employee and an administrator alike.
      router.push('/');
      router.refresh();
    }
  }

  // 3. Admin: Password Login
  async function handleAdminLogin(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoggingInAdmin(true);

    const { data, error: loginErr } = await supabase.auth.signInWithPassword({
      email: adminEmail.trim(),
      password: adminPassword
    });

    setLoggingInAdmin(false);
    if (loginErr) {
      setError(loginErr.message);
    } else {
      const { data: profile } = await supabase
        .from('profiles')
        .select('access_status')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profile?.access_status === 'revoked' || profile?.access_status === 'inactive') {
        await supabase.auth.signOut();
        setError('Your access has been revoked. Contact the administrator.');
        return;
      }

      // **The module list is the landing page**, the same as for an employee.
      router.push('/');
      router.refresh();
    }
  }

  // 4. Admin: Forgot Password Reset Email
  async function handleForgotPassword(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    const email = resetEmail.trim();

    if (!email) {
      setError('Please enter your admin email address.');
      return;
    }

    setSendingReset(true);
    const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`
    });

    setSendingReset(false);
    if (resetErr) {
      setError(resetErr.message);
    } else {
      setMessage(`✓ Password reset instructions sent to ${email}. Check your email.`);
      setShowForgotPassword(false);
      setResetEmail('');
    }
  }

  return (
    <div className="flex min-h-[80vh] items-center justify-center">
      <div className="panel w-full max-w-[400px] p-7">
        {/* Brand Header */}
        <div className="mb-6">
          <h1 className="font-serif text-3xl leading-tight tracking-tight text-ink">
            Atelier HR
          </h1>
          <p className="mt-2 text-sm text-ink-muted">
            {loginMode === 'employee' ? 'Employee sign-in — a code sent to your email' : 'Admin & Management Portal'}
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="mb-6 flex border-b border-rule">
          <button
            type="button"
            onClick={() => { setLoginMode('employee'); setShowForgotPassword(false); setError(''); setMessage(''); }}
            className={`px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
              loginMode === 'employee'
                ? 'border-accent text-ink font-medium'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Employee (OTP)
          </button>
          <button
            type="button"
            onClick={() => { setLoginMode('admin'); setShowForgotPassword(false); setError(''); setMessage(''); }}
            className={`px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
              loginMode === 'admin'
                ? 'border-accent text-ink font-medium'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Admin Login
          </button>
        </div>

        {/* Alert Notifications */}
        {message && (
          <div className="mb-4 rounded-card border border-good/30 bg-good-wash px-4 py-3 text-sm text-good">
            {message}
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-card border border-bad/30 bg-bad-wash px-4 py-3 text-sm text-bad">
            {error}
          </div>
        )}

        {/* Form 1: Employee Email OTP Login */}
        {loginMode === 'employee' ? (
          <div>
            {!otpSent ? (
              <form onSubmit={handleSendOtp} className="flex flex-col gap-4">
                <div>
                  <label className="field-label">
                    Registered Email Address
                  </label>
                  <input
                    type="email"
                    placeholder="name@example.com"
                    value={employeeEmail}
                    onChange={e => setEmployeeEmail(e.target.value)}
                    required
                    className="field"
                  />
                  <span className="mt-1 block text-xs text-ink-muted">
                    Enter the email registered on your Atelier employee profile. Only
                    Active employees with an email on file can sign in here.
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={sendingOtp}
                  className="btn-primary mt-1 w-full justify-center"
                >
                  {sendingOtp ? 'Sending Login Code...' : 'Send Login Code (OTP) →'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="flex flex-col gap-4">
                <div>
                  <label className="field-label">
                    Enter the {codeDigits}-digit code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder={'0'.repeat(codeDigits)}
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value)}
                    maxLength={codeDigits}
                    autoFocus
                    required
                    style={{ textAlign: 'center', letterSpacing: 6, fontSize: 20 }}
                    className="field font-medium"
                  />
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-xs text-ink-muted">Sent to {employeeEmail}</span>
                    <button
                      type="button"
                      onClick={() => { setOtpSent(false); setOtpCode(''); setError(''); setMessage(''); }}
                      className="text-xs text-accent underline"
                    >
                      Change Email
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={verifyingOtp}
                  className="btn-primary mt-1 w-full justify-center"
                >
                  {verifyingOtp ? 'Verifying Code...' : '✓ Log In to My Portal'}
                </button>

                <div className="mt-1 text-center">
                  <button
                    type="button"
                    onClick={handleSendOtp}
                    disabled={sendingOtp}
                    className="text-xs text-ink-muted underline"
                  >
                    Resend Code
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : showForgotPassword ? (
          /* Form 3: Forgot Password */
          <form onSubmit={handleForgotPassword} className="flex flex-col gap-4">
            <div>
              <label className="field-label">
                Admin Email for Password Recovery
              </label>
              <input
                type="email"
                placeholder="admin@atelier.com"
                value={resetEmail}
                onChange={e => setResetEmail(e.target.value)}
                required
                className="field"
              />
              <span className="mt-1 block text-xs text-ink-muted">
                We'll send a secure password reset link to this email address.
              </span>
            </div>

            <button
              type="submit"
              disabled={sendingReset}
              className="btn-primary w-full justify-center"
            >
              {sendingReset ? 'Sending Link...' : 'Send Reset Link →'}
            </button>

            <button
              type="button"
              onClick={() => { setShowForgotPassword(false); setError(''); }}
              className="text-xs text-ink-muted underline"
            >
              ← Back to Admin Login
            </button>
          </form>
        ) : (
          /* Form 2: Admin Password Login */
          <form onSubmit={handleAdminLogin} className="flex flex-col gap-4">
            <div>
              <label className="field-label">
                Admin Email
              </label>
              <input
                type="email"
                placeholder="admin@atelier.com"
                value={adminEmail}
                onChange={e => setAdminEmail(e.target.value)}
                required
                className="field"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="field-label mb-0">
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => { setShowForgotPassword(true); setResetEmail(adminEmail); setError(''); }}
                  className="text-xs text-accent underline"
                >
                  Forgot password?
                </button>
              </div>
              <input
                type="password"
                placeholder="••••••••"
                value={adminPassword}
                onChange={e => setAdminPassword(e.target.value)}
                required
                className="field"
              />
            </div>

            <button
              type="submit"
              disabled={loggingInAdmin}
              className="btn-primary mt-1 w-full justify-center"
            >
              {loggingInAdmin ? 'Logging in...' : 'Log In as Admin →'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
