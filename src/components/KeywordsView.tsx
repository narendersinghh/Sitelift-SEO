import React, { useState, useEffect, useId, useMemo } from 'react';
import { RankSourceBadge } from './ui/RankSourceBadge';
import { keywordPageUrl, keywordPageLabel, rankingOtherPage, normalizeKeywordTarget } from '../utils/keywordUrl';
import {
  KeyRound,
  Plus,
  FileSpreadsheet,
  Download,
  Search,
  TrendingUp,
  TrendingDown,
  Play,
  CheckCircle2,
  Trash2,
  Edit2,
  Layers,
  Sparkles,
  ExternalLink,
  ChevronDown,
  HelpCircle,
  BarChart3,
  Smartphone,
  Monitor,
  Globe
} from 'lucide-react';
import { Website, Keyword, KeywordPriority, KeywordIntent, KeywordStatus } from '../types';
import { storage } from '../services/storage';
import { fmt, th, td } from './ui/metrics';
import { dayLabel } from '../services/comparePeriod';
import { today } from '../utils/dates';
import { downloadCsvRows } from '../utils/csv';
import { checkKeywordRanks, rankDroppedOut, rankMove } from '../services/rankTracker';
import { KeywordResearchModal } from './KeywordResearchModal';
import { ALL_COUNTRIES } from '../data/geoConstants';
import { Modal } from './ui/Modal';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { can } from '../services/permissions';
import { integrationsApi, IntegrationsStatus, lookupAllVolumes, toKeywordVolume, fmtVolume, NOT_CONNECTED_HINT } from '../services/integrationsApi';

/** Case- and whitespace-insensitive keyword text. */
const normKeyword = (k: string) => k.trim().replace(/\s+/g, ' ').toLowerCase();
/** A keyword is a duplicate when site + text + country + device match. */
const keywordKey = (websiteId: string, keyword: string, country?: string, device?: string) =>
  [websiteId, normKeyword(keyword), (country || 'IN').toUpperCase(), device || 'mobile'].join('|');

/**
 * Minimal RFC 4180 CSV parser: commas and newlines inside double quotes, doubled quotes ("") as a
 * literal quote, CRLF or LF line endings. Returns trimmed cells; blank lines are dropped.
 */
const parseCsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      // A quote only opens a quoted field at the start of a cell (ignoring leading spaces).
      if (cell.trim() === '') {
        cell = '';
        inQuotes = true;
      } else {
        cell += ch;
      }
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter(r => r.some(c => c !== ''));
};

const PAGE_SIZE = 50;
const FILTER_SELECT = 'w-full min-w-0 px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-700 font-medium focus:border-blue-500 focus:outline-none';
const MOVE_LABEL = { improved: 'Improved', declined: 'Declined', stable: 'Stable', new: 'First rank', unranked: '' };
type SortKey = 'keyword' | 'rank' | 'change' | 'checked' | 'volume';
/** Positions gained (+) or lost (-); leaving the results counts as falling below 100. null = nothing to compare. */
const rankDelta = (k: Keyword) => (!k.previousRank ? null : k.currentRank ? k.previousRank - k.currentRank : rankDroppedOut(k) ? Math.min(-1, k.previousRank - 101) : null);
const sortValue = (k: Keyword, key: SortKey): string | number | null =>
  key === 'keyword' ? k.keyword.toLowerCase() : key === 'rank' ? k.currentRank || null : key === 'change' ? rankDelta(k) : key === 'volume' ? k.volume?.value ?? null : k.lastTrackedAt || null;

const HEADER_FIRST_CELLS = new Set(['keyword', 'keywords', 'query']);

interface KeywordsViewProps {
  website: Website;
  onRefresh: () => void;
}

