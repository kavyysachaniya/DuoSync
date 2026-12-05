import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api, ApiError } from '../services/apiClient';
import type { Me } from '../types';

interface AuthCardProps {
  onSuccess?: (me: Me) => void;
  initialMode?: 'signin' | 'signup';
  /** Extra guidance shown above the sign-up form. */
  signupNote?: string;
}

export const AuthCard: React.FC<AuthCardProps> = ({ onSuccess, initialMode = 'signin', signupNote }) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'forgot'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const switchMode = (next: 'signin' | 'signup' | 'forgot') => {
    setAuthMode(next);
    setErrorMessage(null);
    setInfoMessage(null);
    setPendingVerifyEmail(null);
  };

  const handleResendVerification = async () => {
    const targetEmail = (pendingVerifyEmail || email).trim().toLowerCase();
    if (!targetEmail || resending) return;
    setResending(true);
    setErrorMessage(null);
    try {
      const res = await api.auth.resendVerification(targetEmail);
      setInfoMessage(
        res.emailSent
          ? 'Verification link sent. Check your inbox (and spam folder).'
          : 'If this account is waiting verification, wait 60 seconds before requesting another link.'
      );
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    if (authMode === 'forgot') {
      setLoading(true);
      try {
        const res = await api.auth.forgotPassword(cleanEmail);
        setInfoMessage(res.message || 'If an account exists for that email, a reset link is on its way.');
      } catch (err: unknown) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not send reset email. Please try again.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!cleanPassword) {
      setErrorMessage('Please enter your password.');
      return;
    }

    if (authMode === 'signup' && cleanPassword.length < 12) {
      setErrorMessage('Password must be at least 12 characters long.');
      return;
    }

    setLoading(true);

    try {
      if (authMode === 'signup') {
        const reg = await api.auth.register({
          email: cleanEmail,
          password: cleanPassword,
          displayName: name.trim().slice(0, 50) || undefined,
        });
        if (reg.needsVerification) {
          // Email verification is on: the account exists but must be confirmed before signing in.
          setPendingVerifyEmail(cleanEmail);
          setInfoMessage('Check your inbox for a verification link, then sign in.');
          setAuthMode('signin');
          return;
        }
      }
      // The session is an HttpOnly cookie plus an in-memory token; nothing is stored in localStorage.
      const res = await api.auth.login({ email: cleanEmail, password: cleanPassword });
      onSuccess?.(res.me);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'email_not_verified') {
        setPendingVerifyEmail(cleanEmail);
        setErrorMessage('Please verify your email first. Check your inbox for the link.');
      } else {
        setPendingVerifyEmail(null);
        const msg = err instanceof Error ? err.message : 'Authentication failed. Please try again.';
        setErrorMessage(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md mx-auto rounded-3xl bg-[#0A0A0F] border border-white/10 p-4 sm:p-7 shadow-2xl shadow-black/60 space-y-5">
      {/* Auth Mode Toggle Pill */}
      <div className="flex items-center p-1 rounded-2xl bg-black border border-white/8 text-xs font-semibold">
        <button
          type="button"
          onClick={() => switchMode('signin')}
          className={`flex-1 min-h-[44px] rounded-xl transition-all flex items-center justify-center gap-1.5 ${
            authMode === 'signin' || authMode === 'forgot'
              ? 'bg-white text-zinc-950 font-bold shadow-sm'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <span>Sign In</span>
        </button>
        <button
          type="button"
          onClick={() => switchMode('signup')}
          className={`flex-1 min-h-[44px] rounded-xl transition-all flex items-center justify-center gap-1.5 ${
            authMode === 'signup'
              ? 'bg-white text-zinc-950 font-bold shadow-sm'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <span>Create Account</span>
        </button>
      </div>

      {signupNote && authMode === 'signup' && (
        <p className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-xs leading-relaxed text-zinc-300">{signupNote}</p>
      )}

      {authMode === 'forgot' && (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => switchMode('signin')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white py-1 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </button>
          <h2 className="text-base font-semibold text-white">Reset your password</h2>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Enter your account email and we’ll send a reset link (valid for 1 hour).
          </p>
        </div>
      )}

      {/* Auth Form */}
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {authMode === 'signup' && (
          <div className="space-y-1">
            <label className="block text-xs font-medium text-zinc-300">Your Name</label>
            <div className="relative">
              <User className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Alex"
                maxLength={40}
                required
                className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl pl-9 pr-3 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/70"
              />
            </div>
          </div>
        )}

        <div className="space-y-1">
          <label className="block text-xs font-medium text-zinc-300">Email Address</label>
          <div className="relative">
            <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl pl-9 pr-3 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/70"
            />
          </div>
        </div>

        {authMode !== 'forgot' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-zinc-300">Password</label>
              {authMode === 'signin' && (
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="text-xs font-medium text-rose-400 hover:text-rose-300 py-0.5 transition-colors cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={authMode === 'signup' ? 12 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={authMode === 'signup' ? 'Min. 12 characters' : 'Your password'}
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl pl-9 pr-12 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/70"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-500 hover:text-zinc-300"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}

        {infoMessage && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-xs text-emerald-300 leading-relaxed space-y-2">
            <p>{infoMessage}</p>
            {pendingVerifyEmail && authMode === 'signin' && (
              <button
                type="button"
                disabled={resending}
                onClick={handleResendVerification}
                className="text-xs font-semibold text-white underline underline-offset-2 hover:text-emerald-200 disabled:opacity-50"
              >
                {resending ? 'Sending…' : 'Resend verification email'}
              </button>
            )}
          </div>
        )}

        {/* Error message */}
        {errorMessage && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2.5 flex items-start gap-2 text-xs text-rose-300 leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <div className="space-y-1.5">
              <p>{errorMessage}</p>
              {pendingVerifyEmail && authMode === 'signin' && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={handleResendVerification}
                  className="text-xs font-semibold text-white underline underline-offset-2 hover:text-rose-200 disabled:opacity-50"
                >
                  {resending ? 'Sending…' : 'Resend verification email'}
                </button>
              )}
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full min-h-[46px] rounded-2xl bg-gradient-to-r from-rose-500 to-rose-600 hover:from-rose-600 hover:to-rose-700 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all shadow-lg shadow-rose-500/20 disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin text-white" />
          ) : (
            <>
              <span>
                {authMode === 'forgot'
                  ? 'Send Reset Link'
                  : authMode === 'signup'
                    ? 'Create Account & Start'
                    : 'Sign In'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {/* Security Reassurance */}
      <div className="pt-2 text-center border-t border-white/5 space-y-1">
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-zinc-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>You stay signed in on this device</span>
        </div>
        <p className="text-[10px] text-zinc-500">
          Link with your partner using a private invite code.
        </p>
      </div>
    </div>
  );
};
