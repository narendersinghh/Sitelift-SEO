import { SeoChannelsSettings } from './settings/SeoChannelsSettings';
import React, { useState, useEffect } from 'react';
import { Modal } from './ui/Modal';
import { ModulesSettings } from './settings/ModulesSettings';
import { IntegrationsSettings } from './settings/IntegrationsSettings';
import {
  Settings,
  Shield,
  Key,
  Database,
  CheckCircle2,
  Copy,
  Clock,
  Trash2,
  RefreshCw,
  Sliders,
  Sparkles,
  Bot,
  Eye,
  EyeOff,
  Cpu,
  Info,
  ShieldCheck,
  Radio,
  Globe,
  Upload,
  Download,
  AlertCircle,
  ExternalLink,
  Lock,
  UserPlus,
  Users,
  HardDrive,
  Calendar,
  Check,
  FileCode,
  Layers,
  BookOpen,
  X,
  Play,
  Zap,
  Building2,
  Blocks,
  Plug
} from 'lucide-react';
import { AppSettings, AiSettings, SerpProvider, CompanyProfile } from '../types';
import { googleRetentionDays, storage } from '../services/storage';
import { api } from '../services/api';
import { aiService, defaultAiModel } from '../services/aiService';
import { triggerAutomatedRun, getAutomationStatus } from '../services/automationRunner';
import { GoogleConnectionPanel } from './GoogleConnectionPanel';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { CompanyProfileSettings } from './reports/CompanyProfileSettings';
import { ActivityRetentionSetting } from './logs/ActivityRetentionSetting';
import { can, isFullAdmin } from '../services/permissions';
import { ALL_TIMEZONES } from '../data/geoConstants';

interface SettingsViewProps {
  onRefresh: () => void;
}

type TabType = 'google' | 'integrations' | 'modules' | 'company' | 'ai' | 'automation' | 'retention' | 'maintenance';

/** `#/settings?section=company` (or `ai`, `retention`) opens that tab directly (used by the Reports page). */
const initialSettingsTab = (): TabType => {
  const q = new URLSearchParams((window.location.hash.split('?')[1] || '') as string);
  const s = q.get('section');
  return s === 'company' || s === 'ai' || s === 'retention' || s === 'modules' || s === 'integrations' ? s : 'google';
};

/** Allowed retention window for every data type (days). */
const RETENTION_MIN = 30;
/** Synced Google rows: the last 90 days can always be compared with the 90 days before. */
const RETENTION_MIN_GOOGLE = 200;
const RETENTION_MAX = 1095;
const retentionError = (v: number, min = RETENTION_MIN): string =>
  !Number.isFinite(v) || !Number.isInteger(v) || v < min || v > RETENTION_MAX
    ? `Enter a whole number of days between ${min} and ${RETENTION_MAX}.`
    : '';

/** Unsaved form values, kept in memory (never stored: they can hold keys) while the user looks at another screen. */
let keptForm: { user: string; form: string } | null = null;

