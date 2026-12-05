import React, { useState } from 'react';
import { Lock, Mail, ArrowRight, Eye, EyeOff, User, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import { AuthUser } from '../types';
import { LogoMark } from './ui/Logo';

interface LoginViewProps {
  mode: 'login' | 'setup';
  onLoginSuccess: (user: AuthUser) => void | Promise<void>;
}

export const LoginView: React.FC<LoginViewProps> = ({ mode, onLoginSuccess }) => {
  const isSetup = mode === 'setup';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [keepLoggedIn, setKeepLoggedIn] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (isSetup && password.length < 8) return setError('Use at least 8 characters for your password.');
    if (isSetup && password !== confirm) return setError('The two passwords do not match.');
    setIsSubmitting(true);
    try {
      const res = await api<{ user: AuthUser }>(isSetup ? 'auth/setup' : 'auth/login', {
        body: isSetup ? { name: name.trim(), email: email.trim(), password } : { email: email.trim(), password, remember: keepLoggedIn },
        silent401: true
      });
      await onLoginSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || 'Sign in failed. Please try again.');
      setIsSubmitting(false);
    }
  };

  const inputCls = 'w-full pl-10 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-100 focus:outline-none text-sm';

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#f4f6fb] text-slate-900">
      <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-md p-7 sm:p-8 shadow-xl space-y-6">
        <div className="text-center space-y-2">
          <LogoMark className="w-14 h-14 mx-auto drop-shadow-[0_10px_20px_rgba(16,30,197,0.25)]" title="Sitelift SEO" />
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">{isSetup ? 'Welcome to Sitelift' : 'Sign in to Sitelift'}</h1>
          <p className="text-sm text-slate-500">
            {isSetup ? 'Create the administrator account for this workspace. You can invite teammates later.' : 'Your private SEO monitoring workspace'}
          </p>
        </div>

        {error && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 text-center font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {isSetup && (
            <div>
              <label htmlFor="sl-name" className="block text-slate-700 font-semibold mb-1.5 text-xs">Your name</label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input id="sl-name" value={name} onChange={e => setName(e.target.value)} className={inputCls} placeholder="Full name" autoComplete="name" autoFocus />
              </div>
            </div>
          )}
          <div>
            <label htmlFor="sl-email" className="block text-slate-700 font-semibold mb-1.5 text-xs">Email address</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input id="sl-email" type="email" value={email} onChange={e => setEmail(e.target.value)} className={inputCls} placeholder="you@company.com" autoComplete="email" required autoFocus={!isSetup} />
            </div>
          </div>
          <div>
            <label htmlFor="sl-pass" className="block text-slate-700 font-semibold mb-1.5 text-xs">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
              <input
                id="sl-pass"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                className={inputCls + ' pr-10'}
                placeholder={isSetup ? 'At least 8 characters' : 'Your password'}
                autoComplete={isSetup ? 'new-password' : 'current-password'}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600 p-1.5"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          {isSetup ? (
            <div>
              <label htmlFor="sl-pass2" className="block text-slate-700 font-semibold mb-1.5 text-xs">Confirm password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input id="sl-pass2" type={showPassword ? 'text' : 'password'} value={confirm} onChange={e => setConfirm(e.target.value)} className={inputCls} placeholder="Repeat password" autoComplete="new-password" required />
              </div>
            </div>
          ) : (
            <label className="flex items-center gap-2.5 cursor-pointer select-none text-sm text-slate-700">
              <input type="checkbox" checked={keepLoggedIn} onChange={e => setKeepLoggedIn(e.target.checked)} className="w-4 h-4 accent-blue-600" />
              Keep me signed in for 30 days
            </label>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-sm transition-all flex items-center justify-center gap-2 disabled:opacity-60"
          >
            <span>{isSubmitting ? (isSetup ? 'Creating account…' : 'Signing in…') : isSetup ? 'Create account & continue' : 'Sign in'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="pt-4 border-t border-slate-100 text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          {isSetup ? 'Passwords are stored as secure hashes on your server.' : 'Forgot your password? Ask an administrator to reset it in Users.'}
        </div>
      </div>
    </div>
  );
};
