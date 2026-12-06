import React, { useEffect, useRef, useState } from 'react';
import {
  Menu,
  Globe,
  ChevronDown,
  Plus,
  Pencil
} from 'lucide-react';
import { Website } from '../types';
import { can } from '../services/permissions';
import { storage } from '../services/storage';
import type { AppTab } from '../utils/router';

interface TopHeaderProps {
  activeTab: AppTab;
  onOpenMobileSidebar: () => void;
  websites: Website[];
  activeWebsite: Website | undefined;
  onSelectWebsite: (id: string) => void;
  onNavigateToTab: (tab: AppTab) => void;
}

const TAB_METADATA: Record<AppTab, { title: string; subtitle: string; category: string }> = {
  dashboard: {
    title: 'Overview Dashboard',
    subtitle: 'High-level traffic, organic clicks, SERP ranks, and urgent action items',
    category: 'SEO Intelligence'
  },
  optimization_pipeline: {
    title: 'Optimization Pipeline',
    subtitle: 'Track optimized pages, multi-activity milestone dates, and verify before-and-after traffic lift',
    category: 'SEO Intelligence'
  },
  declining_pages: {
    title: 'Declining Pages Analysis',
    subtitle: 'Decay detection, root cause diagnostics, and traffic recovery planner',
    category: 'SEO Intelligence'
  },
  all_pages: {
    title: 'All Submitted Pages',
    subtitle: 'Google Search Console index coverage, crawl diagnostics, and zero-traffic discovery',
    category: 'SEO Intelligence'
  },
  keywords: {
    title: 'Keyword Tracking & SERP',
    subtitle: 'Keyword tracking API rank updates, position trends, and search features',
    category: 'SEO Intelligence'
  },
  insights: {
    title: 'Diagnostic Insights',
    subtitle: 'Automated heuristics identifying quick-win pages and keyword cannibalization',
    category: 'SEO Intelligence'
  },
  ai_visibility: {
    title: 'AI & Search Visibility',
    subtitle: 'AI Overviews & AI Mode, visits from AI assistants, branded search and Discover, News, Image & Video',
    category: 'SEO Intelligence'
  },
  activities: {
    title: 'Monthly Activity Planner',
    subtitle: 'Actionable SEO sprints, content refreshes, and technical fixes',
    category: 'Execution & Strategy'
  },
  reports: {
    title: 'Executive Monthly Reports',
    subtitle: 'Executive summaries, traffic matrices, and printable HTML snapshots',
    category: 'Execution & Strategy'
  },
  connections: {
    title: 'Google API Integrations',
    subtitle: 'Google Analytics 4 & Search Console credentials and sync status',
    category: 'Execution & Strategy'
  },
  websites: {
    title: 'Website Portfolio',
    subtitle: 'Manage monitored domains, decay thresholds, country & device settings',
    category: 'System & Tools'
  },
  category_rules: {
    title: 'Category & Classification Rules',
    subtitle: 'Assign regex, glob wildcards, and custom page classifications',
    category: 'System & Tools'
  },
  sync_logs: {
    title: 'Logs',
    subtitle: 'Sync and scheduler runs, user activity and errors in one place',
    category: 'System & Tools'
  },
  deployment: {
    title: 'App Updates',
    subtitle: 'Update Sitelift from a GitHub release or commit, with automatic backup and one-click rollback',
    category: 'System & Tools'
  },
  users: {
    title: 'User Management',
    subtitle: 'Manage team access, role-based permissions, website assignments, and credentials',
    category: 'System & Tools'
  },
  code_package: {
    title: 'PHP 8.2+ Deployment Package',
    subtitle: 'Pure PHP 8.2+ backend source code, migrations, and zero-dependency ZIP',
    category: 'System & Tools'
  },
  settings: {
    title: 'System Settings',
    subtitle: 'Global timezone, AI tool API credentials, email alerts, and data retention',
    category: 'System & Tools'
  },
  installer: {
    title: 'Web Installer Wizard',
    subtitle: 'Step-by-step shared hosting environment verification and database bootstrap',
    category: 'System & Tools'
  }
};

