import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { api } from '../services/apiClient';
import { Button, Field, InlineError, TextInput } from './ui';

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-h-[100dvh] items-center justify-center bg-black p-4 pt-[max(1rem,env(safe-area-inset-top,0px))]">
    <div className="w-full max-w-sm space-y-5 rounded-[28px] border border-white/10 bg-[#0A0A0F] p-6 text-center shadow-2xl">{children}</div>
  </div>
);

/** Handles /?verify=<token>. The token is consumed by a POST so mail scanners that prefetch links cannot burn it. */
export const VerifyEmailScreen: React.FC<{ token: string; onDone: () => void }> = ({ token, onDone }) => {
  const [state, setState] = useState<'working' | 'ok' | 'failed'>('working');
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api.auth
      .verifyEmail(token)
      .then(() => setState('ok'))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'This link could not be verified.');
        setState('failed');
      });
  }, [token]);

  return (
    <Shell>
      {state === 'working' && <Loader2 className="mx-auto h-8 w-8 animate-spin text-zinc-400" aria-label="Verifying" />}
      {state === 'ok' && (
        <>
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" aria-hidden />
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-white">Email verified</h1>
            <p className="text-sm text-zinc-400">Your account is ready. Sign in to continue.</p>
          </div>
          <Button block onClick={onDone}>Continue to sign in</Button>
        </>
      )}
      {state === 'failed' && (
        <>
          <XCircle className="mx-auto h-10 w-10 text-rose-400" aria-hidden />
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-white">Link not valid</h1>
            <p className="text-sm text-zinc-400 leading-relaxed">{error}</p>
            <p className="text-sm text-zinc-500">Sign in and choose “Resend verification email” to get a fresh one.</p>
          </div>
          <Button block variant="secondary" onClick={onDone}>Back to sign in</Button>
        </>
      )}
    </Shell>
  );
};

/** Handles /?reset=<token>. */
export const ResetPasswordScreen: React.FC<{ token: string; onDone: () => void }> = ({ token, onDone }) => {
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 12) return setError('Use at least 12 characters.');
    setLoading(true);
    try {
      await api.auth.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset your password.');
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <Shell>
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" aria-hidden />
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold text-white">Password updated</h1>
          <p className="text-sm text-zinc-400">You have been signed out everywhere. Sign in with your new password.</p>
        </div>
        <Button block onClick={onDone}>Sign in</Button>
      </Shell>
    );
  }
  return (
    <Shell>
      <form onSubmit={submit} className="space-y-4 text-left" noValidate>
        <div className="space-y-1.5 text-center">
          <h1 className="text-xl font-semibold text-white">Choose a new password</h1>
          <p className="text-sm text-zinc-400">At least 12 characters.</p>
        </div>
        <Field label="New password">
          {(p) => <TextInput {...p} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
        </Field>
        <InlineError message={error} />
        <Button type="submit" block loading={loading}>Update password</Button>
      </form>
    </Shell>
  );
};
