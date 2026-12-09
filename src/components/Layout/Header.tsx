import { DailyLaunchpad, DailyLaunchpadButton } from './DailyLaunchpad';
import { Plus, Menu, X, ChevronDown, UserPlus, TrendingUp, Wrench, Headset, CheckSquare, Camera, Sparkles, Clock, Search, Zap } from 'lucide-react';
import { getIcon } from '../../lib/iconMap';
import { FlowWaveIcon } from '../Flow/FlowWaveIcon';
import { useState, useEffect, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useDepartments } from '../../contexts/DepartmentContext';
import { formatRoleName } from '../../lib/utils';
import { ProfileAvatar, useBusinessCardPhoto } from './ProfileAvatar';
import { NotificationBell } from '../Notifications/NotificationBell';
import { supabase } from '../../lib/supabase';

interface HeaderProps {
  onCreateContact: () => void;
  onCreateLead: () => void;
  onCreateInternalChat?: () => void;
  onCreateFlowUpdate?: () => void;
  onCreateServiceRequest?: () => void;
  onCreateSupportRequest?: () => void;
  onCreateTask?: () => void;
  onCreateJobMedia?: () => void;
  onCreateProjectTime?: () => void;
  onLeadClick: (leadId: string) => void;
  onTaskClick?: (taskId: string) => void;
  onMessageClick?: (threadId: string) => void;
  onProposalClick?: (proposalId: string) => void;
  activeTab: string;
  onTabChange: (tab: string) => void;
  isAdmin: boolean;
  phone?: boolean;
  phoneNavigationOpen?: boolean;
  onMenuToggle?: () => void;
  onNavigate?: (tab: string, params?: Record<string, string>) => void;
  onOpenAIAssistant?: () => void;
}

