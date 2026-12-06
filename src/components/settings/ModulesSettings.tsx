import React, { useEffect, useState } from 'react';
import { Blocks, Info } from 'lucide-react';
import { MODULES, isModuleEnabled, setModuleEnabled, ModuleId } from '../../services/modules';
import { can } from '../../services/permissions';

/** Settings > Modules: switch each feature on or off for the whole workspace. Turning one off hides it and stops its scheduled work; its data is kept. */
export const ModulesSettings: React.FC = () => {
  const [, setV] = useState(0);
  const editable = can('settings');
  useEffect(() => { const f = () => setV(v => v + 1); window.addEventListener('sitelift:modules', f); return () => window.removeEventListener('sitelift:modules', f) }, []);
  const groups = Array.from(new Set(MODULES.map(m => m.group)));
  const onCount = MODULES.filter(m => isModuleEnabled(m.id)).length;
  const toggle = (id: ModuleId) => { if (editable) setModuleEnabled(id, !isModuleEnabled(id)) };
  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex items-start gap-3">
        <div className="p-2 rounded-xl bg-blue-50 text-[#101ec5] shrink-0"><Blocks className="w-5 h-5" /></div>
        <div className="min-w-0">
          <h3 className="font-heading text-sm font-bold text-slate-900">Modules <span className="ml-1.5 text-[12px] font-semibold text-slate-500 whitespace-nowrap">{onCount} of {MODULES.length} on</span></h3>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">Turn features on or off for everyone in this workspace. A module that is off disappears from the menu and reports, and its scheduled jobs stop. Its saved data is kept, so turning it back on brings everything back.</p>
          {!editable && <p className="text-xs text-amber-700 mt-2 flex items-center gap-1.5"><Info className="w-3.5 h-3.5 shrink-0" />Your access level can view modules but not change them.</p>}
        </div>
      </div>
      {groups.map(g => (
        <section key={g} className="space-y-2">
          <h4 className="px-1 text-[12px] font-bold text-slate-500 uppercase tracking-wider">{g}</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {MODULES.filter(m => m.group === g).map(m => {
              const on = isModuleEnabled(m.id);
              return (
                <div key={m.id} className={`bg-white border rounded-2xl p-4 shadow-xs flex items-start gap-3 ${on ? 'border-slate-200' : 'border-slate-200 opacity-70'}`}>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{m.label}</span>
                      {m.isNew && <span className="whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md bg-[#f5d708] text-black text-[11px] font-bold">New</span>}
                    </div>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">{m.description}</p>
                    <p className="text-[12px] text-slate-500 mt-1.5"><span className="font-semibold">Uses:</span> {m.uses}</p>
                  </div>
                  <button type="button" role="switch" aria-checked={on} aria-label={`${m.label} module`} disabled={!editable} onClick={() => toggle(m.id)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2 disabled:cursor-not-allowed ${on ? 'bg-[#101ec5]' : 'bg-slate-300'}`}>
                    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
