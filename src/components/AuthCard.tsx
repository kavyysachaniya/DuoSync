import React, { useEffect, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, MailCheck } from 'lucide-react';
import { api, ApiError } from '../services/apiClient';
import { Me } from '../types';
import { Button, Field, InlineError, TextInput } from './ui';

type Mode = 'signin' | 'signup' | 'forgot' | 'inbox' | 'forgot_sent';

interface AuthCardProps {
  onSuccess: (me: Me) => void;
  initialMode?: 'signin' | 'signup';
}

const MIN_PASSWORD = 12;

export const AuthCard: React.FC<AuthCardProps> = ({ onSuccess, initialMode = 'signin' }) => {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [emailSent, setEmailSent] = useState(true);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNeedsVerification(false);
  };

  const cleanEmail = email.trim().toLowerCase();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!cleanEmail.includes('@')) return setError('Please enter a valid email address.');
    if (mode !== 'forgot' && !password) return setError('Please enter your password.');
    if (mode === 'signup' && password.length < MIN_PASSWORD) {
      return setError(`Use at least ${MIN_PASSWORD} characters. A short phrase of a few words works well.`);
    }
    setLoading(true);
    try {
      if (mode === 'signup') {
        const res = await api.auth.register({ email: cleanEmail, password, displayName: name.trim() || undefined });
        if (!res.needsVerification) {
          // Verification is switched off on this server: sign straight in.
          const session = await api.auth.login({ email: cleanEmail, password });
          onSuccess(session.me);
          return;
        }
        setEmailSent(res.emailSent);
        setCooldown(60);
        setMode('inbox');
      } else if (mode === 'signin') {
        const res = await api.auth.login({ email: cleanEmail, password });
        onSuccess(res.me);
      } else if (mode === 'forgot') {
        await api.auth.forgotPassword(cleanEmail);
        setMode('forgot_sent');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'email_not_verified') {
        setNeedsVerification(true);
        setError('Please verify your email before signing in. We can send the link again.');
      } else {
        setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.auth.resendVerification(cleanEmail);
      setEmailSent(res.emailSent);
      setCooldown(res.cooldownSeconds);
      if (needsVerification) setMode('inbox');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend the email.');
    } finally {
      setLoading(false);
    }
  };

  if (mode === 'inbox' || mode === 'forgot_sent') {
    const isReset = mode === 'forgot_sent';
    return (
      <div className="space-y-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.06] border border-white/10">
          <MailCheck className="h-6 w-6 text-white" aria-hidden />
        </div>
        <div className="space-y-2">
          <h3 className="text-xl font-semibold text-white">Check your inbox</h3>
          <p className="text-sm text-zinc-400 leading-relaxed">
            {isReset ? (
              <>If an account exists for <span className="text-zinc-200 break-anywhere">{cleanEmail}</span>, a reset link is on its way.</>
            ) : emailSent ? (
              <>We sent a verification link to <span className="text-zinc-200 break-anywhere">{cleanEmail}</span>. Open it to finish creating your account.</>
            ) : (
              <>Your account is created, but we could not send the email just now. Try resending it below.</>
            )}
          </p>
        </div>
        <InlineError message={error} />
        <div className="space-y-2">
          {!isReset && (
            <Button variant="secondary" block loading={loading} disabled={cooldown > 0} onClick={resend}>
              {cooldown > 0 ? `Resend email in ${cooldown}s` : 'Resend email'}
            </Button>
          )}
          <Button variant="ghost" block onClick={() => switchMode('signin')}>
            Back to sign in
          </Button>
        </div>
      </div>
    );
  }

  const isSignup = mode === 'signup';
  return (
    <div className="space-y-5">
      {mode === 'forgot' ? (
        <div className="space-y-1">
          <button type="button" onClick={() => switchMode('signin')} className="-ml-2 flex min-h-[44px] items-center gap-1.5 px-2 text-sm text-zinc-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
          <h3 className="text-xl font-semibold text-white">Reset your password</h3>
          <p className="text-sm text-zinc-400 leading-relaxed">Enter your email and we will send you a link to choose a new one.</p>
        </div>
      ) : (
        <div role="tablist" aria-label="Account" className="flex items-center rounded-2xl border border-white/10 bg-black p-1 text-sm font-semibold">
          {(['signin', 'signup'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => switchMode(m)}
              className={`min-h-[44px] flex-1 rounded-xl transition-colors ${mode === m ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'}`}
            >
              {m === 'signin' ? 'Sign in' : 'Create account'}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="space-y-4" noValidate>
        {isSignup && (
          <Field label="Your name" optional>
            {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="given-name" placeholder="What should your partner see?" />}
          </Field>
        )}
        <Field label="Email">
          {(p) => <TextInput {...p} type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" />}
        </Field>
        {mode !== 'forgot' && (
          <Field label="Password" hint={isSignup ? `At least ${MIN_PASSWORD} characters. Longer is stronger.` : undefined}>
            {(p) => (
              <div className="relative">
                <TextInput
                  {...p}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  className="pr-12"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-zinc-500 hover:text-zinc-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            )}
          </Field>
        )}

        <InlineError message={error} />
        {needsVerification && (
          <Button variant="secondary" block loading={loading} disabled={cooldown > 0} onClick={resend}>
            {cooldown > 0 ? `Resend email in ${cooldown}s` : 'Resend verification email'}
          </Button>
        )}

        <Button type="submit" block loading={loading}>
          {isSignup ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}
        </Button>
        {mode === 'signin' && (
          <button type="button" onClick={() => switchMode('forgot')} className="block min-h-[44px] w-full text-center text-sm text-zinc-400 hover:text-white">
            Forgot your password?
          </button>
        )}
      </form>
    </div>
  );
};
