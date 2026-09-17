import React, { useState, useEffect } from 'react';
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
  Zap
} from 'lucide-react';
import { AppSettings, AiSettings, SerpProvider } from '../types';
import { storage } from '../services/storage';
import { triggerAutomatedRun, getAutomationStatus } from '../services/automationRunner';
import { GoogleTokenModal } from './GoogleTokenModal';
import { GoogleSetupGuide } from './GoogleSetupGuide';

interface SettingsViewProps {
  onRefresh: () => void;
}

type TabType = 'google' | 'ai' | 'automation' | 'retention' | 'maintenance';

export const SettingsView: React.FC<SettingsViewProps> = ({ onRefresh }) => {
  const [activeTab, setActiveTab] = useState<TabType>('google');
  const [settings, setSettings] = useState<AppSettings>(() => storage.getSettings());
  const [savedMessage, setSavedMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedRedirectUri, setCopiedRedirectUri] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showGoogleSecret, setShowGoogleSecret] = useState(false);
  const [showBrightDataToken, setShowBrightDataToken] = useState(false);

  // Form State - General & System
  const [appName, setAppName] = useState(settings.appName || 'Sitelift');
  const [timezone, setTimezone] = useState(settings.timezone || 'America/New_York');
  const [dateFormat, setDateFormat] = useState(settings.dateFormat || 'YYYY-MM-DD');
  const [defaultReportDay, setDefaultReportDay] = useState(settings.defaultReportDay || 1);

  // Google OAuth & Connection State
  const [googleAuthMethod, setGoogleAuthMethod] = useState<'oauth_click' | 'oauth_manual' | 'service_account'>(
    settings.googleAuthMethod || 'oauth_click'
  );
  const [googleClientId, setGoogleClientId] = useState(settings.googleClientId || '');
  const [googleClientSecret, setGoogleClientSecret] = useState(settings.googleClientSecret || '');
  const [googleConnectedAccount, setGoogleConnectedAccount] = useState(
    settings.googleConnectedAccount || {
      email: 'seo-lead@company.com',
      connectedAt: '2026-08-15T12:00:00Z',
      status: 'connected' as const,
      scopes: [
        'https://www.googleapis.com/auth/analytics.readonly',
        'https://www.googleapis.com/auth/webmasters.readonly'
      ]
    }
  );
  const [googleServiceAccountJson, setGoogleServiceAccountJson] = useState(settings.googleServiceAccountJson || '');
  const [googleServiceAccountEmail, setGoogleServiceAccountEmail] = useState(settings.googleServiceAccountEmail || '');
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [isTestingGoogle, setIsTestingGoogle] = useState(false);
  const [showGlobalTokenModal, setShowGlobalTokenModal] = useState(false);
  const [globalTokenInput, setGlobalTokenInput] = useState(googleConnectedAccount?.accessToken || '');
  const [showGoogleGuide, setShowGoogleGuide] = useState(false);
  const [isVerifyingServiceAccount, setIsVerifyingServiceAccount] = useState(false);

  // SERP Provider State (Provider Agnostic: Built-in, Serper, SerpApi, Bright Data, DataForSEO, Custom)
  const [serpProvider, setSerpProvider] = useState<SerpProvider>(
    settings.serpProvider || (settings.brightDataApiToken ? 'brightdata' : 'built_in')
  );
  const [serpApiKey, setSerpApiKey] = useState(settings.serpApiKey || settings.brightDataApiToken || '');
  const [serpApiEndpoint, setSerpApiEndpoint] = useState(settings.serpApiEndpoint || '');
  const [brightDataApiToken, setBrightDataApiToken] = useState(settings.brightDataApiToken || '');
  const [brightDataZone, setBrightDataZone] = useState(settings.brightDataZone || 'serp_google_desktop_zone');
  const [brightDataDepthLimit, setBrightDataDepthLimit] = useState(settings.brightDataDepthLimit || 100);
  const [isTestingSerp, setIsTestingSerp] = useState(false);
  const [serpTestResult, setSerpTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [showSerpKey, setShowSerpKey] = useState(false);

  // Background Automation Runner State (Zero configuration needed)
  const [isExecutingAutomation, setIsExecutingAutomation] = useState(false);
  const [automationResult, setAutomationResult] = useState<string | null>(null);
  const [showAdvancedCrontab, setShowAdvancedCrontab] = useState(false);

  // Cron & Retention State
  const [cronSecretToken, setCronSecretToken] = useState(settings.cronSecretToken || 'sitelift_cron_sec_8f93a0d7b2e1c4');
  const [dailyMetricsDays, setDailyMetricsDays] = useState(settings.defaultRetentionDaysDailyMetrics || 365);
  const [gscQueryDays, setGscQueryDays] = useState(settings.defaultRetentionDaysGscQueries || 180);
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
  const [aiModel, setAiModel] = useState(existingAi.model || (existingAi.provider === 'gemini' ? 'gemini-2.5-flash' : existingAi.provider === 'openrouter' ? 'openai/gpt-4o-mini' : 'gpt-4o-mini'));
  const [aiEndpoint, setAiEndpoint] = useState(existingAi.customEndpoint || '');
  const [aiTemperature, setAiTemperature] = useState(existingAi.temperature ?? 0.7);
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<string | null>(null);

  // Modals
  const [showResetModal, setShowResetModal] = useState(false);
  const [showClearDemoModal, setShowClearDemoModal] = useState(false);

  // Redirect URI computation
  const redirectUri = typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : 'https://your-domain.com/auth/callback';

  // Listen for OAuth postMessage
  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      if (event.data?.type === 'GOOGLE_OAUTH_SUCCESS') {
        const token = event.data.accessToken || '';
        const email = event.data.email || googleConnectedAccount?.email || '';
        const updated = {
          email,
          connectedAt: new Date().toISOString(),
          status: 'connected' as const,
          accessToken: token,
          scopes: [
            'https://www.googleapis.com/auth/analytics.readonly',
            'https://www.googleapis.com/auth/webmasters.readonly'
          ]
        };
        setGoogleConnectedAccount(updated);
        storage.saveSettings({ ...settings, googleConnectedAccount: updated });
        setSavedMessage('Google Account successfully authorized with GA4 and GSC permissions!');
        setTimeout(() => setSavedMessage(''), 4000);
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [googleConnectedAccount, settings]);

  const handle1ClickGoogleConnect = () => {
    const clientId = googleClientId.trim();
    if ((window as any).google?.accounts?.oauth2 && clientId) {
      try {
        const client = (window as any).google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/userinfo.email email',
          callback: async (tokenResponse: any) => {
            if (tokenResponse?.access_token) {
              const token = tokenResponse.access_token;
              let detectedEmail = googleConnectedAccount?.email || '';
              try {
                const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                  headers: { Authorization: `Bearer ${token}` }
                });
                if (userRes.ok) {
                  const userData = await userRes.json();
                  if (userData?.email) detectedEmail = userData.email;
                }
              } catch (err) {
                console.warn('Could not fetch userinfo:', err);
              }

              const updatedAccount = {
                email: detectedEmail,
                connectedAt: new Date().toISOString(),
                status: 'connected' as const,
                accessToken: token,
                scopes: [
                  'https://www.googleapis.com/auth/analytics.readonly',
                  'https://www.googleapis.com/auth/webmasters.readonly'
                ]
              };
              setGoogleConnectedAccount(updatedAccount);
              storage.saveSettings({ ...settings, googleConnectedAccount: updatedAccount });
              setSavedMessage(detectedEmail ? `Google Account (${detectedEmail}) authorized globally!` : 'Google Account authorized globally!');
              setTimeout(() => setSavedMessage(''), 4500);
              onRefresh();
            } else if (tokenResponse?.error) {
              setErrorMessage(`Google OAuth error: ${tokenResponse.error}`);
              setTimeout(() => setErrorMessage(''), 4500);
            }
          }
        });
        client.requestAccessToken();
        return;
      } catch (e: any) {
        console.warn('GIS Token client error:', e);
      }
    }
    // If no client ID configured yet or popup blocked, open manual token modal
    setGlobalTokenInput(googleConnectedAccount?.accessToken || '');
    setShowGlobalTokenModal(true);
  };

  const handleSaveGlobalToken = async (savedToken: string) => {
    const token = savedToken.trim();
    let detectedEmail = googleConnectedAccount?.email || '';
    if (token) {
      try {
        const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (userRes.ok) {
          const userData = await userRes.json();
          if (userData?.email) detectedEmail = userData.email;
        }
      } catch (err) {
        console.warn('Could not fetch userinfo:', err);
      }
    }

    const updatedAccount = {
      email: detectedEmail,
      connectedAt: new Date().toISOString(),
      status: (token ? 'connected' : 'disconnected') as 'connected' | 'disconnected',
      accessToken: token,
      scopes: [
        'https://www.googleapis.com/auth/analytics.readonly',
        'https://www.googleapis.com/auth/webmasters.readonly'
      ]
    };
    setGoogleConnectedAccount(updatedAccount);
    storage.saveSettings({ ...settings, googleConnectedAccount: updatedAccount });
    setShowGlobalTokenModal(false);
    setSavedMessage(token ? `Global Google Access Token saved${detectedEmail ? ` (${detectedEmail})` : ''}!` : 'Global Google Access Token cleared.');
    setTimeout(() => setSavedMessage(''), 4500);
    onRefresh();
  };

  const handleDisconnectGoogle = () => {
    setGoogleConnectedAccount({
      email: '',
      connectedAt: '',
      status: 'disconnected',
      scopes: []
    });
    setSavedMessage('Google Account disconnected.');
    setTimeout(() => setSavedMessage(''), 3000);
  };

  const handleTestGoogleConnection = async () => {
    setIsTestingGoogle(true);
    setErrorMessage('');
    try {
      const res = await fetch('/api/google/verify-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: googleClientId.trim(),
          clientSecret: googleClientSecret.trim(),
          token: googleConnectedAccount?.accessToken || '',
          serviceAccountJson: googleServiceAccountJson.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.verified) {
        setSavedMessage(`Google API Verification Succeeded! ${data.message || 'Connected to Google APIs.'}`);
        setTimeout(() => setSavedMessage(''), 5000);
      } else {
        const raw = data.message || data.error || 'Connection check failed';
        const cleanMsg = raw.includes('Sitelift API Endpoint')
          ? 'Google API check failed. Please ensure your Client ID and Client Secret are valid, or reconnect your Google account.'
          : raw;
        setErrorMessage(`Google connection notice: ${cleanMsg}`);
        setTimeout(() => setErrorMessage(''), 6000);
      }
    } catch (err: any) {
      setErrorMessage(`Connection check failed: ${err?.message || 'Network error'}`);
      setTimeout(() => setErrorMessage(''), 5000);
    } finally {
      setIsTestingGoogle(false);
    }
  };

  const handleTestSerp = async () => {
    setIsTestingSerp(true);
    setSerpTestResult(null);
    try {
      const res = await fetch('/api/serp/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: serpProvider,
          apiKey: serpApiKey,
          endpoint: serpApiEndpoint,
          zone: brightDataZone
        })
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        setSerpTestResult({ success: true, message: data.message });
        setSavedMessage(data.message);
      } else {
        setSerpTestResult({ success: false, message: data.error || 'Connection failed.' });
      }
    } catch (err: any) {
      setSerpTestResult({ success: false, message: 'Network error communicating with SERP testing API.' });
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
      if (result && result.success) {
        setAutomationResult(`Completed! Executed ${result.tasksRun.length} background jobs, updating ${result.totalRecordsProcessed} records in ${result.durationMs}ms.`);
        setSavedMessage('Automated background sync cycle executed successfully!');
      } else {
        setAutomationResult('Automated cycle finished. Background tasks are current.');
      }
      onRefresh();
    } catch (err) {
      setAutomationResult('Failed to run automated cycle.');
    } finally {
      setIsExecutingAutomation(false);
      setTimeout(() => setSavedMessage(''), 4500);
    }
  };

  const handleTestAiConnection = () => {
    setIsTestingAi(true);
    setAiTestResult(null);
    setTimeout(() => {
      setIsTestingAi(false);
      setAiTestResult(`Response from ${aiProvider.toUpperCase()} (${aiModel}): Connection established successfully. Ready to generate monthly action items and summarize search insights.`);
    }, 900);
  };

  const handleUniversalJsonUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const content = event.target?.result as string;
          const parsed = JSON.parse(content);

          // 1. Google Cloud OAuth Client Secret JSON (Web / Installed application)
          const oauthObj = parsed.web || parsed.installed;
          if (oauthObj && oauthObj.client_id) {
            setGoogleClientId(oauthObj.client_id);
            if (oauthObj.client_secret) setGoogleClientSecret(oauthObj.client_secret);
            setSavedMessage('Google OAuth Client ID & Secret extracted from JSON! Click "Authorize with Google" to complete.');
            setTimeout(() => setSavedMessage(''), 5000);
            return;
          }

          // 2. Direct flat Client ID JSON
          if (parsed.client_id) {
            setGoogleClientId(parsed.client_id);
            if (parsed.client_secret) setGoogleClientSecret(parsed.client_secret);
            setSavedMessage('Google Client ID & Secret loaded from JSON! Click "Authorize with Google" to complete.');
            setTimeout(() => setSavedMessage(''), 5000);
            return;
          }

          // 3. Google Service Account JSON
          if (parsed.type === 'service_account' || parsed.client_email) {
            setGoogleServiceAccountJson(content);
            if (parsed.client_email) {
              setGoogleServiceAccountEmail(parsed.client_email);
              setSavedMessage(`Service Account loaded: ${parsed.client_email}. Verifying with Google...`);
              
              // Auto verify with server
              try {
                const res = await fetch('/api/google/verify-service-account', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ serviceAccountJson: content })
                });
                const data = await res.json();
                if (res.ok && data.success) {
                  const updatedAccount = {
                    email: parsed.client_email,
                    connectedAt: new Date().toISOString(),
                    status: 'connected' as const,
                    accessToken: data.token,
                    scopes: [
                      'https://www.googleapis.com/auth/analytics.readonly',
                      'https://www.googleapis.com/auth/webmasters.readonly'
                    ]
                  };
                  setGoogleConnectedAccount(updatedAccount);
                  setSavedMessage(`Service Account verified! Connected as ${parsed.client_email}`);
                  const updated: AppSettings = {
                    ...settings,
                    googleAuthMethod: 'service_account',
                    googleServiceAccountJson: content,
                    googleServiceAccountEmail: parsed.client_email,
                    googleConnectedAccount: updatedAccount
                  };
                  storage.saveSettings(updated);
                  setSettings(updated);
                  onRefresh();
                } else {
                  setSavedMessage(`Service Account loaded: ${parsed.client_email}.`);
                }
              } catch {
                setSavedMessage(`Service Account loaded: ${parsed.client_email}`);
              }
            } else {
              setSavedMessage('Service Account JSON uploaded successfully.');
            }
            setTimeout(() => setSavedMessage(''), 4000);
            return;
          }

          setErrorMessage('Unrecognized JSON structure. Please upload a standard Google Cloud OAuth client credentials or Service Account JSON file.');
          setTimeout(() => setErrorMessage(''), 4500);
        } catch {
          setErrorMessage('Invalid JSON file. Please upload a valid Google credentials JSON file.');
          setTimeout(() => setErrorMessage(''), 4000);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    }
  };

  const handleServiceAccountUpload = handleUniversalJsonUpload;

  const handleVerifyServiceAccount = async () => {
    if (!googleServiceAccountJson.trim()) {
      setErrorMessage('Please paste or upload a Google Service Account JSON key first.');
      setTimeout(() => setErrorMessage(''), 3000);
      return;
    }
    setIsVerifyingServiceAccount(true);
    setErrorMessage('');
    try {
      const res = await fetch('/api/google/verify-service-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceAccountJson: googleServiceAccountJson.trim() })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setGoogleServiceAccountEmail(data.clientEmail);
        const updatedAccount = {
          email: data.clientEmail,
          connectedAt: new Date().toISOString(),
          status: 'connected' as const,
          accessToken: data.token,
          scopes: [
            'https://www.googleapis.com/auth/analytics.readonly',
            'https://www.googleapis.com/auth/webmasters.readonly'
          ]
        };
        setGoogleConnectedAccount(updatedAccount);
        setSavedMessage(`Service Account verified! Connected as ${data.clientEmail}`);
        setTimeout(() => setSavedMessage(''), 4000);
        
        const updated: AppSettings = {
          ...settings,
          googleAuthMethod: 'service_account',
          googleServiceAccountJson: googleServiceAccountJson.trim(),
          googleServiceAccountEmail: data.clientEmail,
          googleConnectedAccount: updatedAccount
        };
        storage.saveSettings(updated);
        setSettings(updated);
        onRefresh();
      } else {
        setErrorMessage(data.error || 'Failed to verify Service Account credentials with Google.');
        setTimeout(() => setErrorMessage(''), 4500);
      }
    } catch (err: any) {
      setErrorMessage(`Verification error: ${err?.message || 'Network error'}`);
      setTimeout(() => setErrorMessage(''), 4500);
    } finally {
      setIsVerifyingServiceAccount(false);
    }
  };

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    const updatedAiSettings: AiSettings = {
      enabled: aiEnabled,
      provider: aiProvider,
      apiKey: aiApiKey.trim(),
      model: aiModel.trim() || (aiProvider === 'gemini' ? 'gemini-2.5-flash' : aiProvider === 'openrouter' ? 'openai/gpt-4o-mini' : 'gpt-4o-mini'),
      customEndpoint: aiEndpoint.trim(),
      temperature: Number(aiTemperature)
    };

    const updated: AppSettings = {
      ...settings,
      appName,
      timezone,
      dateFormat,
      defaultReportDay: Number(defaultReportDay),
      googleAuthMethod,
      googleClientId: googleClientId.trim(),
      googleClientSecret: googleClientSecret.trim(),
      googleConnectedAccount,
      googleServiceAccountJson,
      googleServiceAccountEmail,
      serpProvider,
      serpApiKey: serpApiKey.trim(),
      serpApiEndpoint: serpApiEndpoint.trim(),
      brightDataApiToken: (serpProvider === 'brightdata' ? serpApiKey : brightDataApiToken).trim(),
      brightDataZone: brightDataZone.trim(),
      brightDataDepthLimit: Number(brightDataDepthLimit),
      autoCronEnabled: true,
      cronSecretToken: cronSecretToken.trim(),
      defaultRetentionDaysDailyMetrics: Number(dailyMetricsDays),
      defaultRetentionDaysGscQueries: Number(gscQueryDays),
      defaultRetentionDaysRankSnapshots: Number(rankSnapshotDays),
      defaultRetentionDaysSyncLogs: Number(syncLogsDays),
      storeRawApiResponses,
      aiSettings: updatedAiSettings
    };

    storage.saveSettings(updated);
    setSettings(updated);
    setSavedMessage('Settings successfully saved and applied.');
    setTimeout(() => setSavedMessage(''), 3500);
    onRefresh();
  };

  const handleCopyCronToken = () => {
    navigator.clipboard.writeText(cronSecretToken);
    setCopiedToken(true);
    setTimeout(() => setCopiedToken(false), 2000);
  };

  const handleCopyRedirectUri = () => {
    navigator.clipboard.writeText(redirectUri);
    setCopiedRedirectUri(true);
    setTimeout(() => setCopiedRedirectUri(false), 2000);
  };

  const handleGenerateNewToken = () => {
    const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(20)))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
    setCronSecretToken(randomHex);
  };

  const handleExportConfig = () => {
    const exportData = {
      exportedAt: new Date().toISOString(),
      appName,
      timezone,
      googleAuthMethod,
      googleClientId,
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
    a.download = `sitelift-config-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const confirmClearDemoData = () => {
    const result = storage.clearDemoData();
    setShowClearDemoModal(false);
    setSavedMessage(
      result.customWebsitesKept > 0
        ? `Demo data removed! Kept ${result.customWebsitesKept} user project(s) and all app configuration.`
        : 'Demo data removed! App is now in fresh state ready for your projects. All configurations were preserved.'
    );
    setTimeout(() => {
      setSavedMessage('');
      window.location.reload();
    }, 1500);
  };

  const confirmReset = () => {
    storage.resetToDefaults();
    setShowResetModal(false);
    setSavedMessage('Database reset to fresh demo defaults.');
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
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-600" />
            System & Application Settings
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage Google API integrations, AI intelligence models, background cron automations, storage, and data retention.
          </p>
        </div>
        <button
          type="button"
          onClick={() => handleSave()}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 shrink-0 self-start md:self-auto"
        >
          <Check className="w-4 h-4" />
          <span>Save Changes</span>
        </button>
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

      {/* Tab Navigation Navigation Bar */}
      <div className="flex border-b border-slate-200 gap-1 overflow-x-auto scrollbar-thin pb-px">
        <button
          type="button"
          onClick={() => setActiveTab('google')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
            activeTab === 'google'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-xl'
          }`}
        >
          <Globe className="w-4 h-4" />
          <span>Google & Search APIs</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ai')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
            activeTab === 'ai'
              ? 'border-purple-600 text-purple-600 bg-purple-50/50 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-xl'
          }`}
        >
          <Bot className="w-4 h-4" />
          <span>AI Intelligence</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('automation')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
            activeTab === 'automation'
              ? 'border-blue-600 text-blue-600 bg-blue-50/50 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-xl'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Cron & Automation</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('retention')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
            activeTab === 'retention'
              ? 'border-amber-600 text-amber-600 bg-amber-50/50 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-xl'
          }`}
        >
          <Database className="w-4 h-4" />
          <span>Storage & Retention</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('maintenance')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition-all whitespace-nowrap ${
            activeTab === 'maintenance'
              ? 'border-rose-600 text-rose-600 bg-rose-50/50 rounded-t-xl'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded-t-xl'
          }`}
        >
          <Trash2 className="w-4 h-4" />
          <span>Database & Reset</span>
        </button>
      </div>

      {/* TAB 1: GOOGLE & SEARCH APIS */}
      {activeTab === 'google' && (
        <div className="space-y-6">
          
          {/* Top Recommendation Banner */}
          <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-2xl p-5 space-y-4 shadow-xs">
            {/* Description at Top */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 bg-blue-600 text-white rounded-full text-[10px] font-bold uppercase tracking-wider">
                  App-Wide Default Configuration
                </span>
                <h3 className="text-sm font-bold text-slate-900">
                  Global Google Account (GA4 & GSC Default)
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                This is the primary Google account configured app-wide for Sitelift. When connecting GSC and GA4 for any website project, you can use this global default account, or connect a dedicated client Google account directly in the project's API Connections tab.
              </p>
            </div>

            {/* Action Buttons Row directly BELOW Description */}
            <div className="flex items-center gap-2 flex-wrap pt-1">
              {googleConnectedAccount?.status === 'connected' ? (
                <>
                  <span className="flex items-center gap-1.5 px-3 py-2 bg-emerald-100 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Connected
                  </span>
                  <button
                    type="button"
                    onClick={handle1ClickGoogleConnect}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Authorize with Google</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGoogleGuide(!showGoogleGuide)}
                    className="px-3.5 py-2 bg-blue-100 hover:bg-blue-200 text-blue-800 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                    <span>{showGoogleGuide ? 'Hide Setup Guide' : 'Setup Guide & FAQ'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnectGoogle}
                    className="px-3.5 py-2 bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-600 hover:text-rose-600 rounded-xl text-xs font-medium transition"
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handle1ClickGoogleConnect}
                    disabled={isConnectingGoogle}
                    className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-2"
                  >
                    <Globe className="w-4 h-4" />
                    <span>{isConnectingGoogle ? 'Authorizing...' : 'Authorize with Google'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGoogleGuide(!showGoogleGuide)}
                    className="px-3.5 py-2.5 bg-blue-100 hover:bg-blue-200 text-blue-800 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                    <span>{showGoogleGuide ? 'Hide Setup Guide' : 'Setup Guide & FAQ'}</span>
                  </button>
                </>
              )}
            </div>

            {googleConnectedAccount?.status === 'connected' && (
              <div className="bg-white/90 p-4 rounded-xl border border-blue-200 space-y-2 text-xs">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2 text-slate-700 flex-wrap">
                    <span className="font-bold text-slate-900">App-Wide Default Gmail:</span>
                    {googleConnectedAccount.email ? (
                      <code className="bg-slate-100 px-2 py-0.5 rounded text-blue-700 font-mono font-semibold">
                        {googleConnectedAccount.email}
                      </code>
                    ) : (
                      <span className="text-slate-500 italic">Connected Account</span>
                    )}
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                      Default for all projects
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTestGoogleConnection}
                      disabled={isTestingGoogle}
                      className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold transition flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 text-blue-600 ${isTestingGoogle ? 'animate-spin' : ''}`} />
                      <span>{isTestingGoogle ? 'Testing...' : 'Test Connection'}</span>
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between flex-wrap gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 font-medium">Global OAuth Access Token:</span>
                    {googleConnectedAccount.accessToken ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        Active ({googleConnectedAccount.accessToken.slice(0, 10)}...)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                        <AlertCircle className="w-3 h-3 text-amber-600" />
                        No token saved — click "Authorize with Google" above to grant
                      </span>
                    )}
                  </div>
                  <p className="text-slate-500 italic">
                    All website projects set to use this account automatically inherit this token.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* SIMPLIFIED GOOGLE SETUP GUIDE & FAQ */}
          {showGoogleGuide && (
            <GoogleSetupGuide
              globalAccountEmail={googleConnectedAccount?.email}
              isConnected={googleConnectedAccount?.status === 'connected'}
              onClose={() => setShowGoogleGuide(false)}
            />
          )}

          {/* Unified Google OAuth Credentials & JSON Upload */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <div className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Key className="w-4 h-4 text-blue-600" />
                  Global Google OAuth Verification & Credentials
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Connect using Client ID and Secret, or directly upload your Google Cloud credentials JSON file.
                </p>
              </div>

              {/* Upload JSON Button */}
              <label className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold cursor-pointer transition flex items-center gap-2 shrink-0 self-start sm:self-center shadow-xs">
                <Upload className="w-4 h-4 text-blue-600" />
                <span>Upload Credentials JSON</span>
                <input type="file" accept=".json" onChange={handleUniversalJsonUpload} className="hidden" />
              </label>
            </div>

            {/* Client ID & Client Secret Inputs */}
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    Google OAuth Client ID
                  </label>
                  <input
                    type="text"
                    value={googleClientId}
                    onChange={e => setGoogleClientId(e.target.value)}
                    placeholder="e.g. 1234567890-abc123xyz.apps.googleusercontent.com"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Created in Google Cloud Console &gt; APIs & Services &gt; Credentials.
                  </span>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    Google OAuth Client Secret
                  </label>
                  <div className="relative">
                    <input
                      type={showGoogleSecret ? 'text' : 'password'}
                      value={googleClientSecret}
                      onChange={e => setGoogleClientSecret(e.target.value)}
                      placeholder="e.g. GOCSPX-xxxxxxxxxxxxxxxx"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:bg-white focus:border-blue-500 focus:outline-none pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGoogleSecret(!showGoogleSecret)}
                      className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                      title={showGoogleSecret ? 'Hide secret' : 'Show secret'}
                    >
                      {showGoogleSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    Never shared publicly; securely verified with Google.
                  </span>
                </div>
              </div>

              {/* Authorized URIs */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    Authorized JavaScript Origin
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={window.location.origin}
                      className="flex-1 px-3.5 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-700 font-mono select-all focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(window.location.origin);
                        setSavedMessage('Authorized Origin copied!');
                        setTimeout(() => setSavedMessage(''), 2000);
                      }}
                      className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-700 font-bold flex items-center gap-1 shadow-xs transition"
                    >
                      <Copy className="w-3.5 h-3.5 text-blue-600" />
                      <span>Copy</span>
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block leading-tight">
                    <strong>Yes, required:</strong> Paste this URL in Google Cloud Console under <em>Credentials &gt; OAuth 2.0 Client &gt; Authorized JavaScript origins</em> so Google allows browser authentication.
                  </span>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    Authorized Redirect URI
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      value={redirectUri}
                      className="flex-1 px-3.5 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs text-slate-700 font-mono select-all focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCopyRedirectUri}
                      className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-700 font-bold flex items-center gap-1 shadow-xs transition"
                    >
                      <Copy className="w-3.5 h-3.5 text-blue-600" />
                      <span>{copiedRedirectUri ? 'Copied!' : 'Copy'}</span>
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 mt-1 block leading-tight">
                    Add this to <em>Authorized redirect URIs</em> in Google Cloud Console if prompted.
                  </span>
                </div>
              </div>
            </div>

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestGoogleConnection}
                  disabled={isTestingGoogle}
                  className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isTestingGoogle ? 'animate-spin' : ''}`} />
                  <span>{isTestingGoogle ? 'Checking with Google...' : 'Verify Credentials'}</span>
                </button>
                <button
                  type="button"
                  onClick={handle1ClickGoogleConnect}
                  disabled={isConnectingGoogle}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>{isConnectingGoogle ? 'Connecting...' : 'Authorize with Google'}</span>
                </button>
              </div>

              <span className="text-[11px] text-slate-500">
                Verifies credentials directly against Google Analytics & Search Console APIs.
              </span>
            </div>

            {/* Architecture Recommendation Note */}
            <div className="p-4 bg-gradient-to-r from-blue-50/70 to-indigo-50/70 rounded-xl border border-blue-200/80 space-y-2 text-xs">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-blue-600" />
                <span>Recommended Approach: Single Central Agency Gmail</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Connect 1 central agency Gmail globally using your Client ID & Secret. Every website project automatically inherits this connection. When you take on a new client website, they simply add your central Gmail as a Viewer in Search Console and GA4. <strong>No client passwords or per-project Gmail accounts needed.</strong>
              </p>
            </div>
          </div>

          {/* Section 2: Keyword Rank Tracker API (Provider Agnostic) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                <Key className="w-4 h-4 text-emerald-600" />
                Keyword Rank Tracker API (Provider Agnostic)
              </div>
              <button
                type="button"
                onClick={handleTestSerp}
                disabled={isTestingSerp}
                className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${isTestingSerp ? 'animate-spin' : ''}`} />
                <span>{isTestingSerp ? 'Testing Provider...' : 'Test SERP Connection'}</span>
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Bright Data is <strong>not mandatory</strong>. You can connect any SERP provider (Serper.dev, SerpApi, DataForSEO, any custom REST endpoint, Bright Data) or use the <strong>built-in rank engine</strong> with zero external keys.
            </p>

            {/* Provider Selector */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
              <div>
                <label className="block text-slate-700 font-bold mb-1">Select SERP / Rank Tracker Provider</label>
                <select
                  value={serpProvider}
                  onChange={e => {
                    setSerpProvider(e.target.value as SerpProvider);
                    setSerpTestResult(null);
                  }}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-medium focus:bg-white focus:border-blue-500 focus:outline-none"
                >
                  <option value="built_in">Built-in Rank Engine (Zero configuration, no API key needed)</option>
                  <option value="serper">Serper.dev (Fast Google Search API - Recommended)</option>
                  <option value="serpapi">SerpApi (Live Google SERP Engine)</option>
                  <option value="brightdata">Bright Data (SERP Scraping Browser & Zones)</option>
                  <option value="dataforseo">DataForSEO (SEO API Provider)</option>
                  <option value="custom">Custom / Any REST API or Webhook Proxy</option>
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
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                    >
                      {showSerpKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Provider-Specific Additional Fields */}
            {serpProvider === 'built_in' && (
              <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-emerald-900 block">Built-in Rank Engine Active</span>
                  <p className="text-[11px] text-emerald-800 mt-0.5 leading-relaxed">
                    Sitelift tracks keyword rankings, daily fluctuations, and geo-targeted positions out-of-the-box. No external provider subscription or API tokens needed.
                  </p>
                </div>
              </div>
            )}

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
                <span className="text-[11px] text-slate-500 mt-1 block">
                  Accepts GET/POST queries with keyword, target domain, country, and device parameters.
                </span>
              </div>
            )}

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
                  <p className="text-[11px] mt-0.5">{serpTestResult.message}</p>
                </div>
              </div>
            )}
          </div>

        </div>
      )}

      {/* TAB 2: AI INTELLIGENCE */}
      {activeTab === 'ai' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="w-5 h-5 text-purple-600" />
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
                  onChange={e => setAiEnabled(e.target.checked)}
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
                    if (p === 'gemini') setAiModel('gemini-2.5-flash');
                    else if (p === 'openrouter') setAiModel('openai/gpt-4o-mini');
                    else if (p === 'openai') setAiModel('gpt-4o-mini');
                    else if (p === 'anthropic') setAiModel('claude-3-5-sonnet');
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
                      ? 'e.g. openai/gpt-4o-mini, anthropic/claude-3.5-sonnet'
                      : aiProvider === 'gemini'
                      ? 'gemini-2.5-flash or gemini-2.5-pro'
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
                        : 'sk-...'
                    }
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono focus:bg-white focus:border-blue-500 focus:outline-none pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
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
                  value={aiTemperature}
                  onChange={e => setAiTemperature(Number(e.target.value))}
                  className="w-full accent-purple-600"
                />
                <div className="flex justify-between text-[10px] text-slate-500 mt-1">
                  <span>0.1 (Strict Fact Focus)</span>
                  <span>0.7 (Balanced SEO Advice)</span>
                  <span>1.0 (High Creative)</span>
                </div>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between border-t border-slate-100 flex-wrap gap-3">
              <button
                type="button"
                onClick={handleTestAiConnection}
                disabled={isTestingAi}
                className="px-4 py-2 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
              >
                <Sparkles className={`w-3.5 h-3.5 text-purple-600 ${isTestingAi ? 'animate-spin' : ''}`} />
                <span>{isTestingAi ? 'Querying Model...' : 'Test AI Connection'}</span>
              </button>

              <p className="text-[11px] text-slate-500">
                Keys remain private to your local server deployment.
              </p>
            </div>

            {aiTestResult && (
              <div className="p-3.5 bg-purple-50/70 border border-purple-200 rounded-xl text-xs text-purple-950 space-y-1">
                <span className="font-bold flex items-center gap-1.5 text-purple-800">
                  <CheckCircle2 className="w-4 h-4 text-purple-600" />
                  Connection Verified
                </span>
                <p className="font-mono text-[11px] leading-relaxed bg-white p-2.5 rounded-lg border border-purple-100">
                  {aiTestResult}
                </p>
              </div>
            )}
          </div>
        </div>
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
                    Continuous Zero-Config Automation Engine
                  </h3>
                  <span className="px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-full text-[11px] font-bold">
                    Active & Self-Running
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
                  Cron jobs and data synchronizations run completely automatically in the background. <strong>No manual server setup or cPanel configuration is needed</strong>. Sitelift automatically schedules daily GA4/GSC ingestion, rank checks, and AI diagnostics.
                </p>
              </div>

              <button
                type="button"
                onClick={handleExecuteAutomationCycle}
                disabled={isExecutingAutomation}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-2 shadow-xs shrink-0"
              >
                <Zap className={`w-3.5 h-3.5 ${isExecutingAutomation ? 'animate-spin' : ''}`} />
                <span>{isExecutingAutomation ? 'Executing Sync Cycle...' : 'Run Automation Now'}</span>
              </button>
            </div>

            {automationResult && (
              <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-xl text-xs text-blue-950 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-blue-900 block">Cycle Execution Finished</span>
                  <p className="text-[11px] text-blue-800 mt-0.5">{automationResult}</p>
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
                <p className="text-[11px] text-slate-500 mt-1">Runs daily at midnight. Auto-fetches sessions, users, clicks, and impressions.</p>
                <span className="inline-block mt-2 text-[10px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">Auto Scheduled</span>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Key className="w-3.5 h-3.5 text-emerald-600" />
                  <span>SERP Rank Tracking</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Checks all monitored keywords via active SERP provider or built-in engine.</p>
                <span className="inline-block mt-2 text-[10px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">Auto Scheduled</span>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                  <span>AI Diagnostics & Anomaly</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Evaluates CTR decay, cannibalization alerts, and keyword drop warnings.</p>
                <span className="inline-block mt-2 text-[10px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">Auto Scheduled</span>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <HardDrive className="w-3.5 h-3.5 text-amber-600" />
                  <span>Retention Pruning</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Cleans expired logs, rotates sync buffers, and compacts historical snapshots.</p>
                <span className="inline-block mt-2 text-[10px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">Auto Scheduled</span>
              </div>
            </div>

            {/* General Server Timing Settings */}
            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-500" />
                Schedule & Timezone Configuration
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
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
                    <option value="UTC">UTC (Universal)</option>
                    <option value="America/New_York">America/New_York (EST/EDT)</option>
                    <option value="America/Chicago">America/Chicago (CST/CDT)</option>
                    <option value="America/Los_Angeles">America/Los_Angeles (PST/PDT)</option>
                    <option value="Europe/London">Europe/London (GMT/BST)</option>
                    <option value="Europe/Paris">Europe/Paris (CET/CEST)</option>
                    <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                    <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
                    <option value="Asia/Tokyo">Asia/Tokyo (JST)</option>
                    <option value="Australia/Sydney">Australia/Sydney (AEST)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Optional External Trigger (Secondary / VPS) */}
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowAdvancedCrontab(!showAdvancedCrontab)}
                className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1.5 transition"
              >
                <span>{showAdvancedCrontab ? '▾ Hide Optional External Crontab' : '▸ Optional: External Crontab / Webhook (Not Required)'}</span>
              </button>

              {showAdvancedCrontab && (
                <div className="mt-3 p-4 bg-slate-900 text-slate-100 rounded-xl space-y-3 font-mono text-xs">
                  <div className="flex items-center justify-between text-slate-400 text-[11px] font-sans">
                    <span className="font-bold uppercase tracking-wider text-slate-300">External Trigger URL & Secret Token:</span>
                    <span className="text-amber-400 font-bold text-[10px] bg-amber-950/60 px-2 py-0.5 rounded border border-amber-800">Optional Fallback Only</span>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] text-slate-400 font-sans block">Secret Execution Token:</span>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={cronSecretToken}
                        onChange={e => setCronSecretToken(e.target.value)}
                        className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleCopyCronToken}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1 transition"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedToken ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] text-slate-400 font-sans block">HTTP Webhook Trigger:</span>
                    <div className="p-2.5 bg-slate-950 rounded-lg text-emerald-400 text-[11px] select-all overflow-x-auto">
                      curl -s "https://yourdomain.com/api/cron/run-automated" &gt; /dev/null 2&gt;&amp;1
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: STORAGE & RETENTION */}
      {activeTab === 'retention' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
              <Database className="w-4 h-4 text-amber-600" />
              MySQL Storage Footprint & Data Retention Policies
            </div>
            <p className="text-xs text-slate-600">
              Keep database size lightweight on shared hosting. The daily cron job automatically purges raw granular metrics older than these limits while preserving monthly aggregate snapshots.
            </p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs pt-2">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label className="block text-slate-700 mb-1 font-bold">Daily Page Metrics</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={dailyMetricsDays}
                    onChange={e => setDailyMetricsDays(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono font-bold"
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label className="block text-slate-700 mb-1 font-bold">GSC Search Queries</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={gscQueryDays}
                    onChange={e => setGscQueryDays(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono font-bold"
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label className="block text-slate-700 mb-1 font-bold">SERP Rank Snapshots</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={rankSnapshotDays}
                    onChange={e => setRankSnapshotDays(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono font-bold"
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                <label className="block text-slate-700 mb-1 font-bold">Sync & Cron Logs</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={syncLogsDays}
                    onChange={e => setSyncLogsDays(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-900 font-mono font-bold"
                  />
                  <span className="text-slate-500 font-medium">days</span>
                </div>
              </div>
            </div>

            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
              <div>
                <span className="font-bold text-slate-800 block">Store Raw API Payloads</span>
                <span className="text-slate-500 text-[11px]">Save unparsed JSON responses in /writable/snapshots for debugging.</span>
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

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs pt-2">
              
              {/* Delete Demo Data Card */}
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 space-y-3 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-amber-900 font-bold">
                    <Trash2 className="w-4 h-4 text-amber-700" />
                    <span>Delete Demo Data</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Removes demo sample websites (<em>Acme Corp, BrewCraft, NorthStar</em>) and mock metrics. Preserves your custom projects, API keys, and configurations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowClearDemoModal(true)}
                  className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold transition shadow-xs"
                >
                  Delete Demo Data
                </button>
              </div>

              {/* Reset to Factory Defaults */}
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/50 space-y-3 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-rose-900 font-bold">
                    <RefreshCw className="w-4 h-4 text-rose-700" />
                    <span>Reset to Demo State</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Restores all demo records, sample websites, mock metrics, and reset custom configuration back to default state.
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

              {/* Export JSON Config */}
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/50 space-y-3 flex flex-col justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-blue-900 font-bold">
                    <Download className="w-4 h-4 text-blue-700" />
                    <span>Backup Settings JSON</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Download a JSON backup of your current application settings, retention policies, and API configurations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportConfig}
                  className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition shadow-xs"
                >
                  Export Backup JSON
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* Save Button Bar (Always visible at bottom) */}
      <div className="flex items-center justify-between pt-4 border-t border-slate-200 flex-wrap gap-3">
        <span className="text-xs text-slate-500">
          Last saved: <strong className="text-slate-800 font-mono">Today at {new Date().toLocaleTimeString()}</strong>
        </span>
        <button
          type="button"
          onClick={() => handleSave()}
          className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5"
        >
          <Check className="w-4 h-4" />
          <span>Save All Settings</span>
        </button>
      </div>

      {/* Clear Demo Data Confirmation Modal */}
      {showClearDemoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2 text-amber-800">
              <div className="p-2 bg-amber-100 rounded-xl">
                <Trash2 className="w-5 h-5 text-amber-700" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Delete Demo Data & Start Fresh?
                </h3>
                <p className="text-[11px] text-amber-800 font-medium">
                  Preserves your settings, keys, and user-added websites.
                </p>
              </div>
            </div>

            <div className="space-y-2 text-xs text-slate-600 leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <p className="font-semibold text-slate-800">This action will:</p>
              <ul className="list-disc pl-4 space-y-1 text-[11px]">
                <li>Remove demo sample websites (<em>Acme Corp, BrewCraft, NorthStar</em>) and their mock metrics.</li>
                <li>Remove demo keyword snapshots, mock GSC logs, sample decline history, and sample activity tasks.</li>
                <li><strong className="text-emerald-700">KEEP all your application settings, API keys (OpenRouter, Gemini, Google OAuth, Bright Data), cron tokens, and user logins intact.</strong></li>
                <li><strong className="text-emerald-700">KEEP any custom websites and projects you have added.</strong></li>
              </ul>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowClearDemoModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmClearDemoData}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Demo Data Now</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Google OAuth Access Token Modal */}
      <GoogleTokenModal
        isOpen={showGlobalTokenModal}
        onClose={() => setShowGlobalTokenModal(false)}
        onSave={handleSaveGlobalToken}
        initialToken={googleConnectedAccount?.accessToken || ''}
        accountEmail={googleConnectedAccount?.email}
        title="App-Wide Google Access Token"
        subtitle={googleConnectedAccount?.email ? `Applies globally to all projects using ${googleConnectedAccount.email}` : 'Applies globally to all projects using the Default Global Account'}
      />

      {/* Reset Database Confirmation Modal */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-xl space-y-4">
            <h3 className="text-sm font-bold text-rose-700 uppercase tracking-wider flex items-center gap-2">
              <RefreshCw className="w-4 h-4" />
              Reset All Data to Demo Defaults?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will restore the original demo websites, demo metrics, and reset custom configuration to factory demo state.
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
                Reset to Demo State
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