export const KeywordsView: React.FC<KeywordsViewProps> = ({ website, onRefresh }) => {
  const [keywords, setKeywords] = useState<Keyword[]>(() => storage.getKeywords(website.id));
  const [selectedKeywordForResearch, setSelectedKeywordForResearch] = useState<Keyword | null>(null);

  useEffect(() => {
    setKeywords(storage.getKeywords(website.id));
  }, [website.id]);

  const canEdit = can('keywords');
  const canSync = can('sync');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter] = useState('active');
  const [brandFilter, setBrandFilter] = useState('all');
  const [deviceFilter, setDeviceFilter] = useState('all');
  const [countryFilter, setCountryFilter] = useState('all');
  const [rankTrendFilter, setRankTrendFilter] = useState<'all' | 'improved' | 'declined' | 'stable' | 'new'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [showAddModal, setShowAddModal] = useState(false);
  /** The tracked keyword being changed in the form (null = adding a new one). */
  const [editing, setEditing] = useState<Keyword | null>(null);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [showGscImportModal, setShowGscImportModal] = useState(false);
  const [isTracking, setIsTracking] = useState(false);
  const [trackingProgress, setTrackingProgress] = useState(0);

  // Bulk selection & deletion state
  const [selectedKeywordIds, setSelectedKeywordIds] = useState<Set<string>>(new Set());
  const [keywordActionToast, setKeywordActionToast] = useState<string | null>(null);

  // Add Single Keyword Form State - Mobile & India by default!
  const [newKeyword, setNewKeyword] = useState('');
  const [newTargetUrl, setNewTargetUrl] = useState('');
  const [newPriority, setNewPriority] = useState<KeywordPriority>('medium');
  const [newCategory, setNewCategory] = useState('Commercial');
  const [newIntent, setNewIntent] = useState<KeywordIntent>('commercial');
  const [newTags, setNewTags] = useState('');
  const [newDevice, setNewDevice] = useState<'desktop' | 'mobile'>('mobile');
  const [newCountry, setNewCountry] = useState('IN');

  // CSV Import State
  const [csvText, setCsvText] = useState('');
  const [csvDefaultCountry, setCsvDefaultCountry] = useState('IN');
  const [csvDefaultDevice, setCsvDefaultDevice] = useState<'desktop' | 'mobile'>('mobile');
  const [addError, setAddError] = useState('');
  const [csvError, setCsvError] = useState('');
  const addTitleId = useId();
  const csvTitleId = useId();
  const gscTitleId = useId();

  /** Search Console queries offered for tracking, most impressions first. */
  const [gscIdeas, setGscIdeas] = useState<{ query: string; impressions: number }[]>([]);

  const refreshList = () => {
    setKeywords(storage.getKeywords(website.id));
    onRefresh();
  };

  const handleToggleSelectKeyword = (id: string) => {
    setSelectedKeywordIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Search volume (Settings > Integrations): Google Ads, else Bing Webmaster.
  const [integ, setInteg] = useState<IntegrationsStatus | null>(null);
  const [volBusy, setVolBusy] = useState('');
  const [volMsg, setVolMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    const load = (fresh = false) => integrationsApi.status(fresh).then(s => { if (live) setInteg(s); }).catch(() => {});
    load();
    const f = () => load(true);
    window.addEventListener('sitelift:integrations', f);
    return () => { live = false; window.removeEventListener('sitelift:integrations', f); };
  }, []);
  const volumeConnected = !!integ && integ.volumeSource !== 'none';
  const showVolume = volumeConnected || keywords.some(k => k.volume);

  const handleGetVolumes = async () => {
    const list = storage.getKeywords(website.id).filter(k => k.status !== 'archived');
    if (!list.length) return;
    const groups = new Map<string, Keyword[]>();
    list.forEach(k => {
      const key = `${(k.country || 'IN').toUpperCase()}|${k.language || 'en'}`;
      groups.set(key, [...(groups.get(key) || []), k]);
    });
    setVolMsg(null);
    let done = 0;
    let found = 0;
    const errors: string[] = [];
    let label = '';
    for (const [key, kws] of groups) {
      const [country, language] = key.split('|');
      for (let i = 0; i < kws.length; i += 1000) {
        const part = kws.slice(i, i + 1000);
        setVolBusy(`${done}/${list.length}`);
        try {
          const res = await lookupAllVolumes(part.map(k => k.keyword), country, language, rows => setVolBusy(`${done + rows.length}/${list.length}`));
          label = res.label || label;
          const byText = new Map(res.rows.map(r => [normKeyword(r.keyword), r]));
          part.forEach(k => {
            const r = byText.get(normKeyword(k.keyword));
            const v = r ? toKeywordVolume(r, res) : null;
            if (v) {
              storage.saveKeyword({ ...storage.getKeywords(website.id).find(x => x.id === k.id) || k, volume: v });
              found++;
            }
          });
          if (res.error) errors.push(res.error);
        } catch (e: any) {
          errors.push(e?.message || 'Could not get volumes.');
        }
        done += part.length;
        if (errors.length) break;
      }
      if (errors.length) break;
    }
    setKeywords(storage.getKeywords(website.id));
    setVolBusy('');
    setVolMsg(errors.length
      ? { ok: false, text: `${found ? `Saved volumes for ${found} keywords. ` : ''}${errors[0]}` }
      : { ok: true, text: `Saved volumes for ${found} of ${list.length} keywords. ${label || 'n/a'}.` });
  };

  const showToast = (msg: string) => {
    setKeywordActionToast(msg);
    setTimeout(() => setKeywordActionToast(null), 4000);
  };

  /** Keys of every keyword already tracked for this site. */
  const existingKeys = () => new Set(storage.getKeywords(website.id).map(k => keywordKey(website.id, k.keyword, k.country, k.device)));

  const handleBulkDeleteKeywords = () => {
    const ids = selectedShown.map(k => k.id);
    if (ids.length === 0) return;
    if (!window.confirm(`Remove ${ids.length} selected keyword${ids.length === 1 ? '' : 's'} from tracking? The rank history is deleted too.`)) return;
    storage.bulkDeleteKeywords(website.id, ids);
    setSelectedKeywordIds(new Set());
    refreshList();
    setKeywordActionToast(`Removed ${ids.length} keyword${ids.length === 1 ? '' : 's'} from tracking`);
    setTimeout(() => setKeywordActionToast(null), 3000);
  };

  // Filtered and sorted list
  const filteredKeywords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = keywords.filter(kw => {
      if (statusFilter !== 'all' && kw.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && (kw.category || '') !== categoryFilter) return false;
      if (deviceFilter !== 'all' && (kw.device || 'mobile') !== deviceFilter) return false;
      if (countryFilter !== 'all' && (kw.country || 'IN').toUpperCase() !== countryFilter) return false;
      if (brandFilter === 'branded' && !kw.isBranded) return false;
      if (brandFilter === 'non_branded' && kw.isBranded) return false;
      if (rankTrendFilter !== 'all' && rankMove(kw) !== rankTrendFilter) return false;
      return !q || kw.keyword.toLowerCase().includes(q);
    });
    if (!sort) return list;
    const dir = sort.dir === 'asc' ? 1 : -1;
    // Keywords without a value stay at the end in both directions.
    return list.sort((a, b) => {
      const x = sortValue(a, sort.key), y = sortValue(b, sort.key);
      if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0);
      return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * dir;
    });
  }, [keywords, searchQuery, statusFilter, categoryFilter, deviceFilter, countryFilter, brandFilter, rankTrendFilter, sort]);
  useEffect(() => setCurrentPage(1), [searchQuery, categoryFilter, deviceFilter, countryFilter, brandFilter, rankTrendFilter, sort]);
  const totalPages = Math.ceil(filteredKeywords.length / PAGE_SIZE) || 1;
  const page = Math.min(currentPage, totalPages);
  const pageKeywords = filteredKeywords.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  /** Bulk actions only touch keywords in the current results, never ones a filter hides. */
  const selectedShown = selectedKeywordIds.size ? filteredKeywords.filter(k => selectedKeywordIds.has(k.id)) : [];
  const pickSort = (key: SortKey) => setSort(s => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'keyword' || key === 'rank' ? 'asc' : 'desc' }));

  const exportCsv = () =>
    downloadCsvRows(
      `keywords-${website.domain}-${today()}.csv`,
      ['Keyword', 'Rank', 'Previous rank', 'Best rank', 'Movement', 'Rank source', 'Ranking page', 'Target page', 'Category', 'Priority', 'Intent', 'Brand', 'Country', 'Device', 'Monthly searches', 'Last checked'],
      filteredKeywords.map(k => [k.keyword, k.currentRank, k.previousRank, k.bestRank, MOVE_LABEL[rankMove(k)], !k.lastTrackedAt ? '' : k.rankSource === 'live' ? 'Live check' : 'Search Console estimate', k.rankedUrl, k.targetUrl, k.category, k.priority, k.intent, k.isBranded ? 'yes' : 'no', k.country, k.device, k.volume?.value ?? null, k.lastTrackedAt?.slice(0, 10)])
    );

  // Metrics, and the values in use for the filters and the form
  const { activeKeywords, top3, top10, moves, categories, countries } = useMemo(() => {
    const active = keywords.filter(k => k.status === 'active');
    const m = { improved: 0, declined: 0, stable: 0, new: 0, unranked: 0 };
    let a = 0, b = 0;
    for (const k of active) {
      m[rankMove(k)]++;
      if (k.currentRank && k.currentRank <= 3) a++;
      if (k.currentRank && k.currentRank <= 10) b++;
    }
    const names = (v: string[]) => Array.from(new Set(v.filter(Boolean))).sort((x, y) => x.localeCompare(y));
    return { activeKeywords: active, top3: a, top10: b, moves: m, categories: names(keywords.map(k => k.category)), countries: names(keywords.map(k => (k.country || 'IN').toUpperCase())) };
  }, [keywords]);
  const formCategories = Array.from(new Set(['Commercial', 'Informational', 'Comparison', 'Brand', ...categories]));

  /** The market most keywords are tracked in, else the project's country. */
  const market = useMemo(() => {
    const n = new Map<string, number>();
    for (const k of keywords) { const key = `${(k.country || 'IN').toUpperCase()}|${k.device || 'mobile'}`; n.set(key, (n.get(key) || 0) + 1); }
    const [country, device] = (Array.from(n).sort((a, b) => b[1] - a[1])[0]?.[0] || `${(website.defaultCountry || 'IN').toUpperCase()}|${website.defaultDevice || 'mobile'}`).split('|');
    return { country, device: device as 'desktop' | 'mobile' };
  }, [keywords]);

  const openGscImport = () => {
    // Read when the dialog opens: the query rows of a project can be a very long list.
    const seen = existingKeys();
    const sum = new Map<string, { query: string; impressions: number }>();
    for (const g of storage.getGscMetrics(website.id)) {
      const k = normKeyword(g.query);
      const x = sum.get(k);
      if (x) x.impressions += g.impressions || 0;
      else sum.set(k, { query: g.query, impressions: g.impressions || 0 });
    }
    setGscIdeas(Array.from(sum.values()).filter(x => x.impressions > 0 && !seen.has(keywordKey(website.id, x.query, market.country, market.device))).sort((a, b) => b.impressions - a.impressions).slice(0, 30));
    setShowGscImportModal(true);
  };

  /** Open the form for a new keyword, or to change a tracked one. */
  const openForm = (kw: Keyword | null) => {
    setEditing(kw);
    setNewKeyword(kw?.keyword || '');
    setNewTargetUrl(kw?.targetUrl || '');
    setNewPriority(kw?.priority || 'medium');
    setNewCategory(kw?.category || 'Commercial');
    setNewIntent(kw?.intent || 'commercial');
    setNewTags((kw?.tags || []).join(', '));
    setNewCountry((kw?.country || market.country).toUpperCase());
    setNewDevice(kw?.device || market.device);
    setAddError('');
    setShowAddModal(true);
  };
  const marketChanged = !!editing && keywordKey(website.id, '', editing.country, editing.device) !== keywordKey(website.id, '', newCountry, newDevice);

  // Single Add Handler
  const handleAddKeyword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyword.trim()) return;
    const ownKey = editing ? keywordKey(website.id, editing.keyword, editing.country, editing.device) : '';
    const key = keywordKey(website.id, newKeyword, newCountry, newDevice);
    if (key !== ownKey && existingKeys().has(key)) {
      setAddError(`"${newKeyword.trim()}" is already tracked for ${newCountry} · ${newDevice}.`);
      return;
    }
    const target = normalizeKeywordTarget(newTargetUrl, website.domain);
    if (target.error) {
      setAddError(target.error);
      return;
    }
    setAddError('');

    const isBranded = (website.brandTerms || []).some(b => newKeyword.toLowerCase().includes(b.toLowerCase()));

    const tags = newTags.split(',').map(t => t.trim()).filter(Boolean);
    if (editing) {
      const now = storage.getKeywords(website.id).find(k => k.id === editing.id);
      if (!now) {
        setAddError('This keyword was deleted in the meantime.');
        return;
      }
      const next: Keyword = { ...now, targetUrl: target.url, priority: newPriority, category: newCategory, intent: newIntent, tags, country: newCountry, device: newDevice };
      if (marketChanged) {
        // Ranks and volume belong to the old market, so the keyword starts again with an empty history.
        storage.deleteKeyword(now.id);
        Object.assign(next, { id: `kw-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`, currentRank: null, previousRank: null, bestRank: null, rankedUrl: undefined, rankSource: undefined, rankScope: undefined, serpFeatures: undefined, volume: undefined, lastTrackedAt: null, createdAt: new Date().toISOString() });
      }
      storage.saveKeyword(next);
      setShowAddModal(false);
      refreshList();
      showToast(`Saved "${next.keyword}".`);
      return;
    }

    const kw: Keyword = {
      id: `kw-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      keyword: newKeyword.trim().replace(/\s+/g, ' '),
      targetUrl: target.url,
      priority: newPriority,
      category: newCategory,
      intent: newIntent,
      tags,
      country: newCountry,
      language: 'en',
      device: newDevice,
      status: 'active',
      isBranded,
      currentRank: null,
      previousRank: null,
      bestRank: null,
      lastTrackedAt: null,
      createdAt: new Date().toISOString()
    };

    storage.saveKeyword(kw);
    setShowAddModal(false);
    refreshList();
  };

  // CSV Import Handler
  const handleCsvImport = (e: React.FormEvent) => {
    e.preventDefault();
    const rows = parseCsv(csvText);
    if (rows.length && HEADER_FIRST_CELLS.has(normKeyword(rows[0][0] || ''))) rows.shift();

    const seen = existingKeys();
    const country = csvDefaultCountry || 'IN';
    const device = csvDefaultDevice || 'mobile';
    let added = 0;
    let skipped = 0;
    let otherSite = 0;

    rows.forEach((parts, idx) => {
      const kwText = (parts[0] || '').replace(/\s+/g, ' ').trim();
      if (!kwText) return;
      const key = keywordKey(website.id, kwText, country, device);
      if (seen.has(key)) {
        skipped++;
        return;
      }
      seen.add(key);

      const target = normalizeKeywordTarget(parts[1] || '', website.domain);
      if (target.error) otherSite++;
      const targetUrl = target.url;
      const cat = parts[2] || 'Commercial';
      const isBranded = (website.brandTerms || []).some(b => kwText.toLowerCase().includes(b.toLowerCase()));

      const kw: Keyword = {
        id: `kw-csv-${Date.now()}-${idx}-${Math.random().toString(36).substr(2, 6)}`,
        websiteId: website.id,
        keyword: kwText,
        targetUrl,
        priority: 'medium',
        category: cat,
        intent: 'informational',
        tags: ['csv-import'],
        country,
        language: 'en',
        device,
        status: 'active',
        isBranded,
        currentRank: null,
        previousRank: null,
        bestRank: null,
        lastTrackedAt: null,
        createdAt: new Date().toISOString()
      };

      storage.saveKeyword(kw);
      added++;
    });

    if (added === 0 && skipped === 0) {
      setCsvError('No keywords found. Put one keyword per line (keyword, target_url, category).');
      return;
    }
    setCsvError('');
    setCsvText('');
    setShowCsvModal(false);
    refreshList();
    showToast(`Imported ${added} keyword${added === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}` : ''}.${otherSite ? ` ${otherSite} target page${otherSite === 1 ? ' is' : 's are'} not on ${website.domain} and ${otherSite === 1 ? 'was' : 'were'} left empty.` : ''}`);
  };

  // Quick import from GSC query
  const handleImportGscQuery = (query: string) => {
    if (existingKeys().has(keywordKey(website.id, query, market.country, market.device))) {
      showToast(`"${query}" is already tracked (${market.country} · ${market.device}); skipped.`);
      return;
    }
    const isBranded = (website.brandTerms || []).some(b => query.toLowerCase().includes(b.toLowerCase()));
    const kw: Keyword = {
      id: `kw-gsc-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      keyword: query.trim().replace(/\s+/g, ' '),
      targetUrl: '',
      priority: 'high',
      category: isBranded ? 'Brand' : 'Commercial',
      intent: isBranded ? 'navigational' : 'commercial',
      tags: ['gsc-import'],
      country: market.country,
      language: 'en',
      device: market.device,
      status: 'active',
      isBranded,
      currentRank: null,
      previousRank: null,
      bestRank: null,
      lastTrackedAt: null,
      createdAt: new Date().toISOString()
    };

    storage.saveKeyword(kw);
    refreshList();
  };

  // Run Provider-Agnostic SERP Rank Check (Serper, SerpApi, Bright Data, DataForSEO, Custom, or Built-in)
  const settings = storage.getGlobalSettings();
  const serpProvider = settings.serpProvider || (settings.brightDataApiToken ? 'brightdata' : 'built_in');
  const providerNames: Record<string, string> = {
    built_in: 'Built-in engine (Search Console estimate)',
    serper: 'Serper.dev + built-in engine',
    serpapi: 'SerpApi + built-in engine',
    brightdata: 'Bright Data + built-in engine',
    dataforseo: 'DataForSEO + built-in engine',
    custom: 'Built-in engine (Search Console estimate)'
  };
  const activeProviderName = providerNames[serpProvider] || 'Built-in engine';

  const [rankCheckMessage, setRankCheckMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const handleRunRankCheck = async () => {
    setIsTracking(true);
    setTrackingProgress(0);
    setRankCheckMessage(null);
    const res = await checkKeywordRanks(website, storage.getKeywords(website.id), (d, t) => setTrackingProgress(Math.round((d / Math.max(1, t)) * 100)));
    setIsTracking(false);
    setRankCheckMessage(
      res.errors.length
        ? { ok: res.checked > 0, text: (res.checked ? `Checked ${res.checked} keywords. ` : '') + res.errors[0] }
        : { ok: true, text: `Checked ${res.checked} keywords with ${activeProviderName}: ${res.ranked} ranking in the results.` }
    );
    refreshList();
  };

  const handleDeleteKeyword = (id: string) => {
    const kw = keywords.find(k => k.id === id);
    if (!window.confirm(`Stop tracking "${kw?.keyword || 'this keyword'}"? Its rank history will be deleted too.`)) return;
    storage.deleteKeyword(id);
    setSelectedKeywordIds(prev => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    refreshList();
  };

  const getCountryName = (code?: string) => {
    if (!code) return 'India (IN)';
    const found = ALL_COUNTRIES.find(c => c.code.toLowerCase() === code.toLowerCase());
    return found ? `${found.name} (${found.code})` : code;
  };

  const sortTh = (key: SortKey, label: string, cls = '', title?: string) => (
    <th className={`${th} ${cls}`} title={title} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => pickSort(key)} className="inline-flex items-center gap-1 uppercase font-bold hover:text-slate-900">
        {label}<span aria-hidden="true" className={sort?.key === key ? 'text-[#101ec5]' : 'text-slate-300'}>{sort?.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );

  return (
    <div className="space-y-6">
      
      {/* Full Width Header with Action Controls Below */}
      <div className="space-y-3">
        <div className="w-full">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <KeyRound className="w-5 h-5 text-blue-600" />
              Keyword Tracking
            </h1>
            <span className="whitespace-nowrap shrink-0 px-2.5 py-0.5 bg-slate-100 border border-slate-200 text-slate-700 rounded-full text-xs font-medium flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
              Provider: {activeProviderName}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Track organic SERP ranks with keyword-specific country geo-targets and device simulation (Mobile / Desktop) using any SERP API provider or built-in engine.
          </p>
        </div>

        {/* Action Buttons Row directly below Description */}
        {(canSync || canEdit) ? (
        <div className="flex items-center gap-2 flex-wrap pt-1">
          {canSync && (
          <button
            onClick={handleRunRankCheck}
            disabled={isTracking || keywords.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs transition-all"
            title={`Execute on-demand SERP check via ${activeProviderName}`}
          >
            <Play className={`w-3.5 h-3.5 ${isTracking ? 'animate-spin' : ''}`} />
            <span>{isTracking ? `Checking SERP (${trackingProgress}%)...` : 'Run SERP Check'}</span>
          </button>
          )}

          {canEdit && (
          <>
          <button
            onClick={openGscImport}
            className="flex items-center gap-1.5 px-4 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-xl text-xs font-bold shadow-xs transition-all"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            <span>Import GSC</span>
          </button>

          <button
            onClick={() => {
              setCsvError('');
              setCsvDefaultCountry(market.country);
              setCsvDefaultDevice(market.device);
              setShowCsvModal(true);
            }}
            className="flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold shadow-xs transition-all"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
            <span>CSV Import</span>
          </button>

          {volumeConnected && (
          <button
            onClick={handleGetVolumes}
            disabled={!!volBusy || keywords.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold shadow-xs transition-all disabled:opacity-50"
            title={`Monthly search volume for every tracked keyword. ${integ?.volumeLabel || ''}`}
          >
            <BarChart3 className={`w-3.5 h-3.5 text-[#101ec5] ${volBusy ? 'animate-pulse' : ''}`} />
            <span>{volBusy ? `Getting volumes (${volBusy})...` : 'Get volumes'}</span>
          </button>
          )}

          <button
            onClick={() => openForm(null)}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Keyword</span>
          </button>
          </>
          )}
        </div>
        ) : (
          <p className="text-[12px] text-slate-500">View only: your access level cannot change keywords.</p>
        )}
        {canEdit && integ && !volumeConnected && <p className="text-[12px] text-slate-500">Search volume: {NOT_CONNECTED_HINT}.</p>}
        {volMsg && <p role="status" className={`text-[12px] font-semibold break-words ${volMsg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{volMsg.text}</p>}
      </div>

      {rankCheckMessage && (
        <div className={`p-3 rounded-xl border text-xs font-medium ${rankCheckMessage.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {rankCheckMessage.text}
        </div>
      )}

      {/* Multi-Color Metric Cards (Clickable to Filter) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div
          onClick={() => setRankTrendFilter('all')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            rankTrendFilter === 'all'
              ? 'bg-blue-100/70 border-blue-400 ring-2 ring-blue-400'
              : 'bg-blue-50/60 border-blue-200 hover:bg-blue-100/50'
          }`}
        >
          <div className="text-xs text-blue-800 font-bold uppercase tracking-wider">Total Tracked</div>
          <div className="text-2xl font-extrabold text-blue-950 mt-1">{activeKeywords.length}</div>
          <div className="text-xs text-blue-700/80 mt-0.5 font-medium">All active keywords</div>
        </div>

        <div className="p-4 bg-purple-50/60 border border-purple-200 rounded-2xl shadow-xs">
          <div className="text-xs text-purple-800 font-bold uppercase tracking-wider">Top Rankings</div>
          <div className="text-2xl font-extrabold text-purple-950 mt-1">
            {top3} <span className="text-xs font-bold">in top 3</span>
          </div>
          <div className="text-xs text-purple-700/80 mt-0.5 font-medium">{top10} in top 10</div>
        </div>

        <div
          onClick={() => setRankTrendFilter(rankTrendFilter === 'improved' ? 'all' : 'improved')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            rankTrendFilter === 'improved'
              ? 'bg-emerald-100/80 border-emerald-500 ring-2 ring-emerald-400'
              : 'bg-emerald-50/60 border-emerald-200 hover:bg-emerald-100/50'
          }`}
        >
          <div className="text-xs text-emerald-800 font-bold uppercase tracking-wider flex items-center justify-between flex-wrap gap-x-2 gap-y-1">
            <span className="whitespace-nowrap">Improved (↑)</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded bg-emerald-200 text-emerald-900 font-bold">Gains</span>
          </div>
          <div className="text-2xl font-extrabold text-emerald-900 mt-1">{moves.improved}</div>
          <div className="text-xs text-emerald-700 mt-0.5 font-semibold">Ranking higher than before</div>
        </div>

        <div
          onClick={() => setRankTrendFilter(rankTrendFilter === 'declined' ? 'all' : 'declined')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            rankTrendFilter === 'declined'
              ? 'bg-rose-100/80 border-rose-500 ring-2 ring-rose-400'
              : 'bg-rose-50/60 border-rose-200 hover:bg-rose-100/50'
          }`}
        >
          <div className="text-xs text-rose-800 font-bold uppercase tracking-wider flex items-center justify-between flex-wrap gap-x-2 gap-y-1">
            <span className="whitespace-nowrap">Declined (↓)</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded bg-rose-200 text-rose-900 font-bold">Drops</span>
          </div>
          <div className="text-2xl font-extrabold text-rose-900 mt-1">{moves.declined}</div>
          <div className="text-xs text-rose-700 mt-0.5 font-semibold">Fell, or no longer ranking</div>
        </div>

        <div
          onClick={() => setRankTrendFilter(rankTrendFilter === 'stable' ? 'all' : 'stable')}
          className={`col-span-2 sm:col-span-1 p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            rankTrendFilter === 'stable'
              ? 'bg-cyan-100/80 border-cyan-500 ring-2 ring-cyan-400'
              : 'bg-cyan-50/60 border-cyan-200 hover:bg-cyan-100/50'
          }`}
        >
          <div className="text-xs text-cyan-800 font-bold uppercase tracking-wider flex items-center justify-between flex-wrap gap-x-2 gap-y-1">
            <span className="whitespace-nowrap">Stable (=)</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded bg-cyan-200 text-cyan-900 font-bold">Neutral</span>
          </div>
          <div className="text-2xl font-extrabold text-cyan-950 mt-1">{moves.stable}</div>
          <div className="text-xs text-cyan-700 mt-0.5 font-semibold">Position unchanged</div>
        </div>
      </div>

      {/* Filters Bar with Rank Movement Filter */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3">
        {/* Multi-Colored Rank Movement Pills */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <CapsuleTabs
              label="Rank Trend:"
              value={rankTrendFilter}
              onChange={setRankTrendFilter}
              tabs={[
                { id: 'all', label: 'All Keywords', count: activeKeywords.length },
                { id: 'improved', label: 'Improved', dotClassName: 'bg-emerald-500', count: moves.improved },
                { id: 'declined', label: 'Declined', dotClassName: 'bg-rose-500', count: moves.declined },
                { id: 'stable', label: 'Stable', dotClassName: 'bg-cyan-500', count: moves.stable },
                { id: 'new', label: 'First rank', dotClassName: 'bg-[#101ec5]', count: moves.new, title: 'Ranked for the first time, so there is no earlier position to compare' }
              ]}
            />
          </div>

          <div className="text-xs font-bold text-slate-500">
            Showing <span className="text-slate-900">{filteredKeywords.length}</span> results
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-3">
          <div className="relative col-span-2 lg:col-span-4 xl:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search tracked keywords..."
              aria-label="Search tracked keywords"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>
          <select value={deviceFilter} onChange={e => setDeviceFilter(e.target.value)} aria-label="Device" className={FILTER_SELECT}>
            <option value="all">All Devices</option>
            <option value="mobile">Mobile</option>
            <option value="desktop">Desktop</option>
          </select>
          <select value={countryFilter} onChange={e => setCountryFilter(e.target.value)} aria-label="Country" className={FILTER_SELECT}>
            <option value="all">All Countries</option>
            {countries.map(c => <option key={c} value={c}>{getCountryName(c)}</option>)}
          </select>
          <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} aria-label="Category" className={FILTER_SELECT}>
            <option value="all">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={brandFilter} onChange={e => setBrandFilter(e.target.value)} aria-label="Brand or non-brand" className={FILTER_SELECT}>
            <option value="all">Brand & Other</option>
            <option value="non_branded">Non-Brand</option>
            <option value="branded">Brand Phrases</option>
          </select>
        </div>
      </div>

      {/* Toast Notification */}
      {keywordActionToast && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-xl flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{keywordActionToast}</span>
        </div>
      )}

      {/* Bulk Action Toolbar */}
      {canEdit && selectedShown.length > 0 && (
        <div className="flex flex-wrap gap-2 items-center justify-between p-3.5 bg-blue-50 border border-blue-200 rounded-2xl shadow-xs text-xs">
          <div className="flex items-center gap-2 text-blue-900 font-bold">
            <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-md bg-blue-600 text-white font-mono text-[12px]">
              {selectedShown.length}
            </span>
            <span>keyword{selectedShown.length > 1 ? 's' : ''} selected</span>
            {selectedShown.length < filteredKeywords.length && pageKeywords.every(k => selectedKeywordIds.has(k.id)) && (
              <button type="button" onClick={() => setSelectedKeywordIds(new Set(filteredKeywords.map(k => k.id)))} className="whitespace-nowrap underline font-semibold">Select all {filteredKeywords.length} results</button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSelectedKeywordIds(new Set())}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl text-slate-700 font-semibold transition-colors"
            >
              Clear Selection
            </button>
            <button
              onClick={handleBulkDeleteKeywords}
              className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs transition-all"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="whitespace-nowrap">Delete Selected ({selectedShown.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Keywords Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        {filteredKeywords.length === 0 ? (
          <div className="px-4 py-12 text-center text-slate-400">
            <KeyRound className="w-10 h-10 mx-auto text-slate-300 mb-3" />
            <div className="text-sm font-semibold text-slate-800">{keywords.length ? 'No keyword matches these filters' : 'No keywords tracked yet'}</div>
            {canEdit && !keywords.length && (
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Add keywords manually, import from GSC queries, or upload a CSV file to monitor mobile/desktop SERP ranks.
            </p>
            )}
          </div>
        ) : (
          <>
          <div className="px-4 py-2.5 border-b border-slate-100 text-[12px] text-slate-500 flex items-center justify-between gap-2 flex-wrap">
            <span className="font-mono">{fmt(filteredKeywords.length)} keyword{filteredKeywords.length === 1 ? '' : 's'}</span>
            <span className="flex items-center gap-2">
              <select aria-label="Sort by" value={sort ? `${sort.key}:${sort.dir}` : ''} onChange={e => { const [key, dir] = e.target.value.split(':'); setSort(key ? { key: key as SortKey, dir: dir as 'asc' | 'desc' } : null); }} className="sm:hidden px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-700">
                <option value="">Sort: as added</option>
                <option value="rank:asc">Best rank first</option>
                <option value="rank:desc">Worst rank first</option>
                <option value="change:desc">Biggest gain first</option>
                <option value="change:asc">Biggest drop first</option>
                <option value="keyword:asc">Keyword A to Z</option>
                <option value="keyword:desc">Keyword Z to A</option>
                <option value="checked:desc">Last checked first</option>
                <option value="checked:asc">Oldest check first</option>
                {showVolume && <option value="volume:desc">Most searches first</option>}
                {showVolume && <option value="volume:asc">Fewest searches first</option>}
              </select>
              <button type="button" onClick={exportCsv} title="Download the keywords listed below as a CSV file" className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700"><Download className="w-3.5 h-3.5" />CSV</button>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  {canEdit && (
                  <th className="w-10 py-2.5 px-3 text-center">
                    <input
                      type="checkbox"
                      checked={pageKeywords.length > 0 && pageKeywords.every(kw => selectedKeywordIds.has(kw.id))}
                      onChange={() => {
                        const all = pageKeywords.every(kw => selectedKeywordIds.has(kw.id));
                        setSelectedKeywordIds(prev => {
                          const next = new Set(prev);
                          pageKeywords.forEach(kw => (all ? next.delete(kw.id) : next.add(kw.id)));
                          return next;
                        });
                      }}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      aria-label="Select all keywords on this page of results"
                    />
                  </th>
                  )}
                  {sortTh('keyword', 'Keyword')}
                  {sortTh('rank', 'Rank', 'text-right', 'Current Google position and best position')}
                  {sortTh('change', 'Change', 'text-right hidden sm:table-cell', 'Positions gained or lost since the check before')}
                  {showVolume && sortTh('volume', 'Volume', 'text-right hidden sm:table-cell', integ?.volumeLabel || 'Monthly searches')}
                  <th className={th + ' hidden md:table-cell'}>Market</th>
                  {sortTh('checked', 'Last checked', 'text-right hidden lg:table-cell')}
                  <th className={th + ' sm:w-28'}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {pageKeywords.map(kw => {
                  const move = rankMove(kw);
                  const delta = kw.previousRank && kw.currentRank ? Math.abs(kw.previousRank - kw.currentRank) : 0;
                  const change =
                    move === 'improved' ? <span className="font-semibold text-emerald-700">▲{delta}</span>
                    : move === 'declined' ? <span className="font-semibold text-rose-700">{kw.currentRank ? `▼${delta}` : `▼ was #${kw.previousRank}`}</span>
                    : move === 'new' ? <span className="font-semibold text-[#101ec5]">new</span>
                    : null;

                  return (
                    <tr key={kw.id} onClick={() => setSelectedKeywordForResearch(kw)} className={`hover:bg-blue-50/40 transition-colors cursor-pointer ${selectedKeywordIds.has(kw.id) ? 'bg-blue-50/60' : ''}`}>
                      {canEdit && (
                      <td className="w-10 py-2.5 px-3 text-center" onClick={e => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedKeywordIds.has(kw.id)}
                          onChange={() => handleToggleSelectKeyword(kw.id)}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          aria-label={`Select ${kw.keyword}`}
                        />
                      </td>
                      )}
                      <td className={td + ' max-w-0 w-full'}>
                        <div className="font-semibold text-slate-900 break-words sm:truncate" title={kw.keyword}>{kw.keyword}</div>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-0.5 min-w-0 text-[11px] text-slate-500">
                          {kw.isBranded && <span className="whitespace-nowrap shrink-0 px-1.5 rounded bg-purple-100 text-purple-800 border border-purple-200 font-bold">Brand</span>}
                          {(kw.priority === 'critical' || kw.priority === 'high') && (
                            <span className={`whitespace-nowrap shrink-0 px-1.5 rounded capitalize font-semibold border ${kw.priority === 'critical' ? 'bg-rose-100 text-rose-800 border-rose-200' : 'bg-amber-100 text-amber-800 border-amber-200'}`}>{kw.priority}</span>
                          )}
                          <span className="shrink-0">{kw.category}</span>
                          <span className={`min-w-0 max-w-full truncate ${keywordPageUrl(kw) ? 'font-mono' : 'italic'}`} title={kw.rankedUrl ? `Ranking page: ${kw.rankedUrl}` : kw.targetUrl ? `Target page: ${kw.targetUrl}` : `Any page on ${website.domain}`}>{keywordPageLabel(kw)}</span>
                          {rankingOtherPage(kw) && <span className="whitespace-nowrap shrink-0 px-1.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold" title={`Target page: ${kw.targetUrl}`}>not target page</span>}
                          {showVolume && kw.volume && <span className="sm:hidden whitespace-nowrap shrink-0 font-semibold text-slate-600" title={kw.volume.label}>{fmtVolume(kw.volume.value)}/mo</span>}
                        </div>
                      </td>
                      <td className={td}>
                        {kw.currentRank ? (
                          <div className="text-right whitespace-nowrap leading-tight">
                            <div className="flex items-center justify-end gap-1">
                              <RankSourceBadge source={kw.rankSource} scope={kw.rankScope} asOf={kw.lastTrackedAt} />
                              <span className={`font-mono font-extrabold text-sm ${kw.currentRank <= 3 ? 'text-emerald-700' : kw.currentRank <= 10 ? 'text-blue-700' : 'text-slate-800'}`}>#{kw.currentRank}</span>
                            </div>
                            <div className="text-[11px] font-mono mt-0.5">
                              {change && <span className="sm:hidden">{change} </span>}
                              <span className="text-slate-400">{kw.bestRank ? `best #${kw.bestRank}` : ''}</span>
                            </div>
                          </div>
                        ) : (
                          <div className="text-right text-[12px] text-slate-400 whitespace-nowrap" title={kw.rankSource === 'estimate' ? `No Search Console impressions for ${kw.rankScope || 'this keyword'} in the last 28 days` : undefined}>
                            {!kw.lastTrackedAt ? 'Not checked yet' : kw.rankSource === 'estimate' ? 'No GSC data' : 'Not in top 100'}
                            {change && <div className="sm:hidden text-[11px] font-mono mt-0.5">{change}</div>}
                          </div>
                        )}
                      </td>
                      <td className={td + ' hidden sm:table-cell text-right font-mono whitespace-nowrap'}>{change || <span className="text-slate-400">{move === 'stable' ? '=' : 'n/a'}</span>}</td>
                      {showVolume && (
                        <td className={td + ' hidden sm:table-cell text-right whitespace-nowrap'} title={kw.volume ? `${kw.volume.label}. ${kw.volume.country}, ${kw.volume.language}, ${dayLabel(kw.volume.fetchedAt)}` : 'n/a: press Get volumes'}>
                          <span className={`font-mono text-xs ${kw.volume && kw.volume.value !== null ? 'font-bold text-slate-800' : 'text-slate-400'}`}>{fmtVolume(kw.volume?.value)}</span>
                        </td>
                      )}
                      <td className={td + ' hidden md:table-cell whitespace-nowrap'}>
                        <span className="inline-flex items-center gap-1 text-[12px] text-slate-600" title={`${kw.device === 'desktop' ? 'Desktop' : 'Mobile'} · ${getCountryName(kw.country)}`}>
                          {kw.device === 'desktop' ? <Monitor className="w-3.5 h-3.5 text-slate-400" /> : <Smartphone className="w-3.5 h-3.5 text-slate-400" />}
                          <span className="font-bold uppercase">{kw.country || 'IN'}</span>
                        </span>
                      </td>
                      <td className={td + ' hidden lg:table-cell text-right whitespace-nowrap text-slate-600'}>{dayLabel(kw.lastTrackedAt)}</td>
                      <td className={td + ' text-right whitespace-nowrap'} onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => setSelectedKeywordForResearch(kw)}
                          className="hidden sm:inline-block p-1.5 rounded-lg text-blue-700 bg-blue-50 hover:bg-blue-600 hover:text-white transition"
                          title="Research & plan"
                          aria-label="Research and plan"
                        >
                          <BarChart3 className="w-4 h-4" />
                        </button>
                        {canEdit && (
                        <button onClick={() => openForm(kw)} className="p-1.5 sm:ml-1 rounded-lg text-slate-500 hover:text-[#101ec5] hover:bg-blue-50 transition" title="Edit keyword" aria-label={`Edit ${kw.keyword}`}>
                          <Edit2 className="w-4 h-4" />
                        </button>
                        )}
                        {canEdit && (
                        <button
                          onClick={() => handleDeleteKeyword(kw.id)}
                          className="hidden sm:inline-block p-1.5 ml-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                          title="Delete keyword"
                          aria-label="Delete keyword"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
              <span>Showing <b className="text-slate-900">{fmt((page - 1) * PAGE_SIZE + 1)}</b> to <b className="text-slate-900">{fmt(Math.min(page * PAGE_SIZE, filteredKeywords.length))}</b> of <b className="text-slate-900">{fmt(filteredKeywords.length)}</b> keywords</span>
              <span className="flex items-center gap-2">
                <button type="button" onClick={() => setCurrentPage(page - 1)} disabled={page === 1} className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 border border-slate-300 rounded-xl text-slate-700 font-semibold">Previous</button>
                <span className="whitespace-nowrap shrink-0 px-3 py-1 bg-white border border-slate-300 rounded-lg text-[#101ec5] font-mono font-bold">Page {page} of {totalPages}</span>
                <button type="button" onClick={() => setCurrentPage(page + 1)} disabled={page === totalPages} className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 border border-slate-300 rounded-xl text-slate-700 font-semibold">Next</button>
              </span>
            </div>
          )}
          </>
        )}
      </div>

      {/* Add / edit keyword */}
      {canEdit && showAddModal && (
        <Modal
          onClose={() => setShowAddModal(false)}
          labelledBy={addTitleId}
          className="bg-white border border-slate-200 rounded-2xl max-w-lg shadow-2xl text-slate-800"
          bodyClassName="p-4 sm:p-6 space-y-4"
          closeButtonClassName="top-2.5 right-2.5 sm:top-4 sm:right-4"
        >
            <h3 id={addTitleId} className="pr-10 text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600" />
              {editing ? 'Edit Keyword' : 'Add Keyword to Track'}
            </h3>

            <form onSubmit={handleAddKeyword} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Target Keyword</label>
                <input
                  type="text"
                  placeholder="e.g. enterprise project management software"
                  aria-label="Keyword"
                  readOnly={!!editing}
                  value={newKeyword}
                  onChange={e => {
                    setNewKeyword(e.target.value);
                    setAddError('');
                  }}
                  data-autofocus
                  aria-invalid={!!addError}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="kw-target-url" className="block text-slate-700 font-semibold mb-1">Target page <span className="font-normal text-slate-500">(optional)</span></label>
                <input
                  id="kw-target-url"
                  type="text"
                  inputMode="url"
                  value={newTargetUrl}
                  onChange={e => { setNewTargetUrl(e.target.value); setAddError(''); }}
                  placeholder={`Any page on ${website.domain}`}
                  aria-describedby="kw-target-help"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none font-mono text-[12px]"
                />
                <p id="kw-target-help" className="mt-1 text-[12px] text-slate-500">Leave empty to track whichever page of {website.domain} ranks. If you set a page, rankings still count any page of the site and the list shows when a different page ranks.</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Country</label>
                  <select
                    value={newCountry}
                    onChange={e => {
                      setNewCountry(e.target.value);
                      setAddError('');
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 focus:border-blue-500 focus:outline-none"
                  >
                    {ALL_COUNTRIES.map(c => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Device</label>
                  <select
                    value={newDevice}
                    onChange={e => {
                      setNewDevice(e.target.value as any);
                      setAddError('');
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="mobile">Mobile</option>
                    <option value="desktop">Desktop</option>
                  </select>
                </div>
              </div>

              {marketChanged && <p className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[12px] text-amber-900">Positions differ per country and device. Saving deletes the rank history of this keyword and starts a new one.</p>}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Priority</label>
                  <select
                    value={newPriority}
                    onChange={e => setNewPriority(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Category</label>
                  <select
                    value={newCategory}
                    onChange={e => setNewCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800"
                  >
                    {formCategories.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>

                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-slate-700 font-semibold mb-1">Intent</label>
                  <select
                    value={newIntent}
                    onChange={e => setNewIntent(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800"
                  >
                    <option value="commercial">Commercial</option>
                    <option value="transactional">Transactional</option>
                    <option value="informational">Informational</option>
                    <option value="navigational">Navigational</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Tags (Comma Separated)</label>
                <input
                  type="text"
                  placeholder="core-product, q3-push, high-acv"
                  value={newTags}
                  onChange={e => setNewTags(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:border-blue-500 focus:outline-none"
                />
              </div>

              {addError && (
                <p role="alert" className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 font-semibold">{addError}</p>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold shadow-sm transition-all"
                >
                  {editing ? 'Save Changes' : 'Save Keyword'}
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* CSV Import Modal */}
      {showCsvModal && (
        <Modal
          onClose={() => setShowCsvModal(false)}
          labelledBy={csvTitleId}
          className="bg-white border border-slate-200 rounded-2xl max-w-lg shadow-2xl text-slate-800"
          bodyClassName="p-4 sm:p-6 space-y-4"
          closeButtonClassName="top-2.5 right-2.5 sm:top-4 sm:right-4"
        >
            <h3 id={csvTitleId} className="pr-10 text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-blue-600" />
              Bulk CSV Keyword Import
            </h3>
            <p className="text-xs text-slate-500">
              Paste rows in format: <code className="text-blue-600 font-mono font-bold bg-blue-50 px-1 py-0.5 rounded">keyword, target_url (optional), category</code>.
              A header row is skipped; wrap values containing commas in double quotes. Keywords already tracked for the chosen country and device are skipped.
            </p>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Default Country</label>
                <select
                  value={csvDefaultCountry}
                  onChange={e => setCsvDefaultCountry(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800"
                >
                  {ALL_COUNTRIES.map(c => (
                    <option key={c.code} value={c.code}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Default Device</label>
                <select
                  value={csvDefaultDevice}
                  onChange={e => setCsvDefaultDevice(e.target.value as any)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-800"
                >
                  <option value="mobile">Mobile</option>
                  <option value="desktop">Desktop</option>
                </select>
              </div>
            </div>

            <form onSubmit={handleCsvImport} className="space-y-3">
              <textarea
                value={csvText}
                onChange={e => {
                  setCsvText(e.target.value);
                  setCsvError('');
                }}
                aria-label="CSV rows"
                aria-invalid={!!csvError}
                placeholder={`best task management tools, https://${website.domain}/features/tasks, Commercial\nhow to organize agile sprints, https://${website.domain}/blog/sprints, Informational`}
                rows={6}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                required
              />

              {csvError && (
                <p role="alert" className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-semibold">{csvError}</p>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowCsvModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all"
                >
                  Import Keywords
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* GSC Query Importer Modal */}
      {showGscImportModal && (
        <Modal
          onClose={() => setShowGscImportModal(false)}
          labelledBy={gscTitleId}
          className="bg-white border border-slate-200 rounded-2xl max-w-lg shadow-2xl text-slate-800"
          bodyClassName="p-4 sm:p-6 space-y-4"
          closeButtonClassName="top-2.5 right-2.5 sm:top-4 sm:right-4"
        >
            <div className="flex items-center justify-between pr-10">
              <h3 id={gscTitleId} className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                Import High-Impression Search Console Queries
              </h3>
            </div>

            <p className="text-xs text-slate-500">
              Queries with the most impressions that you do not track yet. Added keywords are checked for {getCountryName(market.country)}, {market.device}.
            </p>

            <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
              {gscIdeas.length === 0 && (
                <p className="p-6 text-center text-xs text-slate-500">
                  {storage.getGscMetrics(website.id).length ? 'Every query with impressions is already tracked for this market.' : 'No Search Console queries yet. Link Search Console under Connections and sync, then come back.'}
                </p>
              )}
              {gscIdeas.map(({ query, impressions }) => {
                const isTracked = keywords.some(k => keywordKey(website.id, k.keyword, k.country, k.device) === keywordKey(website.id, query, market.country, market.device));
                return (
                  <div
                    key={query}
                    className="p-3 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl flex items-center justify-between gap-3 text-xs transition-all"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-800 break-words">{query}</span>
                      <span className="block text-[11px] text-slate-500">{fmt(impressions)} impressions</span>
                    </span>
                    {isTracked ? (
                      <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] text-blue-600 font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200">✓ Tracked</span>
                    ) : (
                      <button
                        onClick={() => handleImportGscQuery(query)}
                        className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[12px] font-bold shrink-0 shadow-xs transition-all"
                      >
                        + Track
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
        </Modal>
      )}

      {/* Keyword Research & Rank Drop Analysis Modal */}
      {selectedKeywordForResearch && (
        <KeywordResearchModal
          keyword={selectedKeywordForResearch}
          website={website}
          onClose={() => setSelectedKeywordForResearch(null)}
          onActivityCreated={() => {
            onRefresh();
            refreshList();
          }}
        />
      )}

    </div>
  );
};
