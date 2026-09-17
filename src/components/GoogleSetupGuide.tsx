import React, { useState } from 'react';
import { 
  Globe, 
  Key, 
  Copy, 
  Check, 
  ChevronRight, 
  HelpCircle, 
  FileText, 
  CheckCircle2, 
  Sparkles,
  X
} from 'lucide-react';

interface GoogleSetupGuideProps {
  globalAccountEmail?: string;
  isConnected?: boolean;
  onClose?: () => void;
  compact?: boolean;
}

export const GoogleSetupGuide: React.FC<GoogleSetupGuideProps> = ({
  globalAccountEmail = 'Not configured',
  isConnected = false,
  onClose,
  compact = false
}) => {
  const [activeStep, setActiveStep] = useState<number>(1);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedTemplate, setCopiedTemplate] = useState(false);

  const inviteEmail = globalAccountEmail !== 'Not configured' && globalAccountEmail ? globalAccountEmail : 'your-agency@gmail.com';

  const clientInvitationTemplate = `Subject: Quick Access Request for Google Search Console & GA4 Reporting

Hi there,

To pull your website performance metrics and keyword rankings into our SEO dashboard, could you please add our reporting account as a Viewer in your Google tools?

1. Google Search Console:
   - Go to Settings > Users and permissions
   - Click "Add user"
   - Enter email: ${inviteEmail}
   - Permission: Full or Restricted

2. Google Analytics 4 (GA4):
   - Go to Admin > Property Access Management
   - Click "+" > "Add users"
   - Enter email: ${inviteEmail}
   - Role: Viewer

No passwords or billing access needed. Let me know once added and we will sync your reports!`;

  const handleCopyEmail = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(inviteEmail);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2000);
  };

  const handleCopyTemplate = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigator.clipboard.writeText(clientInvitationTemplate);
    setCopiedTemplate(true);
    setTimeout(() => setCopiedTemplate(false), 2000);
  };

  return (
    <div className="bg-gradient-to-br from-white to-slate-50 border border-slate-200 rounded-2xl p-5 md:p-6 shadow-xs space-y-6 animate-in fade-in duration-150">
      
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-blue-600" />
              Global Google Auth Guide
            </span>
            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${
              isConnected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}>
              <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-600' : 'bg-amber-500 animate-pulse'}`} />
              {isConnected ? `Global Account: ${globalAccountEmail}` : 'Global Google Account Not Configured'}
            </span>
          </div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Globe className="w-4 h-4 text-blue-600" />
            Simple Global Google Setup: How GA4 & GSC Work Across All Projects
          </h2>
          <p className="text-xs text-slate-500 leading-relaxed max-w-3xl">
            Sitelift enforces a <strong>single global Google account</strong> (your central agency Gmail). Every website project automatically queries Google APIs using this authorized Gmail—eliminating per-project Google sign-ins and passwords.
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition shrink-0 self-start sm:self-center"
            title="Close Setup Guide"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 3 Step Interactive Progress Pills */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setActiveStep(1)}
          className={`p-3.5 rounded-xl border text-left transition-all flex items-start gap-3 ${
            activeStep === 1 
              ? 'bg-blue-50/80 border-blue-500 shadow-xs ring-1 ring-blue-500' 
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
            activeStep === 1 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
          }`}>
            1
          </div>
          <div>
            <div className="text-xs font-bold text-slate-900">1. Global Google Account</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Enter Client ID, Secret & Central Gmail</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveStep(2)}
          className={`p-3.5 rounded-xl border text-left transition-all flex items-start gap-3 ${
            activeStep === 2 
              ? 'bg-blue-50/80 border-blue-500 shadow-xs ring-1 ring-blue-500' 
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
            activeStep === 2 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
          }`}>
            2
          </div>
          <div>
            <div className="text-xs font-bold text-slate-900">2. Link GA4 & GSC IDs</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Use Auto-Match or enter property/site identifiers</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveStep(3)}
          className={`p-3.5 rounded-xl border text-left transition-all flex items-start gap-3 ${
            activeStep === 3 
              ? 'bg-blue-50/80 border-blue-500 shadow-xs ring-1 ring-blue-500' 
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
            activeStep === 3 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
          }`}>
            3
          </div>
          <div>
            <div className="text-xs font-bold text-slate-900">3. Client Delegation (Viewer Role)</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Clients invite your global Gmail with no passwords needed</div>
          </div>
        </button>
      </div>

      {/* STEP 1 DETAIL: CONNECT GLOBAL GOOGLE ACCOUNT */}
      {activeStep === 1 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 animate-in fade-in duration-150">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold">1</span>
              Step 1: Set Up Your Global Google Account (Gmail)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              You configure this once. Every website project automatically queries Google Analytics & Search Console through this single central account.
            </p>
          </div>

          <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-blue-950 text-xs flex items-center gap-1.5">
                <Key className="w-4 h-4 text-blue-600" />
                Agency Central Gmail Model
              </span>
              <span className="text-[10px] bg-blue-200 text-blue-900 font-bold px-2 py-0.5 rounded-full">
                Simple & Recommended
              </span>
            </div>
            <p className="text-slate-600 leading-relaxed text-[11px]">
              You only need your Google Cloud OAuth <strong>Client ID</strong>, <strong>Client Secret</strong>, and your <strong>Agency Gmail</strong> address.
            </p>
            <div className="bg-white p-3 rounded-lg border border-blue-100 text-[11px] text-blue-900 space-y-2 font-medium">
              <div className="flex items-center gap-1.5 text-emerald-700 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                1 single agency Gmail account for all client projects
              </div>
              <div className="flex items-center gap-1.5 text-slate-600">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Clients invite your Gmail as a Viewer in their Search Console & GA4
              </div>
              <div className="flex items-center gap-1.5 text-slate-600">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                No client passwords or per-website credentials needed
              </div>
            </div>
          </div>

          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs text-slate-700">
            <span className="text-[11px]">
              Active Global Account: <strong className="font-mono text-blue-700">{globalAccountEmail}</strong>
            </span>
            <button
              type="button"
              onClick={() => setActiveStep(2)}
              className="text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1 text-[11px]"
            >
              <span>Next: Link Website IDs</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2 DETAIL: LINK WEBSITE IDENTIFIERS */}
      {activeStep === 2 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 animate-in fade-in duration-150">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold">2</span>
              Step 2: Link Each Project's GA4 Property & Search Console Domain
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              No need to connect Google accounts per project. Simply enter the GA4 Property ID and GSC Site URL for each website.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {/* GA4 Property */}
            <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/30 space-y-2">
              <div className="font-bold text-amber-950 flex items-center gap-1.5">
                <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-md font-mono text-[10px] font-black">GA4</span>
                <span>Google Analytics 4 Property ID</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                The numeric ID of your analytics property (e.g., <code className="font-mono font-bold text-amber-900">properties/123456789</code> or <code className="font-mono font-bold text-amber-900">123456789</code>).
              </p>
              <div className="p-2.5 bg-white border border-amber-200/80 rounded-lg space-y-1">
                <span className="text-[10px] text-slate-500 uppercase tracking-wider font-bold block">Where to find it:</span>
                <p className="text-[11px] text-slate-800">
                  Open Google Analytics &gt; <strong>Admin</strong> &gt; Under Property, click <strong>Property Details</strong>. Copy the numeric <strong>Property ID</strong>.
                </p>
              </div>
            </div>

            {/* Search Console */}
            <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/30 space-y-2">
              <div className="font-bold text-blue-950 flex items-center gap-1.5">
                <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-md font-mono text-[10px] font-black">GSC</span>
                <span>Search Console Site URL Identifier</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Use <code className="bg-blue-100 px-1 py-0.5 rounded text-blue-900 font-bold font-mono">sc-domain:example.com</code> for domain properties, or <code className="bg-blue-100 px-1 py-0.5 rounded text-blue-900 font-bold font-mono">https://example.com/</code> for URL prefix properties.
              </p>
              <div className="p-2.5 bg-white border border-blue-200/80 rounded-lg space-y-1">
                <span className="text-[10px] text-slate-500 uppercase tracking-wider font-bold block">Where to find it:</span>
                <p className="text-[11px] text-slate-800">
                  Open Google Search Console &gt; Check the property selector dropdown in the top-left navigation.
                </p>
              </div>
            </div>
          </div>

          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Quick Setup:</strong> Click the <strong>"Auto-Match Domain"</strong> button in any project's API Connections tab to pre-fill both fields automatically.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveStep(3)}
              className="text-emerald-800 hover:text-emerald-950 font-bold flex items-center gap-1 text-[11px] shrink-0"
            >
              <span>Next: Client Delegation</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3 DETAIL: CLIENT DELEGATION */}
      {activeStep === 3 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 animate-in fade-in duration-150">
          <div className="border-b border-slate-100 pb-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-xs font-bold">3</span>
              Step 3: Client Delegation (How Clients Grant Access)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              You never need to ask clients for their Google passwords. They simply invite your global Gmail account as a Viewer.
            </p>
          </div>

          {/* Quick Copy Email & Template Box */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block">
                  Your Global Gmail to Invite:
                </span>
                <code className="text-xs font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded border border-slate-200 mt-1 inline-block">
                  {inviteEmail}
                </code>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  className="px-3.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-xs"
                >
                  {copiedEmail ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-blue-600" />}
                  <span>{copiedEmail ? 'Email Copied!' : 'Copy Email'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyTemplate}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-xs"
                >
                  {copiedTemplate ? <Check className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                  <span>{copiedTemplate ? 'Template Copied!' : 'Copy Client Email Template'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* 2 Step Delegation Actions for Client */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-3.5 bg-blue-50/50 border border-blue-100 rounded-xl space-y-2">
              <div className="font-bold text-blue-900 flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-blue-200 text-blue-800 flex items-center justify-center text-[10px] font-bold">1</span>
                <span>In Google Search Console:</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Client visits <strong>Settings</strong> &gt; <strong>Users and permissions</strong> &gt; Clicks <strong>Add user</strong> &gt; Enters <code className="font-mono text-blue-800 font-bold">{inviteEmail}</code> with <strong>Full</strong> or <strong>Restricted</strong> permission.
              </p>
            </div>

            <div className="p-3.5 bg-amber-50/50 border border-amber-100 rounded-xl space-y-2">
              <div className="font-bold text-amber-900 flex items-center gap-1.5">
                <span className="w-4 h-4 rounded-full bg-amber-200 text-amber-800 flex items-center justify-center text-[10px] font-bold">2</span>
                <span>In Google Analytics 4:</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Client visits <strong>Admin</strong> &gt; <strong>Property Access Management</strong> &gt; Clicks <strong>+</strong> &gt; <strong>Add users</strong> &gt; Enters <code className="font-mono text-blue-800 font-bold">{inviteEmail}</code> with <strong>Viewer</strong> role.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Frequently Asked Questions */}
      <div className="space-y-2 pt-2 border-t border-slate-200 text-xs">
        <div className="font-bold text-slate-800 flex items-center gap-1.5 text-xs">
          <HelpCircle className="w-4 h-4 text-slate-500" />
          <span>Frequently Asked Questions</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
            <div className="font-bold text-slate-800 text-[11px]">Do I need separate Google accounts per project?</div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              No. You configure one central agency Google account. When you onboard a new website, your client simply adds your single Gmail address as a Viewer in their Google Search Console and GA4.
            </p>
          </div>

          <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-1">
            <div className="font-bold text-slate-800 text-[11px]">What happens if the Connection Check fails?</div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              If an error occurs, the test badge turns red and displays the exact reason (e.g. client has not yet added your email as Viewer, or the property ID is incorrect).
            </p>
          </div>
        </div>
      </div>

    </div>
  );
};