export function Header({ onCreateContact, onCreateLead, onCreateServiceRequest, onCreateSupportRequest, onCreateTask, onCreateJobMedia, onCreateProjectTime, onLeadClick, onTaskClick, onMessageClick, onProposalClick, activeTab, onTabChange, isAdmin: _isAdmin, onMenuToggle, onNavigate, onOpenAIAssistant, phone = false, phoneNavigationOpen = false }: HeaderProps) {
  const { profile } = useAuth();
  const { mainDepartments, footerDepartments, getUserModules, starredModules, loading: deptLoading } = useDepartments();
  const [commandCenterOpen,setCommandCenterOpen] = useState(()=>new URLSearchParams(window.location.search).get('commandCenter')==='1');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileNavigationQuery, setMobileNavigationQuery] = useState('');
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [headerLogoUrl, setHeaderLogoUrl] = useState<string | null>(null);
  const [companyLogoUrl, setCompanyLogoUrl] = useState<string | null>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);

  const quickActions = [
    { label: 'New Contact', hint: 'Add a person or company', Icon: UserPlus, color: 'text-blue-400', open: onCreateContact },
    { label: 'New Lead', hint: 'Create sales opportunity', Icon: TrendingUp, color: 'text-green-400', open: onCreateLead },
    { label: 'Service Request', hint: 'Request an on-site service visit.', Icon: Wrench, color: 'text-orange-400', open: onCreateServiceRequest },
    { label: 'Support Request', hint: 'Track a customer issue or remote support.', Icon: Headset, color: 'text-blue-400', open: onCreateSupportRequest },
    { label: 'New Assignment', hint: 'Give a person or department a task.', Icon: CheckSquare, color: 'text-cyan-400', open: onCreateTask },
    { label: 'Add Project Time', hint: 'Log time against a project', Icon: Clock, color: 'text-blue-400', open: onCreateProjectTime },
    { label: 'New Job Pic', hint: 'Upload photo or video', Icon: Camera, color: 'text-pink-400', open: onCreateJobMedia },
    { label: 'AI Assistant', hint: 'Ask anything or create with AI', Icon: Sparkles, color: 'text-blue-400', open: onOpenAIAssistant },
  ];

  const createButtonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  const renderQuickActions = (layout: 'phone' | 'mobile' | 'desktop') => quickActions.map(({ label, hint, Icon, color, open }) => open && (
    <button
      key={label}
      type="button"
      onClick={() => {
        if (layout === 'phone') createButtonRef.current?.focus({ preventScroll: true });
        setShowCreateMenu(false);
        setMobileMenuOpen(false);
        open();
      }}
      className={`w-full text-left text-secondary hover:bg-surface hover:text-primary transition-colors flex items-center gap-3 ${
        layout === 'desktop' ? 'px-4 py-3' : 'min-h-11 px-3 py-2 rounded-lg text-sm'
      } ${layout === 'desktop' && label === 'AI Assistant' ? 'border-t border-subtle/50' : ''}`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${color}`} aria-hidden="true" />
      <span className="min-w-0 font-medium">
        {label}
        {layout !== 'phone' && <span className="block text-xs font-normal text-muted">{hint}</span>}
      </span>
    </button>
  ));

  const createMenu = (
    <div className={phone ? 'static' : 'relative'} ref={createMenuRef}
      onBlur={event => {
        if (phone && !event.currentTarget.contains(event.relatedTarget)) setShowCreateMenu(false);
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !showCreateMenu) return;
        event.stopPropagation();
        setShowCreateMenu(false);
        createButtonRef.current?.focus();
      }}>
      <button
        type="button"
        ref={createButtonRef}
        onClick={() => setShowCreateMenu(open => !open)}
        aria-label={phone ? 'Quick Actions' : undefined}
        aria-expanded={showCreateMenu}
        aria-controls={showCreateMenu ? menuId : undefined}
        className={`bg-gradient-to-r from-cyan-500 via-blue-600 to-purple-600 text-white rounded-lg hover:shadow-lg hover:shadow-purple-500/50 transition-all font-medium flex items-center justify-center ${phone ? 'min-h-11 min-w-12 gap-1' : 'px-4 py-2 gap-2'}`}
      >
        {phone ? <Zap className="w-5 h-5" aria-hidden="true" /> : <><Plus className="w-4 h-4" />Create</>}
        <ChevronDown aria-hidden="true" className={`transition-transform ${phone ? 'w-3 h-3' : 'w-4 h-4'} ${showCreateMenu ? 'rotate-180' : ''}`} />
      </button>
      {showCreateMenu && (
        <div id={menuId} role="group" aria-label={phone ? 'Quick Actions' : 'Create'}
          className={`absolute top-full right-0 mt-2 w-56 overflow-y-auto bg-canvas border border-purple-500/30 rounded-lg shadow-xl z-50 ${phone ? 'phone-quick-actions overscroll-contain p-1' : 'max-h-[70vh]'}`}>
          {renderQuickActions(phone ? 'phone' : 'desktop')}
        </div>
      )}
    </div>
  );

  const businessCardPhoto = useBusinessCardPhoto(!phone);
  const avatar = <ProfileAvatar businessCardPhoto={businessCardPhoto} onOpenPreferences={() => {
    onTabChange('preferences');
    setMobileMenuOpen(false);
  }} />;
  const loading = deptLoading;
  const mobileNavigationMatches = [...mainDepartments, ...footerDepartments].flatMap(dept =>
    getUserModules(dept.id).filter(module =>
      `${dept.display_name} ${module.display_name} ${module.module_key} ${module.description || ''}`.toLowerCase().includes(mobileNavigationQuery.trim().toLowerCase())
    ).map(module => ({ ...module, departmentName: dept.display_name }))
  );

  useEffect(() => {
    async function loadOrgLogo() {
      if (!profile?.organization_id) return;
      try {
        const [orgRes, settingsRes] = await Promise.all([
          supabase
            .from('organizations')
            .select('header_logo_url')
            .eq('id', profile.organization_id)
            .maybeSingle(),
          supabase
            .from('company_settings')
            .select('company_logo_url')
            .maybeSingle(),
        ]);
        if (orgRes.data?.header_logo_url) {
          setHeaderLogoUrl(orgRes.data.header_logo_url);
        }
        if (settingsRes.data?.company_logo_url) {
          setCompanyLogoUrl(settingsRes.data.company_logo_url);
        }
      } catch {
        // silently fall back to default logo
      }
    }
    loadOrgLogo();
  }, [profile?.organization_id]);


  // Close create menu on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (createMenuRef.current && !createMenuRef.current.contains(event.target as Node)) {
        setShowCreateMenu(false);
      }
    }

    if (showCreateMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showCreateMenu]);

  const renderIcon = (iconName: string, className: string = "w-5 h-5") => {
    const IconComponent = getIcon(iconName);
    return IconComponent ? <IconComponent className={className} /> : <Menu className={className} />;
  };


  const handleMenuClick = (key: string) => {
    onTabChange(key);
    setMobileMenuOpen(false);
  };

  if (loading) {
    return (
      <header className="theme-chrome theme-header bg-canvas border-b border-subtle">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-14">
            <div className="text-muted">Loading...</div>
          </div>
        </div>
        {commandCenterOpen && <DailyLaunchpad onClose={()=>setCommandCenterOpen(false)} onNavigate={onNavigate} />}
    </header>
    );
  }

  const logo = headerLogoUrl || companyLogoUrl || '/el_logo_color_(2).png';

  if (phone) {
    return (
      <header className="theme-chrome theme-header phone-navigation-header shrink-0 bg-canvas border-b border-subtle">
        <div className="navigation-header-content">
          <div className="relative grid h-14 grid-cols-[1fr_minmax(0,1.25fr)_1fr] items-center gap-1">
            <div className="flex items-center">
              <button type="button" onClick={onMenuToggle} data-sidebar-toggle
                aria-label="Open menu" aria-expanded={phoneNavigationOpen}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-secondary hover:bg-elevated">
                <Menu className="h-6 w-6" aria-hidden="true" />
              </button>
              <DailyLaunchpadButton phone onOpen={() => setCommandCenterOpen(true)} />
            </div>
            <button type="button" className="flex h-11 min-w-0 items-center justify-center" onClick={() => onTabChange('feed')} aria-label="Open Flow">
              <img src={logo} alt="Logo" className="h-8 w-full max-w-40 object-contain" />
            </button>
            <div className="flex items-center justify-end">
              <NotificationBell phone onLeadClick={onLeadClick} onTaskClick={onTaskClick}
                onMessageClick={onMessageClick} onProposalClick={onProposalClick} onTabChange={onTabChange} />
              {createMenu}
            </div>
          </div>
        </div>
        {commandCenterOpen && <DailyLaunchpad onClose={() => setCommandCenterOpen(false)} onNavigate={onNavigate} />}
      </header>
    );
  }

  return (
    <header className="theme-chrome theme-header bg-canvas border-b border-subtle">
      <div className="navigation-header-content w-full px-2 sm:px-4 lg:px-8">
        <div className="relative grid h-14 w-full grid-cols-[minmax(0,1fr)_auto] md:flex items-center justify-between gap-2 sm:gap-4">
          {/* Menu Button and Logo - Left Side */}
          <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-3 md:flex-none">
            <button
              type="button"
              onClick={() => { setMobileNavigationQuery(''); setMobileMenuOpen(true); }}
              className="md:hidden shrink-0 w-10 h-11 flex items-center justify-center text-secondary hover:text-primary rounded-lg"
              aria-label="Open menu"
            ><Menu className="w-6 h-6" /></button>
            {onMenuToggle && (
              <button
                onClick={onMenuToggle}
                className="hidden md:block shrink-0 p-2 text-secondary hover:text-primary hover:bg-elevated rounded-lg transition-colors"
                title="Toggle menu"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <button
              onClick={() => onTabChange('feed')}
              className="flex min-w-0 w-full max-w-[120px] md:w-auto md:max-w-[160px] items-center hover:opacity-80 transition-opacity"
              aria-label="Open Flow"
            >
              <img
                src={logo}
                alt="Logo"
                className="h-8 w-full min-w-0 object-contain object-left"
              />
            </button>
          </div>

          {/* User Info - Center (Desktop/iPad only) */}
          <div className="hidden md:block flex-1 min-w-0" />

          {/* Desktop Actions */}
          <div className="hidden md:flex shrink-0 items-center gap-3">
            <DailyLaunchpadButton onOpen={()=>setCommandCenterOpen(true)} />

            {createMenu}

            <NotificationBell
              onLeadClick={onLeadClick}
              onTaskClick={onTaskClick}
              onMessageClick={onMessageClick}
              onProposalClick={onProposalClick}
              onTabChange={onTabChange}
            />
            {avatar}
          </div>

          {/* Mobile Actions */}
          <div className="md:hidden ml-auto flex shrink-0 items-center gap-0 sm:gap-2">
            <DailyLaunchpadButton onOpen={()=>setCommandCenterOpen(true)} />
            <NotificationBell
              onTabChange={(tab) => { onTabChange(tab); setMobileMenuOpen(false); }}
              onLeadClick={(leadId) => {
                onLeadClick(leadId);
                setMobileMenuOpen(false);
              }}
              onTaskClick={(taskId) => {
                onTaskClick?.(taskId);
                setMobileMenuOpen(false);
              }}
              onMessageClick={(threadId) => {
                onMessageClick?.(threadId);
                setMobileMenuOpen(false);
              }}
              onProposalClick={(proposalId) => {
                onProposalClick?.(proposalId);
                setMobileMenuOpen(false);
              }}
            />
            {avatar}

          </div>
        </div>

        {/* Mobile Menu — full-screen overlay with departments, favorites and quick actions */}
        {mobileMenuOpen && createPortal(
          <div className="theme-chrome mobile-navigation-panel md:hidden fixed inset-0 z-50 bg-canvas overflow-y-auto">
            {/* Header row with user info + close button */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-subtle sticky top-0 bg-canvas z-10">
              {profile && (
                <div className="text-xs text-muted">
                  {profile.full_name} • {formatRoleName(profile.role)}
                </div>
              )}
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-muted hover:text-primary transition-colors rounded-lg hover:bg-surface"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-4 py-4 flex flex-col gap-6">
              <div>
                <label htmlFor="mobile-navigation-search" className="sr-only">Search menu pages</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" aria-hidden="true" />
                  <input id="mobile-navigation-search" type="search" autoComplete="off"
                    placeholder="Search menu pages..." value={mobileNavigationQuery}
                    onChange={event => setMobileNavigationQuery(event.target.value)}
                    className="w-full pl-10 pr-3 py-3 bg-surface border border-subtle rounded-lg text-base text-primary focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>
              {mobileNavigationQuery.trim() ? (
                <nav aria-label="Matching menu pages" className="space-y-1">
                  {mobileNavigationMatches.map(module => (
                    <button key={module.id} type="button" onClick={() => { handleMenuClick(module.module_key); setMobileNavigationQuery(''); }}
                      className="w-full flex items-center gap-3 rounded-lg px-3 py-3 text-left text-secondary hover:bg-surface hover:text-primary">
                      {renderIcon(module.icon, 'w-4 h-4 shrink-0')}
                      <span className="min-w-0"><span className="block text-sm font-medium">{module.display_name}</span><span className="block text-xs text-muted">{module.departmentName}</span></span>
                    </button>
                  ))}
                  {mobileNavigationMatches.length === 0 && <p className="text-center text-sm text-muted py-6">No matching pages</p>}
                </nav>
              ) : <>
              {onMenuToggle && (
                <button
                  onClick={() => { setMobileMenuOpen(false); onMenuToggle(); }}
                  className="w-full px-3 py-2.5 text-sm text-secondary hover:bg-surface rounded-lg flex items-center gap-3"
                >
                  <Menu className="w-4 h-4" />
                  Browse departments
                </button>
              )}
              {/* Favorites */}
              {starredModules.length > 0 && (
                <div>
                  <div className="px-1 mb-2 font-semibold uppercase text-xs text-muted tracking-wider">
                    Favorites
                  </div>
                  <div className="space-y-1">
                    {starredModules.map((module) => (
                      <button
                        key={module.id}
                        onClick={() => handleMenuClick(module.module_key)}
                        className={`w-full px-3 py-2.5 text-sm font-medium transition-all flex items-center gap-3 rounded-lg ${
                          activeTab === module.module_key
                            ? 'bg-blue-500/20 text-blue-400'
                            : 'text-secondary hover:bg-surface hover:text-primary'
                        }`}
                      >
                        {module.module_key === 'feed' ? <FlowWaveIcon className="w-4 h-4 text-lg" /> : renderIcon(module.icon, "w-4 h-4")}
                        <span>{module.display_name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="px-1 mb-2 font-semibold uppercase text-xs text-muted tracking-wider">Quick Actions</div>
                {renderQuickActions('mobile')}
              </div>
              </>}
            </div>
          </div>, document.body
        )}
      </div>
      {commandCenterOpen && <DailyLaunchpad onClose={()=>setCommandCenterOpen(false)} onNavigate={onNavigate} />}
    </header>
  );
}
