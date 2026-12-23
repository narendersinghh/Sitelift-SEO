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
import { BusinessProfile, Website, WebsiteStatus } from '../types';
import { can } from '../services/permissions';
import { BusinessProfileEditor } from './projects/BusinessProfileEditor';
import { isEmptyBusiness } from '../services/businessAi';
import { compact } from './ui/metrics';
import { storage } from '../services/storage';
import { storedTotals } from '../services/projectSummaries';
import { googleApi } from '../services/google';
import { ALL_TIMEZONES } from '../data/geoConstants';
import { Modal } from './ui/Modal';

/**
 * Normalises user input to a bare host name: strips scheme, sc-domain:, credentials, path, query, port and a leading
 * "www.", lowercases, converts IDN to punycode and validates the labels. Returns the domain or an error message.
 */
function normalizeDomainInput(input: string): { domain: string; error?: undefined } | { domain?: undefined; error: string } {
  let host = input.trim();
  if (!host) return { error: 'Enter a domain, e.g. example.com.' };
  host = host.replace(/^sc-domain:/i, '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\/\//, '');
  host = host.split(/[/?#\\]/)[0];
  host = host.slice(host.lastIndexOf('@') + 1); // drop user:pass@
  host = host.replace(/:\d*$/, ''); // drop :port
  if (!host) return { error: 'Enter the domain after the scheme, e.g. example.com.' };
  if (/\s/.test(host)) return { error: 'A domain cannot contain spaces.' };
  if (host.includes('..') || host.startsWith('.')) return { error: 'The domain has an empty part (e.g. two dots in a row).' };
  try {
    host = new URL('http://' + host).hostname; // lowercases and converts IDN (ü) to punycode (xn--)
  } catch {
    return { error: 'This is not a valid domain. Use letters, digits, hyphens and dots, e.g. example.com.' };
  }
  host = host.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('www.') && host.split('.').length > 2) host = host.slice(4);
  const labels = host.split('.');
  if (labels.length < 2) return { error: 'Add the top-level domain, e.g. example.com (not just "example").' };
  if (labels.some(l => !l)) return { error: 'The domain has an empty part (e.g. two dots in a row).' };
  for (const l of labels) {
    if (!/^[a-z0-9-]+$/.test(l)) return { error: `"${l}" contains characters that are not allowed in a domain.` };
    if (l.startsWith('-') || l.endsWith('-')) return { error: `"${l}" cannot start or end with a hyphen.` };
    if (l.length > 63) return { error: `"${l.slice(0, 20)}…" is too long (max 63 characters per part).` };
  }
  const tld = labels[labels.length - 1];
  if (!/^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld)) return { error: `".${tld}" is not a valid top-level domain.` };
  if (host.length > 253) return { error: 'The domain is too long.' };
  return { domain: host };
}

/** Compare domains ignoring a leading "www." so www and non-www count as the same site. */
const sameDomain = (a: string, b: string) => a.toLowerCase().replace(/^www\./, '') === b.toLowerCase().replace(/^www\./, '');

interface WebsitesViewProps {
  websites: Website[];
  activeWebsite: Website | undefined;
  onSelectWebsite: (id: string) => void;
  onRefresh: () => void;
  onCreated?: (id: string) => void;
  onOpenConnections?: (id: string) => void;
}

export const WebsitesView: React.FC<WebsitesViewProps> = ({
  websites,
  activeWebsite,
  onSelectWebsite,
  onRefresh,
  onCreated,
  onOpenConnections
}) => {
  const canProjects = can('projects');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingSite, setEditingSite] = useState<Website | null>(null);

  // Form State
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [timezone, setTimezone] = useState('');
  const [brandTerms, setBrandTerms] = useState('');
  const [business, setBusiness] = useState<BusinessProfile | undefined>(undefined);
  const [domainError, setDomainError] = useState('');
  const [nameError, setNameError] = useState('');
  const globalSettings = storage.getSettings();
  const googleIdentity = googleApi.cachedStatus()?.identity || '';
  const gaConns = storage.getGaConnections();
  const gscConns = storage.getGscConnections();

  const handleSaveWebsite = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = normalizeDomainInput(domain);
    const nameErr = name.trim() ? '' : 'Enter a project name.';
    setNameError(nameErr);
    // The fields are at the top of a long form: bring the one with the problem into view.
    const show = (id: string) => document.getElementById(id)?.focus();
    if (parsed.error !== undefined) {
      setDomainError(parsed.error);
      show('website-domain');
      return;
    }
    const cleanDomain = parsed.domain;
    // An unchanged domain is not checked again: two older projects with one domain must stay editable.
    const dup = !(editingSite && sameDomain(editingSite.domain || '', cleanDomain)) && websites.find(w => w.id !== editingSite?.id && sameDomain(w.domain || '', cleanDomain));
    if (dup) {
      setDomainError(`This domain is already added (${dup.name}).`);
      show('website-domain');
      return;
    }
    setDomainError('');
    if (nameErr) {
      show('website-name');
      return;
    }

    const brandArray = brandTerms
      .split(',')
      .map(b => b.trim())
      .filter(b => b.length > 0);

    let createdId = '';
    if (editingSite) {
      const updated: Website = {
        ...editingSite,
        name: name.trim(),
        domain: cleanDomain,
        timezone, // '' = follow the workspace
        trafficDeclineThreshold: 20, // default standard decline threshold
        brandTerms: brandArray.length > 0 ? brandArray : [name.toLowerCase().trim()],
        business: isEmptyBusiness(business) ? undefined : business, // emptied on purpose = removed
        updatedAt: new Date().toISOString()
      };
      storage.saveWebsite(updated);
      setEditingSite(null);
    } else {
      const newSite: Website = {
        id: `site-${Date.now()}`,
        name: name.trim(),
        domain: cleanDomain,
        status: 'active',
        timezone, // '' = follow the workspace
        trafficDeclineThreshold: 20,
        brandTerms: brandArray.length > 0 ? brandArray : [name.toLowerCase().trim()],
        googleAuthSource: 'global',
        ...(isEmptyBusiness(business) ? {} : { business }),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      storage.saveWebsite(newSite);
      setShowAddModal(false);
      onSelectWebsite(newSite.id);
      createdId = newSite.id;
    }

    // Reset Form
    setName('');
    setDomain('');
    setBrandTerms('');
    setBusiness(undefined);
    onRefresh();
    if (createdId) onCreated?.(createdId);
  };

  const handleOpenEdit = (site: Website) => {
    setEditingSite(site);
    setName(site.name);
    setDomain(site.domain);
    setTimezone(site.timezone || '');
    setBrandTerms((site.brandTerms || []).join(', '));
    setBusiness(site.business);
    setDomainError('');
    setNameError('');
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
          {!canProjects && <p className="text-[12px] text-slate-500">View only: your access level cannot add, edit or delete projects.</p>}
          {canProjects && <button
            onClick={() => {
              setEditingSite(null);
              setName('');
              setDomain('');
              setBrandTerms('');
              setBusiness(undefined);
              setTimezone('');
              setDomainError('');
              setNameError('');
              setShowAddModal(true);
            }}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Project</span>
          </button>}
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
          {canProjects && <button
            onClick={() => {
              setEditingSite(null);
              setName('');
              setDomain('');
              setBrandTerms('');
              setBusiness(undefined);
              setTimezone('');
              setDomainError('');
              setNameError('');
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all mt-2"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Your First Project</span>
          </button>}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {websites.map(site => {
            const kwCount = storage.getKeywords(site.id).length;
            const isActive = activeWebsite?.id === site.id;
            // the open project from its data; the others from their kept summary (n/a before the first one)
            const kept = storage.isSiteLoaded(site.id) ? null : storedTotals(site.id, null);
            const hasGa = !!gaConns[site.id]?.propertyId || !!site.gaPropertyId;
            const hasGsc = !!gscConns[site.id]?.siteUrl || !!site.gscSiteUrl;
            const rawSessions = kept ? kept.sessions : storage.isSiteLoaded(site.id) ? storage.getSeoPageMetrics(site.id).reduce((acc, m) => acc + m.sessions, 0) : null;
            const rawClicks = kept ? kept.clicks : storage.isSiteLoaded(site.id) ? storage.getGscMetrics(site.id).reduce((acc, m) => acc + m.clicks, 0) : null;
            // 0 without a Google connection means "no data", not "no visitors"
            const sessions = rawSessions || (hasGa ? rawSessions : null);
            const clicks = rawClicks || (hasGsc ? rawClicks : null);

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
                        <h3 className="text-sm font-bold text-slate-900 truncate" title={site.name}>{site.name}</h3>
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
                    <span title="Project status" className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                      site.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-100 text-amber-800 border border-amber-200'
                    }`}>
                      {site.status}
                    </span>
                  </div>
                </div>

                {/* Attributes Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-2 xl:grid-cols-4 gap-2.5 text-xs pt-2 border-t border-slate-100">
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-bold">Keywords</div>
                    <div className="font-bold text-slate-900 mt-0.5">{kwCount.toLocaleString()}</div>
                  </div>
                  {([['Sessions', sessions, 'All GA4 sessions synced for this project'], ['Clicks', clicks, 'All Search Console clicks synced for this project']] as const).map(([label, n, hint]) => (
                    <div key={label} className="p-2.5 bg-slate-50 rounded-xl border border-slate-200" title={n === null ? `${hint}: no data yet` : `${hint}: ${n.toLocaleString()}`}>
                      <div className="text-[11px] text-slate-500 uppercase font-bold">{label}</div>
                      <div className={`font-bold mt-0.5 ${n === null ? 'text-slate-500' : 'text-blue-700'}`}>{n === null ? 'n/a' : compact(n)}</div>
                    </div>
                  ))}
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[11px] text-slate-500 uppercase font-bold flex items-center gap-1">
                      <Clock className="w-3 h-3 text-blue-600" />
                      Timezone
                    </div>
                    <div className="font-bold text-slate-900 mt-0.5 break-words" title={site.timezone || `Workspace default (${globalSettings.timezone || 'Asia/Kolkata'})`}>
                      {(site.timezone || globalSettings.timezone || 'Asia/Kolkata').replace(/_/g, ' ').replace(/\//g, '/\u200b')}
                    </div>
                    {!site.timezone && <div className="text-[11px] text-slate-500">Workspace default</div>}
                  </div>
                </div>

                {/* Brand Terms Tags (Phrase Match) */}
                <div className="space-y-1.5">
                  <div className="text-[12px] text-slate-500 font-bold flex items-center gap-1">
                    <Tag className="w-3 h-3 text-slate-400" />
                    <span>Brand Keywords (Phrase Match):</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(site.brandTerms || []).map((b, idx) => (
                      <span key={idx} className="text-[11px] px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-mono font-semibold">
                        "{b}"
                      </span>
                    ))}
                    {!(site.brandTerms || []).length && <span className="text-xs text-slate-500">None set. Add them with Edit so brand and non-brand searches can be told apart.</span>}
                  </div>
                </div>

                {(() => {
                  const ga = gaConns[site.id];
                  const gsc = gscConns[site.id];
                  const pill = (label: string, c?: { status?: string; lastSyncedAt?: string | null }, ok?: boolean) => (
                    <span className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full font-bold border ${ok ? (c?.status === 'error' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200') : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${ok ? (c?.status === 'error' ? 'bg-rose-500' : 'bg-emerald-500') : 'bg-slate-400'}`} />
                      {label}{ok ? (c?.status === 'error' ? ' · error' : '') : ' · not linked'}
                    </span>
                  );
                  return (
                    <div className="flex items-center gap-1.5 flex-wrap text-[12px]">
                      {pill('Search Console', gsc, !!gsc?.siteUrl)}
                      {pill('GA4', ga, !!ga?.propertyId)}
                      {onOpenConnections && (!gsc?.siteUrl || !ga?.propertyId) && (
                        <button onClick={() => { onSelectWebsite(site.id); onOpenConnections(site.id); }} className="text-[12px] font-bold text-blue-700 hover:underline ml-1">
                          Connect →
                        </button>
                      )}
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

                  {canProjects && <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleOpenEdit(site)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-blue-700 hover:bg-blue-50 border border-slate-200 rounded-xl transition-colors"
                      title="Change the project name, domain, time zone or brand terms"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      onClick={() => setSiteToDelete(site)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-slate-100 rounded-xl transition-colors"
                      title="Delete project"
                      aria-label={`Delete project ${site.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>}
                </div>

              </div>
            );
          })}
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {siteToDelete && (
        <Modal onClose={() => setSiteToDelete(null)} labelledBy="delete-site-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md" bodyClassName="p-6 space-y-4">
            <h3 id="delete-site-title" className="text-sm font-bold text-rose-700 uppercase tracking-wider flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              Delete Monitored Project?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to remove <strong className="text-slate-900">{siteToDelete.name}</strong> ({siteToDelete.domain})? This will delete all tracked keywords, logs, and local caches for this property.
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                data-autofocus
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
        </Modal>
      )}

      {/* Add / Edit Modal */}
      {(showAddModal || editingSite) && (
        <Modal onClose={() => { setShowAddModal(false); setEditingSite(null); }} closeOnBackdrop={false} labelledBy="website-form-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-2xl" bodyClassName="p-6 space-y-4">
            <h3 id="website-form-title" className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2 pr-8">
              <Globe className="w-4 h-4 text-blue-600" />
              {editingSite ? 'Edit website' : 'Add a website'}
            </h3>

            <form onSubmit={handleSaveWebsite} noValidate className="space-y-4 text-xs">
              <div>
                <label htmlFor="website-name" className="block text-slate-700 font-bold mb-1">Project / Friendly Name</label>
                <input
                  id="website-name"
                  type="text"
                  placeholder="e.g. My SaaS Product"
                  value={name}
                  onChange={e => { setName(e.target.value); setNameError(''); }}
                  aria-invalid={!!nameError}
                  aria-describedby={nameError ? 'website-name-error' : undefined}
                  className={`w-full px-3 py-2.5 bg-slate-50 border rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none ${nameError ? 'border-rose-400' : 'border-slate-300'}`}
                  required
                />
                {nameError && <p id="website-name-error" role="alert" className="text-[12px] text-rose-600 mt-1 font-medium">{nameError}</p>}
              </div>

              <div>
                <label htmlFor="website-domain" className="block text-slate-700 font-bold mb-1">Domain Name (Apex or Subdomain)</label>
                <input
                  id="website-domain"
                  aria-invalid={!!domainError}
                  aria-describedby={domainError ? 'website-domain-error' : undefined}
                  type="text"
                  placeholder="e.g. mysaas.com"
                  value={domain}
                  onChange={e => { setDomain(e.target.value); setDomainError(''); }}
                  className={`w-full px-3 py-2.5 bg-slate-50 border rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none font-mono ${domainError ? 'border-rose-400' : 'border-slate-300'}`}
                  required
                />
                {domainError && <p id="website-domain-error" role="alert" className="text-[12px] text-rose-600 mt-1 font-medium">{domainError}</p>}
              </div>

              <div>
                <label htmlFor="website-timezone" className="block text-slate-700 font-bold mb-1">Project Timezone</label>
                <select
                  id="website-timezone"
                  value={timezone}
                  onChange={e => setTimezone(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Workspace default ({globalSettings.timezone || 'Asia/Kolkata'})</option>
                  {timezone && !ALL_TIMEZONES.some(t => t.value === timezone) && <option value={timezone}>{timezone}</option>}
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
                <p className="text-[11px] text-slate-500 mt-1">
                  Used for report dates and month boundaries for this project.
                </p>
              </div>

              <div>
                <label htmlFor="website-brand-terms" className="block text-slate-700 font-bold mb-1">
                  Brand Keywords (Phrase Match)
                </label>
                <input
                  id="website-brand-terms"
                  type="text"
                  placeholder="e.g. acme, acme saas, acme tool"
                  value={brandTerms}
                  onChange={e => setBrandTerms(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-slate-500 mt-1 block leading-relaxed">
                  Enter comma-separated brand terms. These will be evaluated as <strong>phrase match</strong> against search queries to distinguish brand traffic from non-brand discovery.
                </span>
              </div>

              <BusinessProfileEditor value={business} onChange={setBusiness} name={name} domain={normalizeDomainInput(domain).domain || ''} websiteId={editingSite?.id} />

              <div className="p-3.5 bg-blue-50/60 border border-blue-100 rounded-xl text-[12px] text-slate-600 leading-relaxed flex gap-2">
                <Mail className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span>
                  GA4 &amp; Search Console use the workspace Google connection
                  {googleIdentity ? <> (<strong className="font-mono text-slate-800">{googleIdentity}</strong>)</> : ' (set it up in Settings → Google)'}.
                  After creating the project you&rsquo;ll pick its properties on the <strong>API Connection</strong> page.
                </span>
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
                  {editingSite ? 'Save changes' : 'Add website'}
                </button>
              </div>
            </form>
        </Modal>
      )}

    </div>
  );
};
