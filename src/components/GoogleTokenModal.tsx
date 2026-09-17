import React, { useState, useEffect } from 'react';
import { Key, ShieldCheck, ExternalLink, Check, X, AlertCircle } from 'lucide-react';

interface GoogleTokenModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (token: string) => void;
  initialToken?: string;
  accountEmail?: string;
  title?: string;
  subtitle?: string;
}

export const GoogleTokenModal: React.FC<GoogleTokenModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialToken = '',
  accountEmail,
  title = 'Google OAuth Access Token',
  subtitle
}) => {
  const [tokenInput, setTokenInput] = useState(initialToken);

  useEffect(() => {
    setTokenInput(initialToken);
  }, [initialToken, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(tokenInput.trim());
  };

  const handleClear = () => {
    setTokenInput('');
  };

  const hasToken = tokenInput.trim().length > 0;
  const isLikelyValid = tokenInput.trim().startsWith('ya29.');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 bg-emerald-100 text-emerald-700 rounded-xl">
              <Key className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">{title}</h3>
              <p className="text-xs text-slate-500">
                {subtitle || (accountEmail ? `Active account: ${accountEmail}` : 'Applies to all projects using this Google connection')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Explanation Callout */}
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl text-xs text-blue-950 space-y-2">
            <div className="font-bold flex items-center gap-1.5 text-blue-900">
              <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
              <span>What is an Access Token & Why is it required?</span>
            </div>
            <div className="space-y-1.5 text-[11px] text-blue-900 leading-relaxed">
              <p>
                <strong>What:</strong> An OAuth Bearer token is a secure, short-lived digital credential (starting with <code className="font-mono bg-blue-100 px-1 py-0.5 rounded text-blue-800">ya29...</code>) issued directly by Google.
              </p>
              <p>
                <strong>Why:</strong> Google strictly denies access to your private Google Analytics and Google Search Console data unless every API request carries this authorized token in the request header. It allows querying your traffic without sharing your Google account password.
              </p>
            </div>
          </div>

          {/* Quick Helper */}
          <div className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-xs space-y-2">
            <div className="font-bold text-slate-800 flex items-center justify-between">
              <span>Generate a token in 30 seconds via Google:</span>
              <a
                href="https://developers.google.com/oauthplayground"
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 hover:text-blue-800 font-semibold inline-flex items-center gap-1 text-[11px]"
              >
                <span>Google OAuth Playground</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Select <strong>Google Search Console API v3</strong> (<code className="font-mono text-slate-700">webmasters.readonly</code>) and <strong>Google Analytics Data API v1</strong> (<code className="font-mono text-slate-700">analytics.readonly</code>), authorize, and copy the Access Token.
            </p>
          </div>

          {/* Input Area */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">
                OAuth 2.0 Bearer Access Token:
              </label>
              {hasToken && (
                <span className={`text-[11px] font-semibold flex items-center gap-1 ${isLikelyValid ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {isLikelyValid ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Valid Google Format (ya29...)</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3 h-3" />
                      <span>Note: Google tokens typically start with ya29.</span>
                    </>
                  )}
                </span>
              )}
            </div>
            <textarea
              rows={4}
              placeholder="Paste token here (e.g. ya29.a0AfH6SMB...)"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:bg-white focus:border-emerald-600 focus:outline-none transition"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={handleClear}
              className="text-xs text-rose-600 hover:text-rose-700 font-semibold hover:underline"
            >
              Clear Token
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-xs transition-all"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Access Token</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