export const SettingsView: React.FC<SettingsViewProps> = ({ onRefresh }) => {
  const [activeTab, setActiveTab] = useState<TabType>(initialSettingsTab);
  // Without the settings permission every form here is view only (the API refuses the save too).
  const canSettings = can('settings');
  const fullAdmin = isFullAdmin();
  const canRunAutomation = can('sync');
  const [company, setCompany] = useState<CompanyProfile>(() => storage.getCompanyProfile());
  const [settings, setSettings] = useState<AppSettings>(() => storage.getSettings());
  const [savedMessage, setSavedMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [copiedRedirectUri, setCopiedRedirectUri] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showGoogleSecret, setShowGoogleSecret] = useState(false);
  const [showBrightDataToken, setShowBrightDataToken] = useState(false);

  // Form State - General & System
  const [appName, setAppName] = useState(settings.appName || 'Sitelift');
  const [timezone, setTimezone] = useState(settings.timezone || 'America/New_York');
  const [dateFormat, setDateFormat] = useState(settings.dateFormat || 'YYYY-MM-DD');
  const [defaultReportDay, setDefaultReportDay] = useState(settings.defaultReportDay || 1);

  // SERP Provider State (Provider Agnostic: Built-in, Serper, SerpApi, Bright Data, DataForSEO, Custom)
  const [serpProvider, setSerpProvider] = useState<SerpProvider>(
    settings.serpProvider || (settings.brightDataApiToken ? 'brightdata' : 'built_in')
  );
  const [serpApiKey, setSerpApiKey] = useState(settings.serpApiKey || settings.brightDataApiToken || '');
  const [serpApiEndpoint, setSerpApiEndpoint] = useState(settings.serpApiEndpoint || '');
  const [googleApiKey, setGoogleApiKey] = useState(settings.googleApiKey || '');
  const [apiKeyTest, setApiKeyTest] = useState<{ ok: boolean; message: string } | null>(null);
  const [isTestingApiKey, setIsTestingApiKey] = useState(false);
  const handleTestApiKey = async () => { setIsTestingApiKey(true); setApiKeyTest(null); try { const d = await api<{ success: boolean; message: string }>('pagespeed/test', { body: { key: googleApiKey.trim() } }); setApiKeyTest({ ok: d.success, message: d.message }) } catch (e: any) { setApiKeyTest({ ok: false, message: e?.message || 'Could not reach the server.' }) } finally { setIsTestingApiKey(false) } };
  const [brightDataApiToken, setBrightDataApiToken] = useState(settings.brightDataApiToken || '');
  const [brightDataZone, setBrightDataZone] = useState(settings.brightDataZone || 'serp_google_desktop_zone');
  const [brightDataDepthLimit, setBrightDataDepthLimit] = useState(settings.brightDataDepthLimit || 100);
  const [isTestingSerp, setIsTestingSerp] = useState(false);
  const [serpTestResult, setSerpTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [showSerpKey, setShowSerpKey] = useState(false);

  // Background Automation Runner State (Zero configuration needed)
  const [isExecutingAutomation, setIsExecutingAutomation] = useState(false);
  const [automationResult, setAutomationResult] = useState<{ ok: boolean; title: string; lines: string[] } | null>(null);

  // Cron & Retention State
  const [dailyMetricsDays, setDailyMetricsDays] = useState(googleRetentionDays(settings.defaultRetentionDaysDailyMetrics));
  const [gscQueryDays, setGscQueryDays] = useState(googleRetentionDays(settings.defaultRetentionDaysGscQueries));
  const [rankSnapshotDays, setRankSnapshotDays] = useState(settings.defaultRetentionDaysRankSnapshots || 730);
  const [syncLogsDays, setSyncLogsDays] = useState(settings.defaultRetentionDaysSyncLogs || 60);
  const [storeRawApiResponses, setStoreRawApiResponses] = useState(settings.storeRawApiResponses ?? false);

  // AI Tool Settings State
  const existingAi = settings.aiSettings || {
    enabled: true,
    provider: 'gemini',
    apiKey: '',
    model: 'gemini-2.5-flash',
    customEndpoint: '',
    temperature: 0.7
  };

  const [aiEnabled, setAiEnabled] = useState(existingAi.enabled ?? true);
  const [aiProvider, setAiProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'custom'>(existingAi.provider || 'gemini');
  const [aiApiKey, setAiApiKey] = useState(existingAi.apiKey || '');
  const [aiModel, setAiModel] = useState(existingAi.model || defaultAiModel(existingAi.provider));
  const [aiEndpoint, setAiEndpoint] = useState(existingAi.customEndpoint || '');
  const [aiTemperature, setAiTemperature] = useState(existingAi.temperature ?? 0.7);
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Everything "Save Changes" writes (the AI switch and the company profiles save at once).
  const fields: [any, (v: any) => void][] = [
    [appName, setAppName], [timezone, setTimezone], [dateFormat, setDateFormat], [defaultReportDay, setDefaultReportDay],
    [serpProvider, setSerpProvider], [serpApiKey, setSerpApiKey], [serpApiEndpoint, setSerpApiEndpoint], [googleApiKey, setGoogleApiKey],
    [brightDataApiToken, setBrightDataApiToken], [brightDataZone, setBrightDataZone], [brightDataDepthLimit, setBrightDataDepthLimit],
    [dailyMetricsDays, setDailyMetricsDays], [gscQueryDays, setGscQueryDays], [rankSnapshotDays, setRankSnapshotDays], [syncLogsDays, setSyncLogsDays],
    [storeRawApiResponses, setStoreRawApiResponses],
    [aiProvider, setAiProvider], [aiApiKey, setAiApiKey], [aiModel, setAiModel], [aiEndpoint, setAiEndpoint], [aiTemperature, setAiTemperature]
  ];
  const form = JSON.stringify(fields.map(f => f[0]));
  const [savedForm, setSavedForm] = useState(form);
  const dirty = canSettings && form !== savedForm;
  const applyForm = (json: string) => (JSON.parse(json) as unknown[]).forEach((v, i) => fields[i][1](v));
  const userId = storage.getAuthUser()?.id || '';

  useEffect(() => {
    if (canSettings && keptForm?.user === userId) applyForm(keptForm.form);
    const onHash = () => { if (/^#\/?settings\?.*section=/.test(window.location.hash)) setActiveTab(initialSettingsTab()); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    keptForm = dirty ? { user: userId, form } : null;
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, form]);

  // Modals
  const [showResetModal, setShowResetModal] = useState(false);

  const handleTestSerp = async () => {
    setIsTestingSerp(true);
    setSerpTestResult(null);
    try {
      const data = await api<{ success: boolean; message: string }>('serp/test-connection', {
        body: { provider: serpProvider, apiKey: serpApiKey, endpoint: serpApiEndpoint, zone: brightDataZone }
      });
      if (data.success) {
        setSerpTestResult({ success: true, message: data.message });
      } else {
        setSerpTestResult({ success: false, message: data.message || 'Connection failed.' });
      }
    } catch (err: any) {
      setSerpTestResult({ success: false, message: err?.message || 'Could not reach the server.' });
    } finally {
      setIsTestingSerp(false);
      setTimeout(() => setSavedMessage(''), 5000);
    }
  };

  const handleExecuteAutomationCycle = async () => {
    setIsExecutingAutomation(true);
    setAutomationResult(null);
    try {
      const result = await triggerAutomatedRun(true);
      if (!result) {
        setAutomationResult({ ok: true, title: 'Already running', lines: ['An automation cycle is already in progress. Try again in a moment.'] });
      } else {
        setAutomationResult({
          ok: result.success,
          title: result.message,
          lines: [...result.tasksRun, ...(result.errors || []).map(e => `Failed: ${e}`), ...(result.skipped || []).map(e => `Skipped: ${e}`), ...(result.notes || [])]
        });
        if (result.success) setSavedMessage('Automation cycle finished.');
      }
      onRefresh();
    } catch (err) {
      setAutomationResult({ ok: false, title: 'Automation failed to run.', lines: [] });
    } finally {
      setIsExecutingAutomation(false);
      setTimeout(() => setSavedMessage(''), 4500);
    }
  };

  const handleTestAiConnection = async () => {
    setIsTestingAi(true);
    setAiTestResult(null);
    try {
      const reply = await aiService.testConnection({ provider: aiProvider, apiKey: aiApiKey, model: aiModel, customEndpoint: aiEndpoint, temperature: Number(aiTemperature) });
      setAiTestResult({ ok: true, message: `${aiModel || defaultAiModel(aiProvider)} replied: "${reply.slice(0, 120)}"` });
    } catch (e: any) {
      setAiTestResult({ ok: false, message: e?.message || 'Could not connect.' });
    }
    setIsTestingAi(false);
  };

  // The AI switch saves at once, so what it shows is always what the AI features use.
  const toggleAi = (on: boolean) => {
    setAiEnabled(on);
    if (!canSettings) return;
    const cur = storage.getSettings();
    const next: AppSettings = { ...cur, aiSettings: { ...(cur.aiSettings || existingAi), enabled: on } as AiSettings };
    storage.saveSettings(next);
    setSettings(next);
    setSavedMessage(on ? 'AI switched on and saved.' : 'AI switched off and saved.');
    setTimeout(() => setSavedMessage(''), 3500);
    onRefresh();
  };

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canSettings) return;

    if ([dailyMetricsDays, gscQueryDays].some(v => retentionError(v, RETENTION_MIN_GOOGLE)) || [rankSnapshotDays, syncLogsDays].some(v => retentionError(v))) {
      setActiveTab('retention');
      setSavedMessage('');
      setErrorMessage(`Not saved: keep page metrics and search queries for ${RETENTION_MIN_GOOGLE} to ${RETENTION_MAX} days, the others for ${RETENTION_MIN} to ${RETENTION_MAX} days.`);
      return;
    }
    setErrorMessage('');

    const updatedAiSettings: AiSettings = {
      enabled: aiEnabled,
      provider: aiProvider,
      apiKey: aiApiKey.trim(),
      model: aiModel.trim() || defaultAiModel(aiProvider),
      customEndpoint: aiEndpoint.trim(),
      temperature: Number(aiTemperature)
    };

    const updated: AppSettings = {
      ...settings,
      appName,
      timezone,
      dateFormat,
      defaultReportDay: Number(defaultReportDay),
      serpProvider,
      serpApiKey: serpApiKey.trim(),
      serpApiEndpoint: serpApiEndpoint.trim(),
      googleApiKey: googleApiKey.trim(),
      brightDataApiToken: (serpProvider === 'brightdata' ? serpApiKey : brightDataApiToken).trim(),
      brightDataZone: brightDataZone.trim(),
      brightDataDepthLimit: Number(brightDataDepthLimit),
      autoCronEnabled: true,
      defaultRetentionDaysDailyMetrics: Number(dailyMetricsDays),
      defaultRetentionDaysGscQueries: Number(gscQueryDays),
      defaultRetentionDaysRankSnapshots: Number(rankSnapshotDays),
      defaultRetentionDaysSyncLogs: Number(syncLogsDays),
      storeRawApiResponses,
      aiSettings: updatedAiSettings,
      modules: storage.getSettings().modules
    };

    storage.saveSettings(updated);
    storage.saveCompanyProfile(company);
    setSettings(updated);
    setSavedForm(form);
    setSavedMessage('Settings saved.');
    setTimeout(() => setSavedMessage(''), 3500);
    onRefresh();
  };

  const handleExportConfig = () => {
    const exportData = {
      exportedAt: new Date().toISOString(),
      appName,
      timezone,
      retentionPolicies: {
        dailyMetrics: dailyMetricsDays,
        gscQueries: gscQueryDays,
        rankSnapshots: rankSnapshotDays,
        syncLogs: syncLogsDays
      },
      aiSettings: {
        enabled: aiEnabled,
        provider: aiProvider,
        model: aiModel
      }
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sitelift-settings-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const confirmReset = async () => {
    try {
      await storage.resetToDefaults();
    } catch (e: any) {
      setShowResetModal(false);
      setErrorMessage(e?.message || 'Reset failed.');
      return;
    }
    setShowResetModal(false);
    setSavedMessage('All workspace data was deleted. Your user accounts and Google connection were kept.');
    setTimeout(() => {
      setSavedMessage('');
      window.location.reload();
    }, 1000);
  };

  return (
    <div className="space-y-6 max-w-6xl">
      
      {/* Header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-start gap-2">
            <Settings className="w-5 h-5 mt-1 shrink-0 text-blue-600" />
            System & Application Settings
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Google connection, company profile for reports, rank tracking, AI, daily automation, data retention and reset.
          </p>
          {!canSettings && <p className="text-[12px] text-slate-500 mt-1">View only: your access level cannot change settings.</p>}
        </div>
        {canSettings && (
        <button
          type="button"
          onClick={() => handleSave()}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 shrink-0 self-start md:self-auto"
        >
          <Check className="w-4 h-4" />
          <span>Save Changes</span>
        </button>
        )}
      </div>

      {/* Notifications */}
      {savedMessage && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-800 flex items-center gap-2 shadow-xs animate-fade-in">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span className="font-semibold">{savedMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 flex items-center gap-2 shadow-xs animate-fade-in">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span className="font-semibold">{errorMessage}</span>
        </div>
      )}

      {dirty && (
        <div role="status" className="sticky top-20 z-20 p-3 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-950 flex items-center justify-between flex-wrap gap-2 shadow-sm">
          <span className="font-semibold flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />You have unsaved changes.</span>
          <span className="flex items-center gap-2">
            <button type="button" onClick={() => { applyForm(savedForm); setErrorMessage(''); }} className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-semibold rounded-lg">Discard</button>
            <button type="button" onClick={() => handleSave()} className="px-3 py-1.5 bg-[#101ec5] hover:bg-blue-800 text-white font-semibold rounded-lg">Save changes</button>
          </span>
        </div>
      )}

      {/* Tab Navigation */}
      <CapsuleTabs
        ariaLabel="Settings sections"
        value={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'google', label: 'Google & Search APIs', icon: Globe },
          { id: 'integrations', label: 'Integrations', icon: Plug },
          { id: 'modules', label: 'Modules', icon: Blocks },
          { id: 'company', label: 'Company', icon: Building2 },
          { id: 'ai', label: 'AI', icon: Bot },
          { id: 'automation', label: 'Automation', icon: Clock },
          { id: 'retention', label: 'Storage', icon: Database },
          { id: 'maintenance', label: 'Database & Reset', icon: Trash2 }
        ]}
      />

      {/* TAB 1: GOOGLE & SEARCH APIS */}
      {activeTab === 'google' && (
        <div className="space-y-6">
          
          <GoogleConnectionPanel onChange={onRefresh} />

          <SeoChannelsSettings canEdit={canSettings} onSaved={next => { setSettings(next); setSavedMessage('Organic channels saved.'); setTimeout(() => setSavedMessage(''), 3500); onRefresh(); }} />

          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2"><Key className="w-4 h-4 text-[#101ec5]" />Google API key (PageSpeed Insights &amp; Chrome UX Report)</div>
              {canSettings && <button type="button" onClick={handleTestApiKey} disabled={isTestingApiKey || !googleApiKey.trim()} className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#101ec5] border border-blue-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${isTestingApiKey ? 'animate-spin' : ''}`} /><span>{isTestingApiKey ? 'Testing...' : 'Test key'}</span></button>}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">Used by Site audit and Competitor analysis for page speed (lab tests) and Core Web Vitals from real Chrome users. It is free: in Google Cloud Console enable <strong>PageSpeed Insights API</strong> and <strong>Chrome UX Report API</strong>, then create an API key under APIs &amp; Services &gt; Credentials (restrict it to those two APIs). Without a key, speed checks are skipped.</p>
            <fieldset disabled={!canSettings} className="min-w-0">
              <label htmlFor="google-api-key" className="block text-[12px] font-bold text-slate-600 mb-1">API key</label>
              <input id="google-api-key" type="password" autoComplete="off" value={googleApiKey} onChange={e => { setGoogleApiKey(e.target.value); setApiKeyTest(null) }} placeholder="AIza..." className="w-full max-w-md px-3 py-2 border border-slate-300 rounded-xl text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#101ec5]" />
            </fieldset>
            {apiKeyTest && <p role="status" className={`text-xs font-semibold ${apiKeyTest.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{apiKeyTest.message}</p>}
            <p className="text-[12px] text-slate-500">Save Changes after entering the key.</p>
          </div>

          {/* Section 2: Keyword Rank Tracker API (Provider Agnostic) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                <Key className="w-4 h-4 text-emerald-600" />
                Keyword rank tracking
              </div>
              {canSettings && serpProvider !== 'built_in' && (
              <button
                type="button"
                onClick={handleTestSerp}
                disabled={isTestingSerp}
                className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${isTestingSerp ? 'animate-spin' : ''}`} />
                <span>{isTestingSerp ? 'Testing Provider...' : 'Test SERP Connection'}</span>
              </button>
              )}
            </div>

            <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-emerald-900">Built-in engine</span> <span className="whitespace-nowrap shrink-0 text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-600 text-white">Always on</span>
                <p className="text-[12px] text-emerald-800 mt-1 leading-relaxed">
                  Estimates positions for every tracked keyword from your Search Console data (average position for that query, country and device). No key needed. It covers all keywords when no provider is set up, and it stays on as the backup when you add one: if the provider fails or runs out of credits, or a keyword ranks deeper than the provider's results, the built-in estimate is used. Each position shows whether it is Live or Estimated.
                </p>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-slate-800">Set up your own live provider <span className="font-normal text-slate-500">(optional)</span></h4>
              <p className="text-[12px] text-slate-600 mt-0.5 leading-relaxed">Add a SERP provider for exact live Google positions on the day of the check. It is also used by Competitor and Market analysis. Credits are spent per keyword checked.</p>
            </div>

            <fieldset disabled={!canSettings} className="min-w-0 space-y-4">
            {/* Provider Selector */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Live provider</label>
                <select
                  value={serpProvider}
                  onChange={e => {
                    setSerpProvider(e.target.value as SerpProvider);
                    setSerpTestResult(null);
                  }}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-medium focus:bg-white focus:border-blue-500 focus:outline-none"
                >
                  <option value="built_in">None (built-in engine only)</option>
                  <option value="serper">Serper.dev</option>
                  <option value="serpapi">SerpApi</option>
                  <option value="brightdata">Bright Data (SERP zone)</option>
                  <option value="dataforseo">DataForSEO</option>
                  {serpProvider === 'custom' && <option value="custom">Custom endpoint (not used for live checks)</option>}
                </select>
              </div>

              {serpProvider !== 'built_in' && (
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {serpProvider === 'brightdata' ? 'Bright Data API Token' :
                     serpProvider === 'serper' ? 'Serper API Key' :
                     serpProvider === 'serpapi' ? 'SerpApi Key' :
                     serpProvider === 'dataforseo' ? 'DataForSEO Credentials' : 'API Key / Bearer Token'}
                  </label>
                  <div className="relative">
                    <input
                      type={showSerpKey ? 'text' : 'password'}
                      value={serpApiKey}
                      onChange={e => setSerpApiKey(e.target.value)}
                      placeholder={
                        serpProvider === 'serper' ? 'c038... (from serper.dev)' :
                        serpProvider === 'serpapi' ? 'Secret key from serpapi.com' :
                        serpProvider === 'brightdata' ? 'bd_tok_xxxxxxxxxxxxxx' : 'Enter API key or token'
                      }
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono focus:bg-white focus:border-blue-500 focus:outline-none pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSerpKey(!showSerpKey)}
                      aria-label={showSerpKey ? 'Hide SERP API key' : 'Show SERP API key'}
                      aria-pressed={showSerpKey}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                    >
                      {showSerpKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Provider-Specific Additional Fields */}
            {serpProvider === 'brightdata' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1 border-t border-slate-100">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Bright Data SERP Zone Name</label>
                  <input
                    type="text"
                    value={brightDataZone}
                    onChange={e => setBrightDataZone(e.target.value)}
                    placeholder="serp_google_desktop_zone"
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Max SERP Scraping Depth (1-100)</label>
                  <input
                    type="number"
                    value={brightDataDepthLimit}
                    onChange={e => setBrightDataDepthLimit(Number(e.target.value))}
                    min={10}
                    max={100}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {serpProvider === 'custom' && (
              <div className="pt-1 border-t border-slate-100 text-xs">
                <label className="block text-slate-700 font-bold mb-1">Custom API Endpoint URL (REST / Webhook)</label>
                <input
                  type="url"
                  value={serpApiEndpoint}
                  onChange={e => setSerpApiEndpoint(e.target.value)}
                  placeholder="https://api.yourcustomserp.com/v1/search"
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono focus:bg-white focus:border-blue-500 focus:outline-none"
                />
                <span className="text-[12px] text-slate-500 mt-1 block">
                  Accepts GET/POST queries with keyword, target domain, country, and device parameters.
                </span>
              </div>
            )}
            </fieldset>

            {serpTestResult && (
              <div className={`p-3.5 rounded-xl border text-xs flex items-start gap-2 ${
                serpTestResult.success ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}>
                {serpTestResult.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-bold block">{serpTestResult.success ? 'SERP Connection Verified' : 'Connection Failed'}</span>
                  <p className="text-[12px] mt-0.5">{serpTestResult.message}</p>
                </div>
              </div>
            )}
          </div>

        </div>
      )}

      {/* TAB 2: AI INTELLIGENCE */}
      {activeTab === 'ai' && (
        <fieldset disabled={!canSettings} className="space-y-6 min-w-0">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <Bot className="w-5 h-5 text-purple-600 shrink-0" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    AI Task Planning & Executive Report Generator
                  </h2>
                  <p className="text-xs text-slate-500">
                    Used solely for generating creative task action items and executive monthly narrative summaries.
                  </p>
                </div>
              </div>
              <label className="flex items-center gap-2 cursor-pointer bg-slate-100 px-3 py-1.5 rounded-xl">
                <span className="text-xs text-slate-700 font-bold">{aiEnabled ? 'Enabled' : 'Disabled'}</span>
                <input
                  type="checkbox"
                  checked={aiEnabled}
                  onChange={e => toggleAi(e.target.checked)}
                  className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 border-slate-300"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2">
              <div>
                <label className="block text-slate-700 font-bold mb-1">AI Model Provider</label>
                <select
                  value={aiProvider}
                  onChange={e => {
                    const p = e.target.value as any;
                    setAiProvider(p);
                    setAiTestResult(null);
                    if (p !== 'custom') setAiModel(defaultAiModel(p));
                  }}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                >
                  <option value="gemini">Google Gemini API (Recommended & Fast)</option>
                  <option value="openrouter">OpenRouter (Access 100+ Models with 1 Key)</option>
                  <option value="openai">OpenAI (ChatGPT / GPT-4o)</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="custom">Custom / OpenAI-Compatible Proxy</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Model Identifier</label>
                <input
                  type="text"
                  value={aiModel}
                  onChange={e => setAiModel(e.target.value)}
                  placeholder={
                    aiProvider === 'openrouter'
                      ? 'provider/model, e.g. openai/gpt-4o-mini'
                      : aiProvider === 'gemini'
                      ? 'gemini-2.5-flash or gemini-2.5-pro'
                      : aiProvider === 'anthropic'
                      ? 'claude-sonnet-5-6, claude-opus-5-6 or claude-haiku-5-5'
                      : 'gpt-4o-mini'
                  }
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {aiProvider === 'openrouter' ? 'OpenRouter API Key (sk-or-v1-...)' : 'AI API Key / Access Token'}
                </label>
                <div className="relative">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={aiApiKey}
                    onChange={e => setAiApiKey(e.target.value)}
                    placeholder={
                      aiProvider === 'openrouter'
                        ? 'sk-or-v1-...'
                        : aiProvider === 'gemini'
                        ? 'AIzaSy...'
                        : aiProvider === 'anthropic'
                        ? 'sk-ant-...'
                        : 'sk-...'
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono focus:bg-white focus:border-blue-500 focus:outline-none pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    aria-label={showApiKey ? 'Hide AI API key' : 'Show AI API key'}
                    aria-pressed={showApiKey}
                    className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                  >
                    {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Creativity / Temperature ({aiTemperature})</label>
                <input
                  type="range"
                  min="0.1"
                  max="1.0"
                  step="0.05"
                  aria-label="Creativity"
                  value={aiTemperature}
                  disabled={aiProvider === 'anthropic'}
                  onChange={e => setAiTemperature(Number(e.target.value))}
                  className="w-full accent-purple-600 disabled:opacity-40"
                />
                {aiProvider === 'anthropic' && <p className="text-[12px] text-slate-500">Not used: Claude models no longer have this setting.</p>}
                <div className="flex justify-between text-[11px] text-slate-500 mt-1">
                  <span>0.1 (Strict Fact Focus)</span>
                  <span>0.7 (Balanced SEO Advice)</span>
                  <span>1.0 (High Creative)</span>
                </div>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between border-t border-slate-100 flex-wrap gap-3">
              {canSettings && (
              <button
                type="button"
                onClick={handleTestAiConnection}
                disabled={isTestingAi}
                className="px-4 py-2 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
              >
                <Sparkles className={`w-3.5 h-3.5 text-purple-600 ${isTestingAi ? 'animate-spin' : ''}`} />
                <span>{isTestingAi ? 'Querying Model...' : 'Test AI Connection'}</span>
              </button>
              )}

              <p className="text-[12px] text-slate-500">
                Keys remain private to your local server deployment.
              </p>
            </div>

            {aiTestResult && (
              <div role="status" className={`p-3.5 border rounded-xl text-xs space-y-1 ${aiTestResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-950' : 'bg-rose-50 border-rose-200 text-rose-950'}`}>
                <span className="font-bold flex items-center gap-1.5">
                  {aiTestResult.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertCircle className="w-4 h-4 text-rose-600" />}
                  {aiTestResult.ok ? 'The connection works' : 'The connection failed'}
                </span>
                <p className="text-[12px] leading-relaxed break-words">{aiTestResult.message}</p>
              </div>
            )}
          </div>
        </fieldset>
      )}

      {/* TAB 3: AUTOMATION & CRON */}
      {activeTab === 'automation' && (
        <div className="space-y-6">
          {/* Automated Zero-Config Status Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                  </span>
                  <h3 className="text-sm font-bold text-slate-900">
                    Daily automation
                  </h3>
                  <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-full text-[12px] font-bold">
                    Active
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                  The server syncs GA4 &amp; Search Console data every day and checks keyword ranks on their cadence. Insights, activity plans and monthly reports are prepared the next time someone opens Sitelift. Scheduler status, the cron job command and the sync hour are in <a href="#/logs" className="font-bold text-[#101ec5] hover:underline">Logs, Sync &amp; Cron</a>.
                </p>
              </div>

              {canRunAutomation && (
              <button
                type="button"
                onClick={handleExecuteAutomationCycle}
                disabled={isExecutingAutomation}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-2 shadow-xs shrink-0"
              >
                <Zap className={`w-3.5 h-3.5 ${isExecutingAutomation ? 'animate-spin' : ''}`} />
                <span>{isExecutingAutomation ? 'Executing Sync Cycle...' : 'Run Automation Now'}</span>
              </button>
              )}
            </div>

            {automationResult && (
              <div className={`p-3.5 border rounded-xl text-xs flex items-start gap-2.5 ${automationResult.ok ? 'bg-blue-50/80 border-blue-200 text-blue-950' : 'bg-amber-50 border-amber-200 text-amber-950'}`}>
                {automationResult.ok ? <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />}
                <div className="min-w-0">
                  <span className="font-bold block">{automationResult.title}</span>
                  {automationResult.lines.length > 0 && (
                    <ul className="text-[12px] mt-1 space-y-0.5 list-disc pl-4">
                      {automationResult.lines.map((l, i) => <li key={i} className="break-words">{l}</li>)}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* Automation Subroutines Overview */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Globe className="w-3.5 h-3.5 text-blue-600" />
                  <span>GA4 & GSC Ingestion</span>
                </div>
                <p className="text-[12px] text-slate-500 mt-1">Daily refresh of sessions, users, clicks and impressions for connected websites.</p>
                <span className="whitespace-nowrap shrink-0 inline-block mt-2 text-[11px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">On the server</span>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Key className="w-3.5 h-3.5 text-emerald-600" />
                  <span>SERP Rank Tracking</span>
                </div>
                <p className="text-[12px] text-slate-500 mt-1">Checks keywords on their weekly/monthly cadence via your SERP provider or Search Console estimates.</p>
                <span className="whitespace-nowrap shrink-0 inline-block mt-2 text-[11px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">On the server</span>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                  <span>Insights & Anomalies</span>
                </div>
                <p className="text-[12px] text-slate-500 mt-1">Flags CTR decay, traffic drops and keyword losses as insights.</p>
                <span className="whitespace-nowrap shrink-0 inline-block mt-2 text-[11px] font-mono text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded">When Sitelift is opened</span>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <HardDrive className="w-3.5 h-3.5 text-amber-600" />
                  <span>Monthly Reports</span>
                </div>
                <p className="text-[12px] text-slate-500 mt-1">Builds the previous month's report automatically when it is missing.</p>
                <span className="whitespace-nowrap shrink-0 inline-block mt-2 text-[11px] font-mono text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded">When Sitelift is opened</span>
              </div>
            </div>

            {/* General Server Timing Settings */}
            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-500" />
                Schedule & Timezone Configuration
              </div>

              <fieldset disabled={!canSettings} className="min-w-0 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Application Name</label>
                  <input
                    type="text"
                    value={appName}
                    onChange={e => setAppName(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">System Timezone</label>
                  <select
                    value={timezone}
                    onChange={e => setTimezone(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  >
                    {!ALL_TIMEZONES.some(t => t.value === timezone) && <option value={timezone}>{timezone}</option>}
                    {Array.from(new Set(ALL_TIMEZONES.map(t => t.group))).map(group => (
                      <optgroup key={group} label={group}>
                        {ALL_TIMEZONES.filter(t => t.group === group).map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </fieldset>
            </div>

            <div className="pt-3 border-t border-slate-100 text-[12px] text-slate-500 leading-relaxed">
              <strong className="text-slate-700">How scheduling works:</strong> an hourly cron job on your hosting runs the server scheduler, so data syncs and rank checks happen even when no one is signed in. Until the cron job is set up, Sitelift runs them in the browser while it is open. Use <em>Run Automation Now</em> to refresh immediately, or open <a href="#/logs" className="font-bold text-[#101ec5] hover:underline">Logs, Sync &amp; Cron</a> for the scheduler settings.
            </div>
          </div>
        </div>
      )}

      {/* COMPANY / AGENCY PROFILE (used on reports) */}
      {activeTab === 'modules' && <ModulesSettings />}
      {activeTab === 'integrations' && <IntegrationsSettings />}

      {activeTab === 'company' && <CompanyProfileSettings value={company} onChange={setCompany} />}

      {/* TAB 4: STORAGE & RETENTION */}
      {activeTab === 'retention' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-600" />
              Data Retention Policies
            </div>
            <p className="text-xs text-slate-600">
              Rows older than these limits are deleted once a day. Page metrics and search queries are kept for at least {RETENTION_MIN_GOOGLE} days, so 90 days can always be compared with the 90 days before. The longest is {RETENTION_MAX} days.
            </p>

            <fieldset disabled={!canSettings} className="min-w-0 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs pt-2">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label htmlFor="retention-dailyMetricsDays" className="block text-slate-700 mb-1 font-bold">Daily Page Metrics</label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="retention-dailyMetricsDays"
                    type="number"
                    min={RETENTION_MIN_GOOGLE}
                    max={RETENTION_MAX}
                    step={1}
                    value={Number.isFinite(dailyMetricsDays) ? dailyMetricsDays : ''}
                    onChange={e => setDailyMetricsDays(e.target.value === '' ? NaN : Number(e.target.value))}
                    aria-invalid={!!retentionError(dailyMetricsDays, RETENTION_MIN_GOOGLE)}
                    aria-describedby={retentionError(dailyMetricsDays, RETENTION_MIN_GOOGLE) ? 'retention-dailyMetricsDays-error' : undefined}
                    className={`w-full px-2.5 py-1.5 bg-white border rounded-lg text-slate-900 font-mono font-bold ${retentionError(dailyMetricsDays, RETENTION_MIN_GOOGLE) ? 'border-rose-400' : 'border-slate-300'}`}
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
                {retentionError(dailyMetricsDays, RETENTION_MIN_GOOGLE) && (
                  <p id="retention-dailyMetricsDays-error" className="text-[12px] text-rose-600 mt-1 font-medium">
                    {retentionError(dailyMetricsDays, RETENTION_MIN_GOOGLE)}
                  </p>
                )}
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label htmlFor="retention-gscQueryDays" className="block text-slate-700 mb-1 font-bold">GSC Search Queries</label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="retention-gscQueryDays"
                    type="number"
                    min={RETENTION_MIN_GOOGLE}
                    max={RETENTION_MAX}
                    step={1}
                    value={Number.isFinite(gscQueryDays) ? gscQueryDays : ''}
                    onChange={e => setGscQueryDays(e.target.value === '' ? NaN : Number(e.target.value))}
                    aria-invalid={!!retentionError(gscQueryDays, RETENTION_MIN_GOOGLE)}
                    aria-describedby={retentionError(gscQueryDays, RETENTION_MIN_GOOGLE) ? 'retention-gscQueryDays-error' : undefined}
                    className={`w-full px-2.5 py-1.5 bg-white border rounded-lg text-slate-900 font-mono font-bold ${retentionError(gscQueryDays, RETENTION_MIN_GOOGLE) ? 'border-rose-400' : 'border-slate-300'}`}
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
                {retentionError(gscQueryDays, RETENTION_MIN_GOOGLE) && (
                  <p id="retention-gscQueryDays-error" className="text-[12px] text-rose-600 mt-1 font-medium">
                    {retentionError(gscQueryDays, RETENTION_MIN_GOOGLE)}
                  </p>
                )}
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label htmlFor="retention-rankSnapshotDays" className="block text-slate-700 mb-1 font-bold">SERP Rank Snapshots</label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="retention-rankSnapshotDays"
                    type="number"
                    min={RETENTION_MIN}
                    max={RETENTION_MAX}
                    step={1}
                    value={Number.isFinite(rankSnapshotDays) ? rankSnapshotDays : ''}
                    onChange={e => setRankSnapshotDays(e.target.value === '' ? NaN : Number(e.target.value))}
                    aria-invalid={!!retentionError(rankSnapshotDays)}
                    aria-describedby={retentionError(rankSnapshotDays) ? 'retention-rankSnapshotDays-error' : undefined}
                    className={`w-full px-2.5 py-1.5 bg-white border rounded-lg text-slate-900 font-mono font-bold ${retentionError(rankSnapshotDays) ? 'border-rose-400' : 'border-slate-300'}`}
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
                {retentionError(rankSnapshotDays) && (
                  <p id="retention-rankSnapshotDays-error" className="text-[12px] text-rose-600 mt-1 font-medium">
                    {retentionError(rankSnapshotDays)}
                  </p>
                )}
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label htmlFor="retention-syncLogsDays" className="block text-slate-700 mb-1 font-bold">Sync & Cron log</label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="retention-syncLogsDays"
                    type="number"
                    min={RETENTION_MIN}
                    max={RETENTION_MAX}
                    step={1}
                    value={Number.isFinite(syncLogsDays) ? syncLogsDays : ''}
                    onChange={e => setSyncLogsDays(e.target.value === '' ? NaN : Number(e.target.value))}
                    aria-invalid={!!retentionError(syncLogsDays)}
                    aria-describedby={retentionError(syncLogsDays) ? 'retention-syncLogsDays-error' : undefined}
                    className={`w-full px-2.5 py-1.5 bg-white border rounded-lg text-slate-900 font-mono font-bold ${retentionError(syncLogsDays) ? 'border-rose-400' : 'border-slate-300'}`}
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
                {retentionError(syncLogsDays) && (
                  <p id="retention-syncLogsDays-error" className="text-[12px] text-rose-600 mt-1 font-medium">
                    {retentionError(syncLogsDays)}
                  </p>
                )}
              </div>
            </div>

            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
              <div>
                <span className="font-bold text-slate-800 block">Store Raw API Payloads</span>
                <span className="text-slate-500 text-[12px]">Save unparsed JSON responses in /writable/snapshots for debugging.</span>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={storeRawApiResponses}
                  onChange={e => setStoreRawApiResponses(e.target.checked)}
                  className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 border-slate-300"
                />
              </label>
            </div>
            </fieldset>

            <ActivityRetentionSetting />
          </div>
        </div>
      )}

      {/* TAB 5: MAINTENANCE & DATABASE */}
      {activeTab === 'maintenance' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-rose-600" />
              Database Operations & Backup Tools
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2">
              {/* Reset to Factory Defaults (full administrators only, like the API) */}
              {fullAdmin && (
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/50 space-y-3 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-rose-900 font-bold">
                    <RefreshCw className="w-4 h-4 text-rose-700" />
                    <span>Erase All Data</span>
                  </div>
                  <p className="text-[12px] text-slate-600 leading-relaxed">
                    Deletes every website, metric, keyword, report and setting. User accounts and the Google connection are kept.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowResetModal(true)}
                  className="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold transition shadow-xs"
                >
                  Reset Everything
                </button>
              </div>
              )}

              {/* Export JSON Config */}
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/50 space-y-3 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-900 font-bold">
                    <Download className="w-4 h-4 text-blue-700" />
                    <span>Export Settings (JSON)</span>
                  </div>
                  <p className="text-[12px] text-slate-600 leading-relaxed">
                    Downloads a reference copy of the app name, timezone, retention periods and AI provider/model (no API keys). It is not a full backup and can't be imported back.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportConfig}
                  className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition shadow-xs"
                >
                  Export settings
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* Save Button Bar (Always visible at bottom) */}
      {canSettings && (
      <div className="flex items-center justify-between pt-4 border-t border-slate-200 flex-wrap gap-3">
        <span className="text-xs text-slate-500">Changes are saved to your server when you click Save.</span>
        <button
          type="button"
          onClick={() => handleSave()}
          className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5"
        >
          <Check className="w-4 h-4" />
          <span>Save All Settings</span>
        </button>
      </div>
      )}

      {/* Reset Database Confirmation Modal */}
      {fullAdmin && showResetModal && (
        <Modal onClose={() => setShowResetModal(false)} labelledBy="reset-title" className="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-xl" bodyClassName="p-6 space-y-4">
            <h3 id="reset-title" className="text-sm font-bold text-rose-700 uppercase tracking-wider flex items-center gap-2">
              <RefreshCw className="w-4 h-4" />
              Erase all Sitelift data?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This permanently deletes all websites, metrics, keywords, reports and settings. User accounts and the Google connection are kept. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowResetModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmReset}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all"
              >
                Erase everything
              </button>
            </div>
        </Modal>
      )}

    </div>
  );
};
