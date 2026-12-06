import React, { useEffect, useState } from 'react';
import { History, Loader2, Check } from 'lucide-react';
import { api, errorMessage } from '../../services/api';
import { isFullAdmin } from '../../services/permissions';

const MIN = 7;
const MAX = 730;
const invalid = (v: number) => !Number.isFinite(v) || !Number.isInteger(v) || v < MIN || v > MAX;

/**
 * "Activity log retention (days)" for Settings → Storage & Retention.
 * Stored on the server (POST api/logs/settings), separately from the workspace settings, so it has its own Save.
 */
export const ActivityRetentionSetting: React.FC = () => {
  const admin = isFullAdmin();
  const [days, setDays] = useState<number>(90);
  const [saved, setSaved] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!admin) return;
    api<{ activityRetentionDays: number }>('logs/settings')
      .then(r => {
        setDays(r.activityRetentionDays);
        setSaved(r.activityRetentionDays);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [admin]);

  if (!admin) return null;

  const err = invalid(days) ? `Enter a whole number of days between ${MIN} and ${MAX}.` : '';

  const save = async () => {
    if (err) return;
    setSaving(true);
    setMessage(null);
    try {
      const r = await api<{ activityRetentionDays: number; pruned: number }>('logs/settings', { body: { activityRetentionDays: days } });
      setSaved(r.activityRetentionDays);
      setMessage({ ok: true, text: r.pruned > 0 ? `Saved. ${r.pruned} older ${r.pruned === 1 ? 'entry was' : 'entries were'} removed.` : 'Saved.' });
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e, 'Could not save.') });
    }
    setSaving(false);
  };

  return (
    <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1 min-w-0">
          <label htmlFor="retention-activityLogDays" className="font-bold text-slate-800 flex items-center gap-1.5">
            <History className="w-3.5 h-3.5 text-[#101ec5]" aria-hidden="true" />
            Activity log retention (days)
          </label>
          <span className="text-slate-500 text-[12px] block mt-0.5">
            How long Users → Activity Log keeps sign-ins and changes. Older entries are deleted automatically. Between {MIN} and {MAX} days.
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            id="retention-activityLogDays"
            type="number"
            min={MIN}
            max={MAX}
            step={1}
            disabled={loading}
            value={Number.isFinite(days) ? days : ''}
            onChange={e => {
              setDays(e.target.value === '' ? NaN : Number(e.target.value));
              setMessage(null);
            }}
            aria-invalid={!!err}
            aria-describedby={err ? 'retention-activityLogDays-error' : undefined}
            className={`w-24 px-2.5 py-1.5 bg-white border rounded-lg text-slate-900 font-mono font-bold ${err ? 'border-rose-400' : 'border-slate-300'}`}
          />
          <button
            type="button"
            onClick={save}
            disabled={!!err || saving || loading || days === saved}
            className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg bg-[#101ec5] hover:bg-[#0c179c] text-white font-bold disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            Save
          </button>
        </div>
      </div>
      {err && (
        <p id="retention-activityLogDays-error" className="text-[12px] text-rose-600 font-medium">
          {err}
        </p>
      )}
      {message && (
        <p role="status" className={`text-[12px] font-medium flex items-center gap-1 ${message.ok ? 'text-emerald-700' : 'text-rose-600'}`}>
          {message.ok && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
          {message.text}
        </p>
      )}
    </div>
  );
};

export default ActivityRetentionSetting;
