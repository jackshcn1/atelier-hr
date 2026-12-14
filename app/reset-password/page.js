'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabaseClient';

export default function ResetPasswordPage() {
  const router = useRouter();
  const supabase = createClient();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function handleUpdatePassword(e) {
    e.preventDefault();
    setError('');
    setMessage('');

    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    const { error: updateErr } = await supabase.auth.updateUser({
      password: newPassword
    });

    setLoading(false);
    if (updateErr) {
      setError(updateErr.message || 'Failed to reset password. The reset link may have expired.');
    } else {
      setMessage('✓ Password successfully updated! Redirecting to login...');
      setTimeout(() => {
        router.push('/login');
      }, 2000);
    }
  }

  return (
    <div className="flex min-h-[80vh] items-center justify-center">
      <div className="panel w-full max-w-[380px] p-7">
        <div className="mb-5">
          <h1 className="font-serif text-2xl leading-tight tracking-tight text-ink">
            Set New Password
          </h1>
          <p className="mt-2 text-sm text-ink-muted">
            Enter your new admin account password below.
          </p>
        </div>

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

        <form onSubmit={handleUpdatePassword} className="flex flex-col gap-4">
          <div>
            <label className="field-label">
              New Password
            </label>
            <input
              type="password"
              placeholder="••••••••"
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
              required
              minLength={6}
              className="field"
            />
          </div>

          <div>
            <label className="field-label">
              Confirm New Password
            </label>
            <input
              type="password"
              placeholder="••••••••"
              value={confirmPassword}
              onChange={e => setConfirmPassword(e.target.value)}
              required
              minLength={6}
              className="field"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn-primary mt-1 w-full justify-center"
          >
            {loading ? 'Updating Password...' : '✓ Update Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
