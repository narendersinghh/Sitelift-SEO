import React from 'react';
import {
  BarChart3,
  TrendingDown,
  TrendingUp,
  KeyRound,
  Sparkles,
  Activity as ActivityIcon,
  FileText,
  Radio,
  Globe,
  Layers,
  Clock,
  ScrollText,
  Users as UsersIcon,
  Settings,
  DownloadCloud,
  Bot,
  ChevronLeft,
  ChevronRight,
  LogOut,
  X,
  ClipboardCheck,
  Swords,
  Telescope
} from 'lucide-react';
import { Website } from '../types';
import { isFullAdmin } from '../services/permissions';
import { isTabEnabled } from '../services/modules';
import { storage } from '../services/storage';
import { LogoMark, Wordmark } from './ui/Logo';
import type { AppTab } from '../utils/router';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  websites: Website[];
  activeWebsite: Website | undefined;
  onLogout: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  websites,
  activeWebsite,
  onLogout,
  isOpenMobile,
  onCloseMobile,
  isCollapsed,
  onToggleCollapse
}) => {
  const authUser = storage.getAuthUser();
  const gaConn = activeWebsite ? storage.getGaConnections()[activeWebsite.id] : undefined;
  const gscConn = activeWebsite ? storage.getGscConnections()[activeWebsite.id] : undefined;
  const connCount = (gaConn?.status === 'connected' ? 1 : 0) + (gscConn?.status === 'connected' ? 1 : 0);
  const connDot = connCount === 2 ? 'bg-emerald-400' : connCount === 1 ? 'bg-amber-400' : 'bg-rose-400';
  const connTitle = connCount === 2 ? 'GA4 & Search Console connected' : connCount === 1 ? 'Only one Google source connected' : 'Google not connected for this website';

  interface NavItem {
    id: AppTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    iconColor: string;
    iconBg: string;
  }

  interface NavGroup {
    title: string;
    items: NavItem[];
  }

  const navGroups: NavGroup[] = [
    {
      title: 'Performance & Insights',
      items: [
        {
          id: 'dashboard',
          label: 'Overview',
          icon: BarChart3,
          iconColor: 'text-blue-400',
          iconBg: 'bg-blue-500/10 group-hover:bg-blue-500/20'
        },
        {
          id: 'all_pages',
          label: 'All Pages',
          icon: FileText,
          iconColor: 'text-emerald-400',
          iconBg: 'bg-emerald-500/10 group-hover:bg-emerald-500/20'
        },
        {
          id: 'declining_pages',
          label: 'Declining Pages',
          icon: TrendingDown,
          iconColor: 'text-rose-400',
          iconBg: 'bg-rose-500/10 group-hover:bg-rose-500/20'
        },
        {
          id: 'keywords',
          label: 'Keyword Tracking',
          icon: KeyRound,
          iconColor: 'text-amber-400',
          iconBg: 'bg-amber-500/10 group-hover:bg-amber-500/20'
        },
        {
          id: 'ai_visibility',
          label: 'AI & Search Visibility',
          icon: Bot,
          iconColor: 'text-yellow-300',
          iconBg: 'bg-yellow-400/10 group-hover:bg-yellow-400/20'
        },
        {
          id: 'insights',
          label: 'Diagnostic Insights',
          icon: Sparkles,
          iconColor: 'text-pink-400',
          iconBg: 'bg-pink-500/10 group-hover:bg-pink-500/20'
        }
      ]
    },
    {
      title: 'Research & Audits',
      items: [
        { id: 'audit', label: 'Site Audit', icon: ClipboardCheck, iconColor: 'text-lime-400', iconBg: 'bg-lime-500/10 group-hover:bg-lime-500/20' },
        { id: 'competitors', label: 'Competitors', icon: Swords, iconColor: 'text-red-400', iconBg: 'bg-red-500/10 group-hover:bg-red-500/20' },
        { id: 'market', label: 'Market Analysis', icon: Telescope, iconColor: 'text-fuchsia-400', iconBg: 'bg-fuchsia-500/10 group-hover:bg-fuchsia-500/20' }
      ]
    },
    {
      title: 'Planning & Reporting',
      items: [
        {
          id: 'activities',
          label: 'Activity Planner',
          icon: ActivityIcon,
          iconColor: 'text-emerald-400',
          iconBg: 'bg-emerald-500/10 group-hover:bg-emerald-500/20'
        },
        {
          id: 'optimization_pipeline',
          label: 'Opt. Pipeline',
          icon: TrendingUp,
          iconColor: 'text-purple-400',
          iconBg: 'bg-purple-500/10 group-hover:bg-purple-500/20'
        },
        {
          id: 'reports',
          label: 'Monthly Reports',
          icon: FileText,
          iconColor: 'text-sky-400',
          iconBg: 'bg-sky-500/10 group-hover:bg-sky-500/20'
        },
        {
          id: 'category_rules',
          label: 'Category & Classification',
          icon: Layers,
          iconColor: 'text-indigo-400',
          iconBg: 'bg-indigo-500/10 group-hover:bg-indigo-500/20'
        }
      ]
    },
    {
      title: 'Setup & Admin',
      items: [
        {
          id: 'websites',
          label: 'All Websites',
          icon: Globe,
          iconColor: 'text-violet-400',
          iconBg: 'bg-violet-500/10 group-hover:bg-violet-500/20'
        },
        {
          id: 'connections',
          label: 'API Connection',
          icon: Radio,
          iconColor: 'text-cyan-400',
          iconBg: 'bg-cyan-500/10 group-hover:bg-cyan-500/20'
        },
        {
          id: 'users',
          label: 'Users',
          icon: UsersIcon,
          iconColor: 'text-teal-400',
          iconBg: 'bg-teal-500/10 group-hover:bg-teal-500/20'
        },
        {
          id: 'sync_logs',
          label: 'Logs',
          icon: ScrollText,
          iconColor: 'text-orange-400',
          iconBg: 'bg-orange-500/10 group-hover:bg-orange-500/20'
        },
        {
          id: 'deployment',
          label: 'App Updates',
          icon: DownloadCloud,
          iconColor: 'text-sky-400',
          iconBg: 'bg-sky-500/10 group-hover:bg-sky-500/20'
        },
        {
          id: 'settings',
          label: 'Settings',
          icon: Settings,
          iconColor: 'text-slate-400',
          iconBg: 'bg-white/5 group-hover:bg-white/10'
        }
      ]
    }
  ];

  const [, setModulesVersion] = React.useState(0);
  React.useEffect(() => { const f = () => setModulesVersion(v => v + 1); window.addEventListener('sitelift:modules', f); return () => window.removeEventListener('sitelift:modules', f) }, []);
  const visibleGroups = navGroups.map(g => ({ ...g, items: g.items.filter(item => isTabEnabled(item.id) && (item.id !== 'deployment' || isFullAdmin())) })).filter(g => g.items.length > 0);

  const handleItemClick = (id: AppTab) => {
    onSelectTab(id);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="h-full flex flex-col justify-between text-slate-200 select-none overflow-hidden bg-[#0c1322]">
      
      {/* Top Header / Brand */}
      <div className="shrink-0 p-4 border-b border-slate-800 flex items-center justify-between">
        <div
          onClick={() => handleItemClick('dashboard')}
          className="flex items-center gap-3 cursor-pointer group"
        >
          <LogoMark className="w-9 h-9 shrink-0 drop-shadow-[0_6px_14px_rgba(16,30,197,0.45)] group-hover:scale-105 transition-transform" />
          {!isCollapsed && (
            <div className="leading-tight overflow-hidden">
              <div className="font-bold text-base tracking-tight text-white flex items-center gap-1.5">
                <Wordmark variant="light" showTag={false} className="text-[17px]" />
                <span className="text-[12px] px-1.5 py-0.2 rounded-full font-mono bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  v2.0
                </span>
              </div>
              <div className="text-xs text-slate-400 truncate">Your personal SEO Suite</div>
            </div>
          )}
        </div>

        {/* Mobile close button / Desktop collapse toggle */}
        <div className="flex items-center gap-1">
          <button
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
            title="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
          
          <button
            onClick={onToggleCollapse}
            className="hidden lg:flex p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
            title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Nav Groups Menu - Dark Scrollbar */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-5 dark-sidebar-scrollbar">
        {visibleGroups.map((group, gIdx) => (
          <div key={gIdx} className="space-y-1.5">
            {!isCollapsed && (
              <div className="px-3 text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                {group.title}
              </div>
            )}

            <div className="space-y-1">
              {group.items.map(item => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;

                return (
                  <button
                    key={item.id}
                    onClick={() => handleItemClick(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition-all group relative ${
                      isActive
                        ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                        : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                    } ${isCollapsed ? 'justify-center px-0' : ''}`}
                    title={isCollapsed ? item.label : undefined}
                  >
                    <div className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                      isActive ? 'bg-white/20 text-white' : `${item.iconBg} ${item.iconColor}`
                    }`}>
                      <Icon className="w-4 h-4" />
                    </div>

                    {!isCollapsed && (
                      <span className="truncate flex-1 text-left flex items-center gap-2">
                        <span className="truncate">{item.label}</span>
                        {item.id === 'connections' && (
                          <span
                            className={`w-2 h-2 rounded-full ${connDot} shrink-0 inline-block shadow-xs`}
                            title={connTitle}
                          />
                        )}
                      </span>
                    )}
                    {isCollapsed && item.id === 'connections' && (
                      <span className={`absolute top-2 right-2 w-2 h-2 rounded-full ${connDot} ring-2 ring-[#0b132b]`} />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Sidebar Footer */}
      <div className="shrink-0 p-3 border-t border-slate-800 bg-[#080d18] space-y-2">
        {/* User Card & Logout */}
        <div className={`flex items-center justify-between rounded-xl bg-slate-900 border border-slate-800 p-2.5 ${
          isCollapsed ? 'justify-center p-1.5' : ''
        }`}>
          {!isCollapsed ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400 font-bold text-xs shrink-0">
                {authUser?.name ? authUser.name.charAt(0).toUpperCase() : 'A'}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-200 truncate leading-tight">
                  {authUser?.name || 'Administrator'}
                </div>
                <div className="text-xs text-slate-400 font-medium truncate leading-tight">
                  {authUser?.email || 'Signed in'}
                </div>
              </div>
            </div>
          ) : null}

          <button
            onClick={onLogout}
            className="p-2 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-colors"
            title="Log Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

    </div>
  );

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden animate-in fade-in duration-150"
          onClick={onCloseMobile}
        />
      )}

      {/* Mobile Slide-Over Drawer */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-72 bg-[#0c1322] border-r border-slate-800 transition-transform duration-300 ease-in-out lg:hidden ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Desktop Sticky Sidebar (Locked full height, scrollable internally - 10px wider: w-[276px]) */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 h-screen sticky top-0 bg-[#0c1322] border-r border-slate-800 z-30 transition-all duration-300 ease-in-out overflow-hidden ${
          isCollapsed ? 'w-20' : 'w-[276px]'
        }`}
      >
        {sidebarContent}
      </aside>
    </>
  );
};
