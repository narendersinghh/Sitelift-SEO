import React from 'react';
import type { OAuthHealth } from '../../services/google';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Says whether a Google sign-in will stop working (7-day "Testing" limit) or already has. */
export const OAuthHealthNote: React.FC<{ health?: OAuthHealth; className?: string }> = ({ health, className = '' }) => {
  if (!health) return null;
  const box = `rounded-xl border px-3 py-2 text-[12px] leading-relaxed ${className}`;
  if (health.needsReauth) {
    return (
      <div className={`${box} bg-rose-50 border-rose-200 text-rose-800`}>
        <strong>Sign in again:</strong> Google stopped accepting this sign-in on {day(health.needsReauth)} (it expired or was revoked). Syncs for it are paused until you sign in again.
      </div>
    );
  }
  if (health.expiresAt) {
    const days = Math.ceil((new Date(health.expiresAt).getTime() - Date.now()) / 86400000);
    return (
      <div className={`${box} bg-amber-50 border-amber-200 text-amber-900`}>
        <strong>Expires {days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`} ({day(health.expiresAt)}).</strong> Your Google Cloud app is in "Testing", so Google ends this sign-in after 7 days. To stop this, publish the app (Google Cloud → Google Auth Platform → Audience → Publish app) or set it to Internal, then sign in again here.
      </div>
    );
  }
  if (health.expiryChecked) {
    return <div className={`${box} bg-emerald-50 border-emerald-200 text-emerald-800`}>This sign-in does not expire: Google reported no time limit, so your app is published or Internal.</div>;
  }
  return <div className={`${box} bg-slate-50 border-slate-200 text-slate-600`}>Expiry not known yet: this sign-in was made before Sitelift checked it. Sign in again once to see whether it expires after 7 days.</div>;
};
