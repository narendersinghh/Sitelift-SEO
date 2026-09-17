import React, { useState } from 'react';
import {
  Globe,
  Plus,
  Trash2,
  Edit2,
  ExternalLink,
  Clock,
  Tag,
  Layers,
  Mail,
  CheckCircle2
} from 'lucide-react';
import { Website, WebsiteStatus } from '../types';
import { storage } from '../services/storage';
import { ALL_TIMEZONES } from '../data/geoConstants';

interface WebsitesViewProps {
  websites: Website[];
  activeWebsite: Website | undefined;
  onSelectWebsite: (id: string) => void;
  onRefresh: () => void;
}

export const WebsitesView: React.FC<WebsitesViewProps> = ({
  websites,
  activeWebsite,
  onSelectWebsite,
  onRefresh
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingSite, setEditingSite] = useState<Website | null>(null);

  // Form State
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [brandTerms, setBrandTerms] = useState('');
  const [googleAuthSource, setGoogleAuthSource] = useState<'global' | 'custom'>('global');
  const [customGoogleEmail, setCustomGoogleEmail] = useState('');
  const [customGoogleLabel, setCustomGoogleLabel] = useState('');

  const globalSettings = storage.getSettings();
  const globalAccountEmail = globalSettings.googleConnectedAccount?.email || 'No global account';

  const handleSaveWebsite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !domain.trim()) return;

    const brandArray = brandTerms
      .split(',')
      .map(b => b.trim())
      .filter(b => b.length > 0);

    const customAccount = googleAuthSource === 'custom' && customGoogleEmail.trim() ? {
      email: customGoogleEmail.trim().toLowerCase(),
      label: customGoogleLabel.trim() || `${name.trim()} Google Account`,
      connectedAt: new Date().toISOString(),
      status: 'connected' as const,
      scopes: [
        'https://www.googleapis.com/auth/analytics.readonly',
        'https://www.googleapis.com/auth/webmasters.readonly'
      ]
    } : undefined;

    if (editingSite) {
      const updated: Website = {
        ...editingSite,
        name: name.trim(),
        domain: domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''),
        timezone,
        trafficDeclineThreshold: 20, // default standard decline threshold
        brandTerms: brandArray.length > 0 ? brandArray : [name.toLowerCase().trim()],
        googleAuthSource,
        customGoogleAccount: customAccount || (googleAuthSource === 'custom' ? editingSite.customGoogleAccount : undefined),
        updatedAt: new Date().toISOString()
      };
      storage.saveWebsite(updated);
      setEditingSite(null);
    } else {
      const newSite: Website = {
        id: `site-${Date.now()}`,
        name: name.trim(),
        domain: domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''),
        status: 'active',
        timezone,
        trafficDeclineThreshold: 20,
        brandTerms: brandArray.length > 0 ? brandArray : [name.toLowerCase().trim()],
        googleAuthSource,
        customGoogleAccount: customAccount,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      storage.saveWebsite(newSite);
      setShowAddModal(false);
      onSelectWebsite(newSite.id);
    }

    // Reset Form
    setName('');
    setDomain('');
    setBrandTerms('');
    setGoogleAuthSource('global');
    setCustomGoogleEmail('');
    setCustomGoogleLabel('');
    onRefresh();
  };

  const handleOpenEdit = (site: Website) => {
    setEditingSite(site);
    setName(site.name);
    setDomain(site.domain);
    setTimezone(site.timezone || globalSettings.timezone || 'Asia/Kolkata');
    setBrandTerms(site.brandTerms.join(', '));
    setGoogleAuthSource(site.googleAuthSource || (site.customGoogleAccount?.email ? 'custom' : 'global'));
    setCustomGoogleEmail(site.customGoogleAccount?.email || '');
    setCustomGoogleLabel(site.customGoogleAccount?.label || '');
  };

  const [siteToDelete, setSiteToDelete] = useState<Website | null>(null);

  const confirmDelete = () => {
    if (siteToDelete) {
      storage.deleteWebsite(siteToDelete.id, true);
      const remaining = storage.getWebsites();
      if (activeWebsite?.id === siteToDelete.id) {
        if (remaining.length > 0) {
          onSelectWebsite(remaining[0].id);
        }
      }
      setSiteToDelete(null);
      onRefresh();
    }
  };

  // Group timezones for select box
  const timezoneGroups = Array.from(new Set(ALL_TIMEZONES.map(t => t.group)));

  return (
    <div className="space-y-6">
      
      {/* Full Width Header with Action Controls Below */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="w-full">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Globe className="w-5 h-5 text-blue-600" />
            Websites & Properties
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage monitored domains, project-level timezones, and phrase-match brand query terms.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-100">
          <button
            onClick={() => {
              setEditingSite(null);
              setName('');
              setDomain('');
              setBrandTerms('');
              setTimezone(globalSettings.timezone || 'Asia/Kolkata');
              setShowAddModal(true);
            }}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Project</span>
          </button>
        </div>
      </div>

      {/* Website Cards Grid */}
      {websites.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-xs space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto border border-blue-200">
            <Globe className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-800">No Monitored Projects</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            You currently have no website projects configured. Add a new website or property to start tracking keywords, SERP positions, and organic analytics.
          </p>
          <button
            onClick={() => {
              setEditingSite(null);
              setName('');
              setDomain('');
              setBrandTerms('');
              setTimezone(globalSettings.timezone || 'Asia/Kolkata');
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all mt-2"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Your First Project</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {websites.map(site => {
            const kwCount = storage.getKeywords(site.id).length;
            const isActive = activeWebsite?.id === site.id;
            const pageMetrics = storage.getPageMetrics(site.id);
            const gscMetrics = storage.getGscMetrics(site.id);
            const sessions = pageMetrics.reduce((acc, m) => acc + m.sessions, 0);
            const clicks = gscMetrics.reduce((acc, m) => acc + m.clicks, 0);

            return (
              <div
                key={site.id}
                className={`p-6 rounded-2xl border transition-all space-y-4 shadow-xs ${
                  isActive
                    ? 'bg-blue-50/50 border-blue-300 shadow-blue-500/5'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-700 font-bold text-lg shadow-xs shrink-0">
                      {site.name.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900 truncate">{site.name}</h3>
                        {isActive && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200 font-bold tracking-wider uppercase shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <a
                        href={`https://${site.domain}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-slate-500 hover:text-blue-600 flex items-center gap-1 mt-0.5 font-mono transition-colors truncate"
                      >
                        <span className="truncate">{site.domain}</span>
                        <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                      </a>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                      site.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-100 text-amber-800 border border-amber-200'
                    }`}>
                      {site.status}
                    </span>
                  </div>
                </div>

                {/* Attributes Grid */}
                <div className="grid grid-cols-3 gap-2.5 text-xs pt-2 border-t border-slate-100">
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">Tracked Keywords</div>
                    <div className="font-bold text-slate-900 mt-0.5">{kwCount} Keywords</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">Sessions & Clicks</div>
                    <div className="font-bold text-blue-700 mt-0.5 font-mono">
                      {sessions > 0 ? sessions.toLocaleString() : "0"} / {clicks > 0 ? clicks.toLocaleString() : "0"}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[10px] text-slate-500 uppercase font-bold flex items-center gap-1">
                      <Clock className="w-3 h-3 text-blue-600" />
                      Timezone
                    </div>
                    <div className="font-bold text-slate-900 mt-0.5 truncate" title={site.timezone}>
                      {site.timezone}
                    </div>
                  </div>
                </div>

                {/* Brand Terms Tags (Phrase Match) */}
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-500 font-bold flex items-center gap-1">
                    <Tag className="w-3 h-3 text-slate-400" />
                    <span>Brand Keywords (Phrase Match):</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {site.brandTerms.map((b, idx) => (
                      <span key={idx} className="text-[10px] px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-mono font-semibold">
                        "{b}"
                      </span>
                    ))}
                  </div>
                </div>

                {/* Google Account Tag */}
                {(() => {
                  const projectEmail = site.googleAuthSource === 'custom' && site.customGoogleAccount?.email
                    ? site.customGoogleAccount.email
                    : globalAccountEmail;
                  const isCustom = site.googleAuthSource === 'custom' && !!site.customGoogleAccount?.email;
                  return (
                    <div className="flex items-center justify-between text-[11px] p-2 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="flex items-center gap-1.5 text-slate-600 truncate">
                        <Mail className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="font-semibold text-slate-700">Google Auth:</span>
                        <span className="font-mono text-slate-900 truncate">{projectEmail}</span>
                      </div>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase shrink-0 ${
                        isCustom ? 'bg-purple-100 text-purple-800 border border-purple-200' : 'bg-slate-200 text-slate-700'
                      }`}>
                        {isCustom ? 'Project Gmail' : 'Global Account'}
                      </span>
                    </div>
                  );
                })()}

                {/* Actions */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                  {!isActive ? (
                    <button
                      onClick={() => onSelectWebsite(site.id)}
                      className="px-3.5 py-1.5 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-300 rounded-xl font-bold transition-all text-slate-700 shadow-xs"
                    >
                      Select Project
                    </button>
                  ) : (
                    <span className="text-xs text-blue-700 font-bold">Currently Selected</span>
                  )}

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleOpenEdit(site)}
                      className="p-2 text-slate-400 hover:text-blue-600 hover:bg-slate-100 rounded-xl transition-colors"
                      title="Edit project details"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setSiteToDelete(site)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-slate-100 rounded-xl transition-colors"
                      title="Delete project"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

              </div>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {siteToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-rose-700 uppercase tracking-wider flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              Delete Monitored Project?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to remove <strong className="text-slate-900">{siteToDelete.name}</strong> ({siteToDelete.domain})? This will delete all tracked keywords, logs, and local caches for this property.
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setSiteToDelete(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all"
              >
                Delete Project
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Modal */}
      {(showAddModal || editingSite) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-600" />
              {editingSite ? 'Edit Project Configuration' : 'Add New Project to Sitelift'}
            </h3>

            <form onSubmit={handleSaveWebsite} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Project / Friendly Name</label>
                <input
                  type="text"
                  placeholder="e.g. My SaaS Product"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Domain Name (Apex or Subdomain)</label>
                <input
                  type="text"
                  placeholder="e.g. mysaas.com"
                  value={domain}
                  onChange={e => setDomain(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none font-mono"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-slate-700 font-bold">Project Timezone (Priority 1)</label>
                  <span className="text-[10px] text-blue-700 font-bold">Overrides Global System Timezone</span>
                </div>
                <select
                  value={timezone}
                  onChange={e => setTimezone(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold focus:border-blue-500 focus:outline-none"
                >
                  {timezoneGroups.map(group => (
                    <optgroup key={group} label={group}>
                      {ALL_TIMEZONES.filter(t => t.group === group).map(t => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  Daily midnight metric syncs and historical date boundaries for this project will be calculated in this timezone.
                </p>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  Brand Keywords (Phrase Match)
                </label>
                <input
                  type="text"
                  placeholder="e.g. acme, acme saas, acme tool"
                  value={brandTerms}
                  onChange={e => setBrandTerms(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                />
                <span className="text-[10px] text-slate-500 mt-1 block leading-relaxed">
                  Enter comma-separated brand terms. These will be evaluated as <strong>phrase match</strong> against search queries to distinguish brand traffic from non-brand discovery.
                </span>
              </div>

              {/* Google Account Option */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-blue-600" />
                    Google Account for this Project
                  </span>
                  <span className="text-[10px] text-slate-500 font-semibold">GA4 & GSC</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label
                    onClick={() => setGoogleAuthSource('global')}
                    className={`p-2.5 rounded-lg border cursor-pointer transition flex items-start gap-2 ${
                      googleAuthSource === 'global'
                        ? 'bg-blue-50/70 border-blue-500 ring-1 ring-blue-500'
                        : 'bg-white border-slate-200 hover:bg-slate-100/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="siteAuthSource"
                      checked={googleAuthSource === 'global'}
                      onChange={() => setGoogleAuthSource('global')}
                      className="mt-0.5 text-blue-600 focus:ring-blue-500"
                    />
                    <div className="text-[11px] leading-tight">
                      <span className="font-bold text-slate-900 block">App-Wide Global Gmail</span>
                      <span className="font-mono text-slate-600 text-[10px] block mt-0.5 truncate max-w-[150px]">
                        {globalAccountEmail}
                      </span>
                    </div>
                  </label>

                  <label
                    onClick={() => setGoogleAuthSource('custom')}
                    className={`p-2.5 rounded-lg border cursor-pointer transition flex items-start gap-2 ${
                      googleAuthSource === 'custom'
                        ? 'bg-purple-50/70 border-purple-500 ring-1 ring-purple-500'
                        : 'bg-white border-slate-200 hover:bg-slate-100/50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="siteAuthSource"
                      checked={googleAuthSource === 'custom'}
                      onChange={() => setGoogleAuthSource('custom')}
                      className="mt-0.5 text-purple-600 focus:ring-purple-500"
                    />
                    <div className="text-[11px] leading-tight">
                      <span className="font-bold text-slate-900 block">Connect Another Gmail</span>
                      <span className="text-slate-500 text-[10px] block mt-0.5">
                        Client or dedicated account
                      </span>
                    </div>
                  </label>
                </div>

                {googleAuthSource === 'custom' && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 animate-in fade-in duration-150">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Client / Project Gmail Address <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="email"
                        required={googleAuthSource === 'custom'}
                        placeholder="e.g. client.marketing@domain.com"
                        value={customGoogleEmail}
                        onChange={e => setCustomGoogleEmail(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 text-xs font-mono focus:border-purple-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Account Label (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Client Production Workspace"
                        value={customGoogleLabel}
                        onChange={e => setCustomGoogleLabel(e.target.value)}
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 text-xs focus:border-purple-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setEditingSite(null);
                  }}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold shadow-xs transition-all"
                >
                  {editingSite ? 'Save Changes' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};