export const TopHeader: React.FC<TopHeaderProps> = ({
  activeTab,
  onOpenMobileSidebar,
  websites,
  activeWebsite,
  onSelectWebsite,
  onNavigateToTab
}) => {
  const [showSiteMenu, setShowSiteMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close the site switcher on Escape and on any click/tap outside it.
  useEffect(() => {
    if (!showSiteMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSiteMenu(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowSiteMenu(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
    };
  }, [showSiteMenu]);

  const trackedKeywordCount = (siteId: string) => storage.getKeywords(siteId).filter(k => k.status === 'active').length;
  const currentMeta = TAB_METADATA[activeTab] || {
    title: 'Dashboard',
    subtitle: 'SEO Management Platform',
    category: 'Sitelift'
  };

  return (
    <header className="sticky top-0 z-40 shrink-0 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-3 transition-all shadow-xs">
      <div className="flex items-center justify-between gap-4">
        
        {/* Left Side: Mobile Hamburger & Current View Breadcrumbs */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            onClick={onOpenMobileSidebar}
            aria-label="Open navigation"
            className="lg:hidden shrink-0 p-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 transition-colors"
            title="Open Navigation"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="min-w-0 flex-1">
            {/* Breadcrumb only on larger screens; on phones just the (truncated) page title. */}
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 font-medium min-w-0 whitespace-nowrap">
              <span className="text-blue-600 font-semibold shrink-0">{currentMeta.category}</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-800 font-semibold truncate min-w-0">{currentMeta.title}</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight truncate">
              {currentMeta.title}
            </h1>
          </div>
        </div>

        {/* Right Side: Shifted Target Website Dropdown */}
        <div className="flex items-center gap-3 shrink-0">
          
          <div className="relative" ref={menuRef}>
            <button
              ref={buttonRef}
              onClick={() => setShowSiteMenu(!showSiteMenu)}
              aria-haspopup="true"
              aria-expanded={showSiteMenu}
              aria-label={`Switch website${activeWebsite ? ` (current: ${activeWebsite.name})` : ''}`}
              className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all shadow-xs ${
                showSiteMenu
                  ? 'bg-blue-600 border border-blue-700 text-white shadow-blue-600/20'
                  : 'bg-slate-50 hover:bg-slate-100 border border-slate-300 text-slate-800'
              }`}
              title="Target Monitored Website"
            >
              <div className="w-6 h-6 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold text-xs shrink-0 shadow-xs">
                {activeWebsite ? activeWebsite.name.charAt(0) : 'W'}
              </div>
              <div className="text-left hidden sm:block">
                <span className={`block text-xs font-bold truncate max-w-[150px] ${showSiteMenu ? 'text-white' : 'text-slate-900'}`}>
                  {activeWebsite ? activeWebsite.name : 'No website yet'}
                </span>
                <span className={`block text-[11px] font-mono -mt-0.5 truncate max-w-[150px] ${showSiteMenu ? 'text-blue-100' : 'text-slate-500'}`}>
                  {activeWebsite?.domain || 'Add one to begin'}
                </span>
              </div>
              <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${showSiteMenu ? 'rotate-180 text-white' : 'text-slate-500'}`} />
            </button>

            {showSiteMenu && (
              <>
                <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-2xl shadow-xl p-2.5 z-50 animate-in fade-in zoom-in-95 duration-100">
                  <div className="text-xs font-bold text-slate-500 px-2.5 py-1 uppercase tracking-wider flex items-center justify-between">
                    <span>Switch Target Website</span>
                    <span className="text-[11px] text-slate-400 font-mono">{websites.length} total</span>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1 my-1.5 custom-scrollbar pr-1">
                    {websites.map(site => (
                      <button
                        key={site.id}
                        onClick={() => {
                          onSelectWebsite(site.id);
                          setShowSiteMenu(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs rounded-xl flex items-center justify-between transition-all ${
                          activeWebsite?.id === site.id
                            ? 'bg-blue-600 text-white font-semibold shadow-xs'
                            : 'text-slate-700 hover:bg-slate-100 bg-white'
                        }`}
                      >
                        <div className="truncate mr-2 min-w-0">
                          <div className="font-medium truncate">{site.name}</div>
                          <div className={`text-[10px] truncate font-mono ${activeWebsite?.id === site.id ? 'text-blue-100' : 'text-slate-500'}`}>
                            {(() => {
                              const n = trackedKeywordCount(site.id);
                              return n ? `${site.domain} • ${n} keyword${n === 1 ? '' : 's'}` : site.domain;
                            })()}
                          </div>
                        </div>
                        {activeWebsite?.id === site.id && (
                          <div className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                  <div className="border-t border-slate-100 pt-2 px-1 space-y-0.5">
                    {activeWebsite && can('projects') && (
                      <button
                        onClick={() => {
                          sessionStorage.setItem('sl_edit_site', activeWebsite.id);
                          onNavigateToTab('websites');
                          setShowSiteMenu(false);
                          setTimeout(() => window.dispatchEvent(new Event('sl-edit-site')), 0);
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs text-slate-700 hover:text-blue-700 hover:bg-blue-50 rounded-lg font-semibold transition-colors flex items-center gap-1.5"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit project details (name, domain)</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        onNavigateToTab('websites');
                        setShowSiteMenu(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 text-xs text-blue-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg font-semibold transition-colors flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Manage All Websites</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

        </div>

      </div>
    </header>
  );
};
