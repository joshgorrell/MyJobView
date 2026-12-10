import { isPhoneDevice } from './lib/phoneDevice';
import { notify } from './lib/feedback';
import { recordPageVisit } from './lib/pageVisitTracking';
import { EmployeeWelcomeOnboarding } from './components/Auth/EmployeeWelcomeOnboarding';
import { PasswordSetup } from './components/Auth/PasswordSetup';
import { canManageTimeOff } from './lib/timeOff';
import { WorkspaceTabs } from './components/Shared/WorkspaceTabs';
import { pageFromLocation, workspacePage, workspaceUrl, isPortalProposalRoute } from './lib/workspaceRoutes';
import { resolveLegacyPage } from './lib/permissionCatalog';
import { syncVisitEvents } from './lib/jobOffline';
import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DepartmentProvider, useDepartments } from './contexts/DepartmentContext';
import { TenantProvider } from './contexts/TenantContext';
import { LoginForm } from './components/Auth/LoginForm';
import { Header } from './components/Layout/Header';
import { QuickAccessNavigation } from './components/Layout/QuickAccessNavigation';
import { ThemeProvider } from './contexts/ThemeContext';
import { MessageTicker } from './components/Layout/MessageTicker';
import { DepartmentSidebar } from './components/Layout/DepartmentSidebar';
import { PlatformFooter } from './components/Layout/PlatformFooter';
import { OfflineIndicator } from './components/Offline/OfflineIndicator';
import TellUsModal from './components/Shared/TellUsModal';
import { ToastProvider } from './components/Shared/Toast';
import { ErrorBoundary } from './components/Shared/ErrorBoundary';
import { BrandedLoading } from './components/Shared/BrandedLoading';
import { AIAssistant } from './components/AIAssistant/AIAssistant';
import type { ProposalPrefill, LeadPrefill, ServiceRequestPrefill, SecurityContractPrefill } from './components/AIAssistant/AIAssistant';
import type { SalesRecord } from './lib/salesDashboardRecords';
import type { SalesRepAIContext } from './components/SalesDashboard/SalesDashboardPage';
import { LogOut, FileText, TrendingUp, X } from 'lucide-react';
import { offlineStorage } from './lib/offlineStorage';
import { syncManager } from './lib/syncManager';
import { useNotificationCount } from './hooks/useNotificationCount';
import { supabase } from './lib/supabase';
import ProductsManagement from './components/Products/ProductsManagement';
import { isValidReturnHost } from './lib/crossDomainAuth';
import { getBusinessCardSlugFromLocation } from './lib/businessCardLinks';

const DealerLoginRedirect = lazy(() => import('./components/Auth/DealerLoginRedirect').then(m => ({ default: m.DealerLoginRedirect })));
const MarketingHomepage = lazy(() => import('./components/Marketing/MarketingHomepage'));
const SharedProposalPage = lazy(() => import('./components/Portal/SharedProposalPage'));
const ProposalCheckResponse = lazy(() => import('./components/Reviews/ProposalCheckResponse'));
const LostOpportunityForm = lazy(() => import('./components/Reviews/LostOpportunityForm'));

const AssistGuestPage = lazy(() => import('./components/Assist/AssistGuestPage'));
const AssistPage = lazy(() => import('./components/Assist/AssistPage'));

// Lazy load components
const ContactForm = lazy(() => import('./components/Contacts/ContactForm').then(m => ({ default: m.ContactForm })));
const ContactsView = lazy(() => import('./components/Contacts/ContactsView').then(m => ({ default: m.ContactsView })));
const LeadDetail = lazy(() => import('./components/Leads/LeadDetail').then(m => ({ default: m.LeadDetail })));
const LeadForm = lazy(() => import('./components/Leads/LeadForm').then(m => ({ default: m.LeadForm })));
const LeadsHistory = lazy(() => import('./components/Feed/LeadsHistory').then(m => ({ default: m.LeadsHistory })));
const ServiceRequestForm = lazy(() => import('./components/Service/ServiceRequestForm').then(m => ({ default: m.ServiceRequestForm })));
const MasterFeed = lazy(() => import('./components/Feed/MasterFeed').then(m => ({ default: m.MasterFeed })));
const QuickFlowUpdateModal = lazy(() => import('./components/Flow/QuickFlowUpdateModal').then(m => ({ default: m.QuickFlowUpdateModal })));

const BusinessCardPage = lazy(() => import('./components/BusinessCard/BusinessCardPage').then(m => ({ default: m.BusinessCardPage })));
const CompanyDirectory = lazy(() => import('./components/CompanyDirectory/CompanyDirectory').then(m => ({ default: m.CompanyDirectory })));
const MyCardView = lazy(() => import('./components/BusinessCard/MyCardView').then(m => ({ default: m.MyCardView })));
const Settings = lazy(() => import('./components/Admin/Settings').then(m => ({ default: m.Settings })));
const PointsAndRewards = lazy(() => import('./components/Admin/PointsAndRewards').then(m => ({ default: m.PointsAndRewards })));
const RewardsDashboard = lazy(() => import('./components/Rewards/RewardsDashboard').then(m => ({ default: m.RewardsDashboard })));
const DepartmentManager = lazy(() => import('./components/Admin/DepartmentManager').then(m => ({ default: m.DepartmentManager })));
const GPSDiagnostics = lazy(() => import('./components/Admin/GPSDiagnostics').then(m => ({ default: m.GPSDiagnostics })));
const ContactCSVImport = lazy(() => import('./components/Admin/ContactCSVImport').then(m => ({ default: m.ContactCSVImport })));
const SecurityContractCSVImport = lazy(() => import('./components/Admin/SecurityContractCSVImport').then(m => ({ default: m.SecurityContractCSVImport })));


const HistoricalSalesImport = lazy(() => import('./components/Admin/HistoricalSalesImport').then(m => ({ default: m.HistoricalSalesImport })));
const DailySalesReportImport = lazy(() => import('./components/Admin/DailySalesReportImport').then(m => ({ default: m.DailySalesReportImport })));
const TasksView = lazy(() => import('./components/Tasks/TasksView').then(m => ({ default: m.TasksView })));
const TaskForm = lazy(() => import('./components/Tasks/TaskForm').then(m => ({ default: m.TaskForm })));
const UserPreferences = lazy(() => import('./components/Settings/UserPreferences').then(m => ({ default: m.UserPreferences })));
const HowItWorks = lazy(() => import('./components/Help/HowItWorks').then(m => ({ default: m.HowItWorks })));
const ProposalsView = lazy(() => import('./components/Proposals/ProposalsView'));
const ImprovementsView = lazy(() => import('./components/Improvements/ImprovementsView').then(m => ({ default: m.ImprovementsView })));
const RecurView = lazy(() => import('./components/Recur/RecurView'));
const DispatchConsole = lazy(() => import('./components/Dispatch/DispatchConsole').then(m => ({ default: m.DispatchConsole })));
const ServiceRequestConsole = lazy(() => import('./components/Dispatch/ServiceRequestConsole').then(m => ({ default: m.ServiceRequestConsole })));
const TravelBonusQueue = lazy(() => import('./components/Dispatch/TravelBonusQueue').then(m => ({ default: m.TravelBonusQueue })));
const ProjectWorkOrdersQueue = lazy(() => import('./components/Dispatch/ProjectWorkOrdersQueue').then(m => ({ default: m.ProjectWorkOrdersQueue })));
const WorkOrdersList = lazy(() => import('./components/Production/WorkOrdersList').then(m => ({ default: m.WorkOrdersList })));
const WorkOrderDetail = lazy(() => import('./components/Production/WorkOrderDetail').then(m => ({ default: m.WorkOrderDetail })));
const ChangeOrdersView = lazy(() => import('./components/Production/ChangeOrdersView').then(m => ({ default: m.ChangeOrdersView })));

const TechnicianWorkCenter = lazy(() => import('./components/Production/TechnicianWorkCenter').then(m => ({ default: m.TechnicianWorkCenter })));
const ProductionManagerDashboard = lazy(() => import('./components/Production/ProductionManagerDashboard').then(m => ({ default: m.ProductionManagerDashboard })));
const PartsRequestManagement = lazy(() => import('./components/Production/PartsRequestManagement').then(m => ({ default: m.PartsRequestManagement })));
const JobPhotosGallery = lazy(() => import('./components/Production/JobPhotosGallery').then(m => ({ default: m.JobPhotosGallery })));

const InventoryDashboard = lazy(() => import('./components/Inventory/InventoryDashboard').then(m => ({ default: m.InventoryDashboard })));
const PurchaseOrders = lazy(() => import('./components/Inventory/PurchaseOrders').then(m => ({ default: m.PurchaseOrders })));
const ServiceBillingQueue = lazy(() => import('./components/Service/ServiceBillingQueue').then(m => ({ default: m.ServiceBillingQueue })));
const AppointmentsCalendar = lazy(() => import('./components/Appointments/AppointmentsCalendar').then(m => ({ default: m.AppointmentsCalendar })));
const CalendarPopout = lazy(() => import('./components/Appointments/CalendarPopout').then(m => ({ default: m.CalendarPopout })));
const SalesDashboard = lazy(() => import('./components/SalesDashboard/SalesDashboardPage').then(m => ({ default: m.SalesDashboardPage })));
const PipelineBoard = lazy(() => import('./components/Sales/PipelineBoard').then(m => ({ default: m.PipelineBoard })));

const SalesOrdersView = lazy(() => import('./components/Sales/SalesOrdersView').then(m => ({ default: m.SalesOrdersView })));
const SalesOrderDetail = lazy(() => import('./components/Sales/SalesOrderDetail').then(m => ({ default: m.SalesOrderDetail })));
const ReviewsView = lazy(() => import('./components/Sales/ReviewsView'));
const SalesServiceRequestsView = lazy(() => import('./components/Sales/SalesServiceRequestsView').then(m => ({ default: m.SalesServiceRequestsView })));
const IndividualDashboard = lazy(() => import('./components/Dashboard/IndividualDashboard').then(m => ({ default: m.IndividualDashboard })));

const ProjectsView = lazy(() => import('./components/Projects/ProjectsView'));
const CreditMemosView = lazy(() => import('./components/Invoices/CreditMemosView').then(m => ({ default: m.CreditMemosView })));
const InvoicesView = lazy(() => import('./components/Invoices/InvoicesView').then(m => ({ default: m.InvoicesView })));
const CommissionsPage = lazy(() => import('./components/Commissions/CommissionsPage').then(m => ({ default: m.CommissionsPage })));
const PunchlistAdminDashboard = lazy(() => import('./components/Production/PunchlistAdminDashboard').then(m => ({ default: m.PunchlistAdminDashboard })));
const TestTunePerformanceDashboard = lazy(() => import('./components/Production/TestTunePerformanceDashboard').then(m => ({ default: m.TestTunePerformanceDashboard })));
const VIPPlanManagement = lazy(() => import('./components/Finance/VIPPlanManagement').then(m => ({ default: m.VIPPlanManagement })));

const PortalPunchlist = lazy(() => import('./components/Portal/PortalPunchlist').then(m => ({ default: m.PortalPunchlist })));
const PortalVIPMembership = lazy(() => import('./components/Portal/PortalVIPMembership').then(m => ({ default: m.PortalVIPMembership })));
const PublicVIPMembership = lazy(() => import('./components/Portal/PublicVIPMembership').then(m => ({ default: m.PublicVIPMembership })));
const PortalSignup = lazy(() => import('./components/Portal/PortalSignup').then(m => ({ default: m.PortalSignup })));
const PortalDashboard = lazy(() => import('./components/Portal/PortalDashboard').then(m => ({ default: m.PortalDashboard })));
const PortalContactUs = lazy(() => import('./components/Portal/PortalContactUs').then(m => ({ default: m.PortalContactUs })));
const PortalProposals = lazy(() => import('./components/Portal/PortalProposals').then(m => ({ default: m.PortalProposals })));
const FinanceTimeWorkspace = lazy(() => import('./components/Finance/FinanceTimeWorkspace').then(m => ({ default: m.FinanceTimeWorkspace })));
const EmployeeTimeClock = lazy(() => import('./components/Technician/EmployeeTimeClock').then(m => ({ default: m.EmployeeTimeClock })));
const TimeClockHistory = lazy(() => import('./components/Dispatch/TimeClockHistory').then(m => ({ default: m.TimeClockHistory })));
const ContractManagement = lazy(() => import('./components/Finance/ContractOnboarding'));
const SecurityOnboarding = lazy(() => import('./components/Finance/SecurityOnboarding'));
const FinanceDashboard = lazy(() => import('./components/Finance/FinanceDashboard').then(m => ({ default: m.FinanceDashboard })));
const ServiceApprovalPage = lazy(() => import('./components/Portal/ServiceApprovalPage'));
const SecurityOnboardingPortal = lazy(() => import('./components/Portal/SecurityOnboardingPortal'));
const PortalLogin = lazy(() => import('./components/Portal/PortalLogin').then(m => ({ default: m.PortalLogin })));
const AuthBridge = lazy(() => import('./components/Auth/AuthBridge').then(m => ({ default: m.AuthBridge })));
const AuthCallback = lazy(() => import('./components/Auth/AuthCallback').then(m => ({ default: m.AuthCallback })));
const SalesTaxReports = lazy(() => import('./components/Finance/SalesTaxReports').then(m => ({ default: m.default })));

const TechStats = lazy(() => import('./components/Production/TechStats').then(m=>({default:m.TechStats})));
const TimeClockManagement = lazy(() => import('./components/Admin/TimeClockManagement').then(m => ({ default: m.TimeClockManagement })));

const MyTimeOff = lazy(() => import('./components/Dispatch/MyTimeOff').then(m => ({ default: m.MyTimeOff })));
const StickyNotes = lazy(() => import('./components/Sales/StickyNotes').then(m => ({ default: m.default })));
const DesignQueue = lazy(() => import('./components/Sales/DesignQueue'));
const DesignBriefModal = lazy(() => import('./components/Sales/DesignBriefModal'));
const TVDashboard = lazy(() => import('./components/Production/TVDashboard').then(m => ({ default: m.default })));
const SalesTVDashboard = lazy(() => import('./components/Sales/SalesTVDashboard').then(m => ({ default: m.default })));
const BugManagement = lazy(() => import('./components/Admin/BugManagement').then(m => ({ default: m.default })));
const EULA = lazy(() => import('./components/Public/EULA').then(m => ({ default: m.EULA })));
const PrivacyPolicy = lazy(() => import('./components/Public/PrivacyPolicy').then(m => ({ default: m.PrivacyPolicy })));
const FeedbackPage = lazy(() => import('./components/Public/FeedbackPage').then(m => ({ default: m.FeedbackPage })));
const TradeshowKiosk = lazy(() => import('./components/Kiosk/TradeshowKiosk').then(m => ({ default: m.TradeshowKiosk })));
const ProposalTemplateManager = lazy(() => import('./components/Proposals/ProposalTemplateManager').then(m => ({ default: m.default })));
const VehicleManagement = lazy(() => import('./components/Admin/VehicleManagement').then(m => ({ default: m.default })));
const MileageEntryForm = lazy(() => import('./components/Shared/MileageEntryForm').then(m => ({ default: m.default })));
const CreateSecurityContractModal = lazy(() => import('./components/Finance/CreateSecurityContractModal'));
const AddProjectTimeModal = lazy(() => import('./components/Projects/AddProjectTimeModal').then(m => ({ default: m.AddProjectTimeModal })));

// Loading component
function LoadingFallback() {
  return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <div className="inline-block animate-spin rounded-full h-8 w-8 border-[3px] border-blue-500 border-t-transparent"></div>
    </div>
  );
}

// Portal module guard: checks if a module is enabled before rendering
function PortalModuleGuard({ moduleKey, children }: { moduleKey: string; children: React.ReactNode }) {
  const { profile } = useAuth();
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!profile?.organization_id) return;
    Promise.resolve(supabase
      .from('company_settings')
      .select(moduleKey)
      .eq('organization_id', profile.organization_id)
      .maybeSingle()
      .overrideTypes<Record<string, boolean>, { merge: false }>())
      .then(({ data }) => {
        if (cancelled) return;
        setAllowed(data?.[moduleKey] ?? false);
      })
      .catch(() => {
        if (!cancelled) setAllowed(false);
      });
    return () => { cancelled = true; };
  }, [moduleKey, profile?.organization_id]);

  if (allowed === null) return <LoadingFallback />;
  if (!allowed) {
    window.location.replace('/portal');
    return <LoadingFallback />;
  }
  return <>{children}</>;
}

function PortalSupportRoute() {
  const { profile } = useAuth();
  const organizationId = profile?.organization_id;
  const [settings, setSettings] = useState<{ organizationId: string; projects: boolean; service: boolean } | null>(null);

  useEffect(() => {
    if (!organizationId) return;
    let active = true;
    void (async () => {
      const { data, error } = await supabase.from('company_settings')
        .select('portal_tasks_enabled, portal_vip_service_requests_enabled')
        .eq('organization_id', organizationId)
        .maybeSingle();
      if (!active) return;
      const projects = !error && data?.portal_tasks_enabled === true;
      setSettings({
        organizationId, projects,
        service: !error && (data?.portal_vip_service_requests_enabled ?? projects),
      });
    })();
    return () => { active = false; };
  }, [organizationId]);

  const serviceRequested = new URLSearchParams(window.location.search).get('tab') === 'service-requests';
  const current = settings?.organizationId === organizationId ? settings : null;
  const allowed = current && (serviceRequested ? current.service : current.projects);
  useEffect(() => {
    if (current && !allowed) window.location.replace('/portal');
  }, [current, allowed]);

  if (!current || !allowed) return <LoadingFallback />;
  return <PortalPunchlist showProjects={current.projects} showServiceRequests={current.service} />;
}

function AppContent() {
  const { user, profile, loading, isPasswordRecovery, isPortalUser, signOut } = useAuth();
  const [assistGuestCode, setAssistGuestCode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('code'));
  const { starredModules, hasModuleAccess: checkModuleAccess, modules: departmentModules, loading: departmentsLoading } = useDepartments();
  const [directoryEnabled, setDirectoryEnabled] = useState(false);
  useEffect(() => { if (!profile?.id) return; let active=true; const refresh=()=>{void supabase.rpc('company_directory_enabled').then(({data,error})=>{if(active)setDirectoryEnabled(!error && Boolean(data));});};refresh();window.addEventListener('company-directory-changed',refresh);return()=>{active=false;window.removeEventListener('company-directory-changed',refresh)};},[profile?.id]);
  const openAIAssistantRef = useRef<(() => void) | null>(null);
  const [showContactForm, setShowContactForm] = useState(false);
  const [showLeadForm, setShowLeadForm] = useState(false);
  const [aiLeadPrefill, setAiLeadPrefill] = useState<LeadPrefill | null>(null);
  const [createInternalChatRequested, setCreateInternalChatRequested] = useState(false);
  const [showFlowUpdate, setShowFlowUpdate] = useState(false);
  const [showServiceRequestForm, setShowServiceRequestForm] = useState(false);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [aiTaskPrefill, setAiTaskPrefill] = useState<{ contactId?: string; contactName?: string; title?: string; description?: string; priority?: string; dueDate?: string } | null>(null);
  const [taskFormMode, setTaskFormMode] = useState<'assignment' | 'support' | null>(null);
  const [showJobMediaUpload, setShowJobMediaUpload] = useState(false);
  const [showAddProjectTime, setShowAddProjectTime] = useState(false);
  const [showTellUsModal, setShowTellUsModal] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('leadId'));
  const [openTaskId, setOpenTaskId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('taskId'));
  const [openFlowThreadId, setOpenFlowThreadId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('threadId'));
  const openSalesDashboardRecord = (record: SalesRecord) => {
    if (record.kind === 'proposal') { setOpenProposalId(record.id); setActiveTab('proposals'); }
    else if (record.kind === 'lead') { setSelectedLeadId(record.id); }
    else if (record.kind === 'order') { setOpenSalesOrderId(record.id); setActiveTab('sales_orders'); }
    else if (record.kind === 'contact') openContactRecord(record.id);
  };
  const navigateSalesDashboard = (tab: string, recordId?: string) => {
    if (recordId && tab === 'work_orders') setSelectedWorkOrderId(recordId);
    if (recordId && tab === 'pipeline_board') { setSelectedLeadId(recordId); return; }
    setActiveTab(tab);
  };
  const [openProposalId, setOpenProposalId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('proposalId'));
  const [aiDesignBrief, setAiDesignBrief] = useState<{ title?: string; customerName?: string; notes?: string } | null>(null);
  const [aiServiceRequestPrefill, setAiServiceRequestPrefill] = useState<ServiceRequestPrefill | null>(null);
  const [showAiSecurityContractModal, setShowAiSecurityContractModal] = useState(false);
  const [aiSecurityContractPrefill, setAiSecurityContractPrefill] = useState<SecurityContractPrefill | null>(null);
  const [openSalesOrderId, setOpenSalesOrderId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('openOrderId'));
  const [invoiceContactFilter, setInvoiceContactFilter] = useState<string | null>(null);
  const [openChangeOrderId, setOpenChangeOrderId] = useState<string | null>(() => new URLSearchParams(window.location.search).get('coId'));
  const [salesRepAIContext, setSalesRepAIContext] = useState<SalesRepAIContext | null>(null);
  const [workOrderOpenedFromTime, setWorkOrderOpenedFromTime] = useState(false);
  const [selectedWorkOrderId, setSelectedWorkOrderId] = useState<string | null>(() => {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('workOrderId');
  });
  const [showDesignBriefModal, setShowDesignBriefModal] = useState(false);
  const [activeTab, setActiveTabState] = useState<string>(() => {
    return pageFromLocation(window.location, 'feed');
  });
  const setActiveTab = React.useCallback((tab: string) => {
    setAssistGuestCode(null);
    const page = resolveLegacyPage(tab);
    const current = new URL(window.location.href);
    if (profile && !isPortalUser && (current.pathname === '/' || workspacePage(current.pathname))) {
      const next = workspaceUrl(current, page);
      if (next && pageFromLocation(current) !== page) {
        window.history.pushState({}, '', next);
        setCurrentPath(window.location.pathname);
      }
    }
    setActiveTabState(page);
  }, [profile, isPortalUser]);
  function openContactRecord(id: string) {
    setActiveTab('contacts');
    const url = new URL(window.location.href);
    url.searchParams.set('contactId', id);
    window.history.replaceState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  // Standalone popouts use their own layout.
  const isStandalone = new URLSearchParams(window.location.search).get('standalone') === 'true';
  const phoneNavigation = !isStandalone && isPhoneDevice(navigator.userAgent);
  const profileReturnTab = useRef<string>('feed');
  const closePhoneProfile = () => setActiveTab(profileReturnTab.current);
  const togglePhoneProfile = () => {
    if (activeTab === 'preferences') { closePhoneProfile(); return; }
    profileReturnTab.current = activeTab;
    setActiveTab('preferences');
  };
  const [phoneMenuOpen, setPhoneMenuOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    const saved = localStorage.getItem('departmentSidebarOpen');
    return saved !== null ? saved === 'true' : false;
  });
  const [sidebarPinned, setSidebarPinned] = useState(() => {
    const saved = localStorage.getItem('departmentSidebarPinned');
    return saved === 'true';
  });
  const [bookmarksVisible, setBookmarksVisible] = useState(true);
  useEffect(() => {
    if (!profile?.id) return;
    setBookmarksVisible(localStorage.getItem(`mjv-bookmarks-visible-${profile.id}`) !== 'false');
  }, [profile?.id]);
  const toggleBookmarks = () => {
    if (!profile?.id) return;
    setBookmarksVisible(current => {
      localStorage.setItem(`mjv-bookmarks-visible-${profile.id}`, String(!current));
      return !current;
    });
  };
  const [currentPath, setCurrentPath] = useState(window.location.pathname);
  const isGuestAssist = currentPath === '/assist' && (assistGuestCode !== null || !user || isPortalUser);
  const [_currentHash, setCurrentHash] = useState(window.location.hash);

  // Record a visit only when the logical workspace page changes, not on each render.
  const lastTrackedPage = useRef('');
  useEffect(() => {
    if (!user?.id || !profile?.organization_id || isPortalUser || loading) return;
    const path = window.location.pathname;
    const page = path === '/' || workspacePage(path) ? 'workspace/' + activeTab : path;
    if (lastTrackedPage.current === page) return;
    lastTrackedPage.current = page;
    void recordPageVisit(user.id, profile.organization_id, page);
  }, [user?.id, profile?.organization_id, isPortalUser, loading, activeTab, currentPath]);

  const notificationCount = useNotificationCount();

  useEffect(() => {
    document.title = notificationCount > 0 ? `(${notificationCount}) MyJobView` : 'MyJobView';
  }, [notificationCount]);

  // Record the module/page the authenticated employee is actively using.
  // This is application activity, not payroll/worked-time tracking.
  useEffect(() => {
    if (!user?.id || !profile?.id || isPortalUser) return;

    const recordPage = () => {
      const sessionId = (window as any).__currentSessionId || null;
      Promise.resolve(supabase.rpc('update_session_activity', {
        p_user_id: user.id,
        p_page: activeTab,
        p_session_id: sessionId,
      })).then(() => {}).catch(() => {});
    };

    recordPage();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') recordPage();
    }, 60_000);

    return () => window.clearInterval(interval);
  }, [activeTab, user?.id, profile?.id, isPortalUser]);

  const toggleSidebar = () => {
    if (phoneNavigation) {
      setPhoneMenuOpen(open => !open);
      return;
    }
    if (sidebarPinned) return;
    setSidebarOpen(!sidebarOpen);
  };

  const toggleSidebarPin = () => {
    const newPinned = !sidebarPinned;
    setSidebarPinned(newPinned);
    localStorage.setItem('departmentSidebarPinned', newPinned.toString());
    if (newPinned) {
      setSidebarOpen(true);
    }
  };

  useEffect(() => {
    localStorage.setItem('departmentSidebarOpen', sidebarOpen.toString());
  }, [sidebarOpen]);

  useEffect(()=>{if(!profile?.id)return;const sync=()=>{syncVisitEvents(profile.id).catch(console.error);};sync();window.addEventListener('online',sync);return()=>window.removeEventListener('online',sync);},[profile?.id]);

  // Initialize state from URL on mount
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlProposalId = urlParams.get('proposalId');
    const urlLeadId = urlParams.get('leadId');
    const urlTaskId = urlParams.get('taskId');
    const urlThreadId = urlParams.get('threadId');
    const urlCoId = urlParams.get('coId');
    const urlSalesOrderId = urlParams.get('openOrderId');

    if (urlProposalId) setOpenProposalId(urlProposalId);
    if (urlLeadId) setSelectedLeadId(urlLeadId);
    if (urlTaskId) setOpenTaskId(urlTaskId);
    if (urlThreadId) setOpenFlowThreadId(urlThreadId);
    if (urlCoId) setOpenChangeOrderId(urlCoId);
    if (urlSalesOrderId) setOpenSalesOrderId(urlSalesOrderId);
  }, []);


  useEffect(() => {
    offlineStorage.init();
    syncManager.startAutoSync();
  }, []);

  const checkModuleAccessRef = React.useRef(checkModuleAccess);
  checkModuleAccessRef.current = checkModuleAccess;
  const activeTabRef = React.useRef(activeTab);
  activeTabRef.current = activeTab;

  useEffect(() => {
    if (isGuestAssist) return;
    if (profile && !departmentsLoading && departmentModules.length > 0) {
      const currentTab = activeTabRef.current;
      if (!currentTab || currentTab === 'feed') return;

      if ((currentTab === 'settings' || currentTab.startsWith('settings_')) && profile.role === 'admin') return;
      if (currentTab === 'daily_sales_report_import' && profile.role === 'admin') return;
      // Assist enforces dealer enrollment and operator grants through its own RPCs.
      // It is a Help workspace, not a department_modules entry.
      if (currentTab === 'assist' || currentTab === 'preferences' || currentTab === 'company_directory') return;

      const hasAccess = checkModuleAccessRef.current(currentTab);
      if (!hasAccess) {
        setActiveTab('feed');
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, departmentsLoading, departmentModules, isGuestAssist]);

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname);
      setAssistGuestCode(new URLSearchParams(window.location.hash.slice(1)).get('code'));
      setCurrentHash(window.location.hash);

      // Restore state from URL when using browser back/forward
      const urlParams = new URLSearchParams(window.location.search);
      const urlProposalId = urlParams.get('proposalId');
      const urlLeadId = urlParams.get('leadId');
      const urlTaskId = urlParams.get('taskId');
      const urlThreadId = urlParams.get('threadId');
      const urlCoId = urlParams.get('coId');
      const urlSalesOrderId = urlParams.get('openOrderId');
      const urlWorkOrderId = urlParams.get('workOrderId');

      setActiveTabState(pageFromLocation(window.location));

      setOpenProposalId(urlProposalId);
      setSelectedLeadId(urlLeadId);
      setOpenTaskId(urlTaskId);
      setOpenFlowThreadId(urlThreadId);
      setOpenChangeOrderId(urlCoId);
      setOpenSalesOrderId(urlSalesOrderId);
      setSelectedWorkOrderId(urlWorkOrderId);
    };

    const handleHashChange = () => {
      const code = new URLSearchParams(window.location.hash.slice(1)).get('code');
      if (window.location.pathname === '/assist' && code !== null) setAssistGuestCode(code);
      setCurrentHash(window.location.hash);
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  // Save active tab to localStorage and update URL whenever state changes
  useEffect(() => {
    if (isGuestAssist || !profile || isPortalUser || isPasswordRecovery || loading) return;
    if (isPortalProposalRoute(currentPath, window.location.search, isPortalUser, !!localStorage.getItem('admin_impersonating_contact'))) return;
    if (currentPath !== '/' && !workspacePage(currentPath)) return;
    const urlParams = new URLSearchParams(window.location.search);
    urlParams.delete('tab');

    // Update opened item parameters
    if (openProposalId) {
      urlParams.set('proposalId', openProposalId);
    } else {
      urlParams.delete('proposalId');
    }

    if (selectedLeadId) {
      urlParams.set('leadId', selectedLeadId);
    } else {
      urlParams.delete('leadId');
    }

    if (openTaskId) {
      urlParams.set('taskId', openTaskId);
    } else {
      urlParams.delete('taskId');
    }

    if (openFlowThreadId) {
      urlParams.set('threadId', openFlowThreadId);
    } else {
      urlParams.delete('threadId');
    }

    if (openChangeOrderId) {
      urlParams.set('coId', openChangeOrderId);
    } else {
      urlParams.delete('coId');
    }

    if (openSalesOrderId) {
      urlParams.set('openOrderId', openSalesOrderId);
    } else {
      urlParams.delete('openOrderId');
    }

    if (selectedWorkOrderId) {
      urlParams.set('workOrderId', selectedWorkOrderId);
    } else {
      urlParams.delete('workOrderId');
    }

    // Update the URL without reloading the page
    const location = new URL(window.location.href);
    location.search = urlParams.toString();
    const newUrl = workspaceUrl(location, activeTab);
    if (newUrl) {
      window.history.replaceState({}, '', newUrl);
      setCurrentPath(window.location.pathname);
    }
  }, [activeTab, openProposalId, selectedLeadId, openTaskId, openFlowThreadId, openChangeOrderId, openSalesOrderId, selectedWorkOrderId, currentPath, profile, isPortalUser, isPasswordRecovery, loading, isGuestAssist]);

  // Close all modals when switching tabs to prevent overlay issues
  useEffect(() => {
    setShowContactForm(false);
    setShowLeadForm(false);
    if (activeTab !== 'feed') setCreateInternalChatRequested(false);
    setShowServiceRequestForm(false);
    setShowTaskForm(false);
    setShowJobMediaUpload(false);
  }, [activeTab]);

  if (isGuestAssist) {
    return <Suspense fallback={<LoadingFallback />}><AssistGuestPage key={assistGuestCode ?? 'manual'} initialCode={assistGuestCode || ''} /></Suspense>;
  }

  if (currentPath === '/shared/proposal') {
    return <Suspense fallback={<LoadingFallback />}><SharedProposalPage /></Suspense>;
  }

  if (loading) {
    return <BrandedLoading message="Loading your workspace..." />;
  }

  // --- PORTAL USER ISOLATION ---
  // Portal users (customers) must ONLY ever see portal paths and security-onboarding.
  // This allowlist check fires before any other route is evaluated, so there is no
  // timing window or unguarded route that could expose internal admin pages.
  const PORTAL_ALLOWED_PATHS = [
    '/portal',
    '/portal/dashboard',
    '/portal/security',
    '/portal/service-approval',
    '/portal/punchlist',
    '/portal/proposals',
    '/portal/vip-membership',
    '/portal/contact',
    '/portal/membership',
    '/portal/signup',
    '/lost-opportunity-review',
    '/proposal-check-response',
    '/security-onboarding',
    '/onboarding',
    '/login',
    '/punchlist',
    '/proposals',
    '/vip-membership',
    '/contact',
    '/membership',
    '/signup',
  ];

  const isPortalAllowedPath =
    PORTAL_ALLOWED_PATHS.includes(currentPath) ||
    currentPath.startsWith('/portal/proposals/') ||
    currentPath.startsWith('/proposals/');

  const isPublicMarketingRoot =
    (window.location.hostname === 'myjobview.com' || window.location.hostname === 'www.myjobview.com') &&
    (currentPath === '/' || currentPath === '');

  if (isPortalUser && user && !isPortalAllowedPath && !isPublicMarketingRoot) {
    // If the user is navigating to the root path (/) they are trying to reach
    // the internal staff login. Sign them out of the portal session so they can
    // access the internal app, then reload to show the login form.
    if (currentPath === '/' || currentPath === '') {
      supabase.auth.signOut().then(() => {
        window.location.replace('/');
      });
      return <LoadingFallback />;
    }
    // For all other non-portal paths redirect back to the portal.
    window.location.replace('/punchlist');
    return <LoadingFallback />;
  }
  // --- END PORTAL USER ISOLATION ---

  if (currentPath === '/proposal-check-response') {
    return <Suspense fallback={<LoadingFallback />}><ProposalCheckResponse /></Suspense>;
  }

  if (currentPath === '/lost-opportunity-review') {
    return <Suspense fallback={<LoadingFallback />}><LostOpportunityForm /></Suspense>;
  }

  // Portal & public routes — must come AFTER the portal isolation guard above
  if (currentPath === '/portal/security' || currentPath === '/security-onboarding' || currentPath === '/onboarding') {
    const urlParams = new URLSearchParams(window.location.search);
    const token = urlParams.get('token');
    return (
      <Suspense fallback={<LoadingFallback />}>
        <SecurityOnboardingPortal token={token || undefined} />
      </Suspense>
    );
  }

  if (currentPath === '/portal/service-approval') {
    return <Suspense fallback={<LoadingFallback />}><ServiceApprovalPage /></Suspense>;
  }

  if (currentPath === '/portal/dashboard') {
    return <Suspense fallback={<LoadingFallback />}><PortalDashboard /></Suspense>;
  }

  // --- CROSS-DOMAIN AUTH BRIDGE ---
  // On the root domain, /auth-bridge checks for a session and redirects back to
  // the dealer subdomain with a short-lived token transfer via URL fragment.
  if (currentPath === '/auth-bridge') {
    return (
      <Suspense fallback={<BrandedLoading message="Connecting to your portal..." />}>
        <AuthBridge />
      </Suspense>
    );
  }

  // On a dealer subdomain, /auth-callback receives the transferred session and
  // establishes it in this origin's localStorage.
  if (currentPath === '/auth-callback') {
    return (
      <Suspense fallback={<BrandedLoading message="Signing you in..." />}>
        <AuthCallback />
      </Suspense>
    );
  }

  // --- CLEAN SUBDOMAIN ROUTES (mirror the /portal/* routes for dealer subdomains) ---
  if (currentPath === '/login' || currentPath === '/portal') {
    const portalTokenParam = new URLSearchParams(window.location.search).get('portal_token');
    if (portalTokenParam) {
      localStorage.removeItem('admin_impersonating_contact');
      localStorage.removeItem('admin_impersonating_name');
    }
    const impersonatingContactId = localStorage.getItem('admin_impersonating_contact');
    if (impersonatingContactId) {
      return (
        <Suspense fallback={<LoadingFallback />}>
          <PortalDashboard />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PortalLogin />
      </Suspense>
    );
  }

  if (currentPath === '/punchlist' || currentPath === '/portal/punchlist') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PortalSupportRoute />
      </Suspense>
    );
  }

  if (isPortalProposalRoute(currentPath, window.location.search, isPortalUser, !!localStorage.getItem('admin_impersonating_contact'))) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PortalModuleGuard moduleKey="portal_proposals_enabled">
          <PortalProposals />
        </PortalModuleGuard>
      </Suspense>
    );
  }

  if (currentPath === '/vip-membership' || currentPath === '/portal/vip-membership') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PortalVIPMembership />
      </Suspense>
    );
  }

  if (currentPath === '/contact' || currentPath === '/portal/contact') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PortalContactUs />
      </Suspense>
    );
  }

  if (currentPath === '/membership' || currentPath === '/portal/membership') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PublicVIPMembership />
      </Suspense>
    );
  }

  if (currentPath === '/signup' || currentPath === '/portal/signup') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PortalSignup />
      </Suspense>
    );
  }

  if (currentPath === '/portal/vip-benefits') {
    window.location.replace('/vip-membership');
    return null;
  }

  const publicCardSlug = workspacePage(currentPath) ? null : getBusinessCardSlugFromLocation(currentPath, window.location.hostname);
  if (publicCardSlug) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <BusinessCardPage slug={publicCardSlug} isOwnCard={false} />
      </Suspense>
    );
  }

  // Public marketing homepage is root-domain only. Keep dealer subdomains and all
  // existing portal, bridge, and callback routes unchanged.
  if (isPublicMarketingRoot) {
    return <Suspense fallback={<LoadingFallback />}><MarketingHomepage /></Suspense>;
  }

  // Staff entering from the public homepage keep their existing authentication.
  // Signed-in staff are routed using their authenticated organization membership.
  if (isPublicMarketingRoot === false &&
      (window.location.hostname === 'myjobview.com' || window.location.hostname === 'www.myjobview.com') &&
      currentPath === '/dealer-login' && user && profile && !isPortalUser) {
    return <Suspense fallback={<LoadingFallback />}><DealerLoginRedirect userId={user.id} /></Suspense>;
  }

  // --- INTERNAL-ONLY ROUTES (portal users never reach below this point) ---

  if (currentPath === '/calendar') {
    if (!user || !profile) return <LoginForm />;
    return (
      <Suspense fallback={<LoadingFallback />}>
        <CalendarPopout />
      </Suspense>
    );
  }

  if (currentPath === '/feedback') {
    if (!user || !profile) return <LoginForm />;
    return (
      <Suspense fallback={<LoadingFallback />}>
        <FeedbackPage />
      </Suspense>
    );
  }

  if (currentPath === '/eula') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <EULA />
      </Suspense>
    );
  }

  if (currentPath === '/privacy-policy') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PrivacyPolicy />
      </Suspense>
    );
  }

  if (currentPath === '/kiosk') {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <TradeshowKiosk />
      </Suspense>
    );
  }

  if (currentPath === '/tv-dashboard') {
    if (!user || !profile) return <LoginForm />;
    return (
      <Suspense fallback={<LoadingFallback />}>
        <TVDashboard />
      </Suspense>
    );
  }

  if (currentPath === '/sales-tv-dashboard') {
    if (!user || !profile) return <LoginForm />;
    if (!['admin', 'manager', 'sales_manager'].includes(profile.role)) {
      return (
        <div className="theme-workspace h-screen bg-workspace flex items-center justify-center">
          <div className="text-center">
            <TrendingUp size={64} className="mx-auto text-muted mb-4" />
            <h2 className="text-2xl font-bold text-primary mb-2">Access Denied</h2>
            <p className="text-muted">You don't have permission to access the Sales TV Dashboard.</p>
          </div>
        </div>
      );
    }
    return (
      <Suspense fallback={<LoadingFallback />}>
        <SalesTVDashboard />
      </Suspense>
    );
  }

  if (currentPath === '/sales-order-fullscreen') {
    if (!user || !profile) {
      return <LoginForm />;
    }

    const urlParams = new URLSearchParams(window.location.search);
    const soId = urlParams.get('id');
    const soActiveTab = urlParams.get('activeTab') as 'tasks' | 'scope' | 'primary_scope' | 'billing' | 'change_orders' | 'project' | 'reports' | 'stats' | 'commissions' | null;

    if (!soId) {
      return (
        <div className="theme-workspace h-screen bg-workspace flex items-center justify-center">
          <p className="text-muted">No sales order specified.</p>
        </div>
      );
    }

    return (
      <div className="theme-workspace h-screen bg-workspace flex flex-col overflow-auto p-3 sm:p-6">
        <Suspense fallback={<LoadingFallback />}>
          <SalesOrderDetail orderId={soId} onBack={() => window.close()} isStandalone={true} initialTab={soActiveTab ?? undefined} />
        </Suspense>
      </div>
    );
  }

  if (currentPath.replace(/\/$/, '') === '/proposals-fullscreen') {
    if (!user || !profile) {
      return <LoginForm />;
    }

    // Wait for permissions to load before deciding access.
    if (departmentsLoading) {
      return <LoadingFallback />;
    }

    if (!checkModuleAccess('proposals')) {
      return (
        <div className="theme-workspace h-screen bg-workspace flex items-center justify-center">
          <div className="text-center">
            <FileText size={64} className="mx-auto text-muted mb-4" />
            <h2 className="text-2xl font-bold text-primary mb-2">Access Denied</h2>
            <p className="text-muted">You don't have permission to access Proposals.</p>
          </div>
        </div>
      );
    }

    // Check if there's an 'id' parameter - if so, open in standalone mode
    const urlParams = new URLSearchParams(window.location.search);
    const proposalId = urlParams.get('id');

    return (
      <div className="theme-workspace h-screen bg-workspace flex flex-col overflow-hidden">
        <Suspense fallback={<LoadingFallback />}>
          <ProposalsView isStandalone={!!proposalId} openProposalId={proposalId} />
        </Suspense>
      </div>
    );
  }

  if (isPasswordRecovery || !user || !profile) {
    // If already logged in on root domain with redirect_to, send to bridge
    const redirectParam = new URLSearchParams(window.location.search).get('redirect_to');
    if (!isPasswordRecovery && user && redirectParam && isValidReturnHost(redirectParam)) {
      const returnPath = new URLSearchParams(window.location.search).get('return_path') || (window.location.pathname + window.location.search + window.location.hash);
      const bridgeUrl = new URL('/auth-bridge', window.location.origin);
      bridgeUrl.searchParams.set('return_to', redirectParam);
      bridgeUrl.searchParams.set('path', returnPath);
      window.location.replace(bridgeUrl.toString());
      return <LoadingFallback />;
    }
    if (isPasswordRecovery) return <PasswordSetup />;
    return <LoginForm />;
  }

  if (!profile.is_active) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-red-900 via-orange-900 to-pink-900 flex items-center justify-center p-4">
        <div className="bg-gray-900/90 backdrop-blur-xl rounded-2xl shadow-2xl border border-red-500/30 p-8 max-w-md text-center">
          <h2 className="text-2xl font-bold text-white mb-2">Access Revoked</h2>
          <p className="text-gray-300">
            Your access to this application has been revoked. Please contact your administrator.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`theme-workspace workspace-shell bg-workspace flex flex-col overflow-hidden ${phoneNavigation ? 'h-[100dvh]' : 'min-h-screen'}`}>
      <OfflineIndicator />
      <EmployeeWelcomeOnboarding />
      {!isStandalone && (
        <>
          <Header
            onCreateContact={() => setShowContactForm(true)}
            onCreateLead={() => setShowLeadForm(true)}
            onCreateInternalChat={['contacts', 'projects', 'work_orders'].some(checkModuleAccess) ? () => { setCreateInternalChatRequested(true); setActiveTab('feed'); } : undefined}
            onCreateFlowUpdate={['contacts', 'projects', 'work_orders'].some(checkModuleAccess) ? () => setShowFlowUpdate(true) : undefined}
            onCreateServiceRequest={() => setShowServiceRequestForm(true)}
            onCreateSupportRequest={checkModuleAccess('tasks') ? () => {
              setAiTaskPrefill(null);
              setTaskFormMode('support');
            } : undefined}
            onCreateTask={() => {
              setAiTaskPrefill(null);
              setTaskFormMode('assignment');
            }}
            onCreateJobMedia={() => setShowJobMediaUpload(true)}
            onCreateProjectTime={['admin', 'manager', 'service_manager', 'sales_manager'].includes(profile.role) ? () => setShowAddProjectTime(true) : undefined}
            onLeadClick={(leadId) => setSelectedLeadId(leadId)}
            onTaskClick={(taskId) => {
              setOpenTaskId(taskId);
              setActiveTab('tasks');
            }}
            onMessageClick={(threadId) => {
              setOpenFlowThreadId(threadId);
              setActiveTab('feed');
            }}
            onProposalClick={(proposalId) => {
              setOpenProposalId(proposalId);
              setActiveTab('proposals');
            }}
            activeTab={activeTab}
            phone={phoneNavigation}
            phoneNavigationOpen={phoneMenuOpen}
            onTabChange={setActiveTab}
            isAdmin={profile.role === 'admin'}
            onMenuToggle={toggleSidebar}
            onNavigate={(tab, params) => {
              setActiveTab(tab);
              if (params?.workOrderId) setSelectedWorkOrderId(params.workOrderId);
            }}
            onOpenAIAssistant={() => openAIAssistantRef.current?.()}
          />
          <MessageTicker />
        </>
      )}

      {!isStandalone && (
        <DepartmentSidebar
          activeModule={activeTab}
          onModuleChange={setActiveTab}
          phone={phoneNavigation}
          isOpen={phoneNavigation ? phoneMenuOpen : sidebarOpen}
          onToggle={toggleSidebar}
          isPinned={!phoneNavigation && sidebarPinned}
          onPinToggle={phoneNavigation ? undefined : toggleSidebarPin}
          bookmarksVisible={bookmarksVisible}
          onBookmarksToggle={toggleBookmarks}
        />
      )}

      <div className={`flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden transition-all duration-300 ${phoneNavigation ? 'phone-workspace-content' : ''} ${!isStandalone && !phoneNavigation && sidebarPinned ? 'sm:pl-64' : ''}`}>
        {!isStandalone && bookmarksVisible && starredModules.length > 0 && (
          <div className="hidden sm:block border-b border-subtle bg-canvas px-3 sm:px-4 lg:px-5 py-0.5 [@media(pointer:coarse)]:py-1.5">
            <QuickAccessNavigation activeModule={activeTab} onModuleChange={setActiveTab} />
          </div>
        )}
        <main
          className={`min-h-0 min-w-0 flex-1 overflow-y-auto ${isStandalone ? 'w-full' : 'w-full px-2 sm:px-4 lg:px-5 py-2 sm:py-4'}`}
          data-workspace-page={activeTab}
          style={{ scrollbarGutter: 'auto' }}
        >
        <Suspense fallback={<LoadingFallback />}>
          {activeTab === 'time' && <EmployeeTimeClock key={activeTab} onNavigate={setActiveTab} onOpenWorkOrder={(id) => { setWorkOrderOpenedFromTime(true); setSelectedWorkOrderId(id); setActiveTab('work_orders'); }} />}
          {activeTab === 'contacts' && checkModuleAccess('contacts') && (
            <ContactsView
              key={activeTab}
              onNavigateToProposal={(proposalId) => {
                setOpenProposalId(proposalId);
                setActiveTab('proposals');
              }}
              onNavigateToInvoices={(contactId) => {
                setInvoiceContactFilter(contactId);
                setActiveTab('invoices');
              }}
            />
          )}
          {(activeTab === 'feed' || activeTab === 'tasks') && (checkModuleAccess('feed') || checkModuleAccess('messages') || checkModuleAccess('tasks')) && (
            <MasterFeed
              key={activeTab}
              initialTaskView={activeTab === 'tasks' && checkModuleAccess('tasks')}
              tasksContent={checkModuleAccess('tasks') ? <TasksView initialShowForm={showTaskForm} onFormClose={() => setShowTaskForm(false)} openTaskId={openTaskId} onTaskOpened={() => setOpenTaskId(null)} /> : undefined}
              onLeadClick={setSelectedLeadId}
              createRequested={createInternalChatRequested}
              onCreateOpened={() => setCreateInternalChatRequested(false)}
              openThreadId={openFlowThreadId}
              onThreadSelected={setOpenFlowThreadId}
              onOpenProposal={(proposalId, threadId) => {
                setOpenProposalId(proposalId);
                setActiveTab('proposals');
                if (threadId) {
                  const url = new URL(window.location.href);
                  url.searchParams.set('openQA', 'true');
                  url.searchParams.set('threadId', threadId);
                  window.history.pushState({}, '', url);
                }
              }}
            />
          )}

          {(activeTab === 'proposals' || activeTab === 'sales') && checkModuleAccess('proposals') && (
            <ProposalsView
              key={activeTab}
              openProposalId={openProposalId}
              onProposalOpened={() => setOpenProposalId(null)}
              onSelectSalesOrder={(salesOrderId) => {
                setOpenSalesOrderId(salesOrderId);
                setActiveTab('sales_orders');
              }}
              onNavigateToSalesOrders={() => setActiveTab('sales_orders')}
              onNavigateToSalesStats={() => setActiveTab('sales_dashboard')}
              autoOpenQA={typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('openQA') === 'true'}
              autoThreadId={typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('threadId') : null}
            />
          )}
          {activeTab === 'assist' && <AssistPage key={profile.organization_id} />}
          {activeTab === 'projects' && checkModuleAccess('projects') && <ProjectsView key={activeTab} />}
          {activeTab === 'labor_dashboard' && profile.role==='admin' && <TechStats key={activeTab}/>}
          {['payroll', 'time_approval'].includes(activeTab) && <WorkspaceTabs key={activeTab} title="Time & Payroll" onSelect={setActiveTab} initial={activeTab} tabs={[
            ...(checkModuleAccess('time_approval') ? [{ key: 'time_approval', label: 'Review', content: <FinanceTimeWorkspace review onPayroll={checkModuleAccess('payroll') ? () => setActiveTab('payroll') : undefined} /> }] : []),
            ...(checkModuleAccess('payroll') ? [{ key: 'payroll', label: 'Payroll', content: <FinanceTimeWorkspace /> }] : []),
          ]} />}
          {activeTab === 'finance_dashboard' && checkModuleAccess('finance_dashboard') && <FinanceDashboard key={activeTab} />}
          {activeTab === 'credit_memos' && checkModuleAccess('credit_memos') && profile.organization_id && <CreditMemosView key={profile.organization_id} organizationId={profile.organization_id} />}
          {activeTab === 'invoices' && checkModuleAccess('invoices') && (
            <InvoicesView
              key={activeTab}
              contactIdFilter={invoiceContactFilter ?? undefined}
              onClearContactFilter={() => setInvoiceContactFilter(null)}
              onNavigateToContact={(contactId) => {
                const url = new URL(window.location.href);
                url.searchParams.set('contactId', contactId);
                window.history.replaceState({}, '', url);
                setActiveTab('contacts');
              }}
            />
          )}
          {(activeTab === 'commissions' || activeTab === 'commission_management') && checkModuleAccess('commissions') && <CommissionsPage key="commissions" />}
          {activeTab === 'recur' && checkModuleAccess('recur') && <RecurView key={activeTab} />}
          {activeTab === 'products' && profile.role === 'admin' && <Settings key={activeTab} />}

          {activeTab === 'calendar' && checkModuleAccess('calendar') && <AppointmentsCalendar key={activeTab} />}
          {activeTab === 'products_catalog' && checkModuleAccess('products_catalog') && <ProductsManagement key={activeTab} />}
          {activeTab === 'inventory' && checkModuleAccess('inventory') && <InventoryDashboard key={activeTab} />}
          {activeTab === 'purchase_orders' && checkModuleAccess('purchase_orders') && <PurchaseOrders key={activeTab} />}
          {activeTab === 'job_photos' && checkModuleAccess('job_photos') && (
            <JobPhotosGallery
              key={activeTab}
              onClose={() => setShowJobMediaUpload(false)}
            />
          )}
          {activeTab === 'parts_requests' && checkModuleAccess('parts_requests') && <PartsRequestManagement key={activeTab} />}
          {activeTab === 'service_billing' && checkModuleAccess('service_billing') && <ServiceBillingQueue key={activeTab} />}
          {activeTab === 'tech_map' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="map" />}
          {activeTab === 'tech_status' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="tech_status" />}
          {(activeTab === 'travel_bonus' || activeTab === 'travel_bonus_settings') && checkModuleAccess('travel_bonus') && <TravelBonusQueue key="travel_bonus" />}

          {activeTab === 'work_orders' && checkModuleAccess('work_orders') && (
            selectedWorkOrderId
              ? <WorkOrderDetail key={selectedWorkOrderId} workOrderId={selectedWorkOrderId} onBack={() => { setSelectedWorkOrderId(null); if (workOrderOpenedFromTime) { setWorkOrderOpenedFromTime(false); setActiveTab('time'); } }} />
              : <WorkOrdersList key="work_orders_list" onSelectWorkOrder={setSelectedWorkOrderId} />
          )}
          {activeTab === 'change_orders' && checkModuleAccess('change_orders') && (
            <ChangeOrdersView
              key={activeTab}
              initialCoId={openChangeOrderId}
              onCoOpened={() => setOpenChangeOrderId(null)}
              onCoIdChange={setOpenChangeOrderId}
            />
          )}
          {activeTab === 'materials' && (
            <div key={activeTab} className="text-center text-gray-500 py-12">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Materials Tracking</h3>
              <p className="text-gray-400">Coming soon</p>
            </div>
          )}
          {activeTab === 'tech_center' && checkModuleAccess('tech_center') && <TechnicianWorkCenter key={activeTab} />}
          {activeTab === 'tech_stats' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="tech_stats" />}

          {activeTab === 'sales_orders' && checkModuleAccess('sales_orders') && (
            <SalesOrdersView
              key={activeTab}
              openOrderId={openSalesOrderId}
              onOrderOpened={() => setOpenSalesOrderId(null)}
              onRevertToProposal={(proposalId) => {
                setOpenProposalId(proposalId);
                setActiveTab('proposals');
              }}
            />
          )}
          {['sales_dashboard', 'sales_performance', 'pipeline_board'].includes(activeTab) && (
            <WorkspaceTabs key={activeTab} title="Sales Dashboard" initial={activeTab === 'sales_performance' ? 'sales_dashboard' : activeTab} onSelect={setActiveTab} tabs={[
              ...(checkModuleAccess('pipeline_board') ? [{ key: 'pipeline_board', label: 'Pipeline', content: (tabList: React.ReactNode) => <PipelineBoard tabList={tabList} onNavigate={setActiveTab} onOpenRecord={(kind, id) => {
                if (kind === 'lead') setSelectedLeadId(id);
                else if (kind === 'proposal') { setOpenProposalId(id); setActiveTab('proposals'); }
                else { setOpenSalesOrderId(id); setActiveTab('sales_orders'); }
              }} canViewLeads={checkModuleAccess('leads')} canViewProposals={checkModuleAccess('proposals')} canViewSalesOrders={checkModuleAccess('sales_orders')} /> }] : []),
              ...(checkModuleAccess('sales_dashboard') ? [{
                key: 'sales_dashboard', label: 'Performance',
                content: <SalesDashboard onProposalClick={(proposalId) => { setOpenProposalId(proposalId); setActiveTab('proposals'); }} onOpenRecord={openSalesDashboardRecord} onRepContextChange={setSalesRepAIContext} onNavigateToTab={navigateSalesDashboard} onOpenUnassignedLeads={checkModuleAccess('leads') || checkModuleAccess('fishbowl') ? () => setActiveTab('fishbowl') : undefined} />
              }] : []),
            ]} />
          )}
          {((activeTab === 'leads' && checkModuleAccess('leads')) || (activeTab === 'fishbowl' && (checkModuleAccess('fishbowl') || checkModuleAccess('leads')))) && (
            <section className="min-w-0 space-y-3">
              {checkModuleAccess('pipeline_board') && (
                <button type="button" className="text-sm text-blue-600 hover:underline" onClick={() => setActiveTab('pipeline_board')}>
                  Back to Sales Dashboard
                </button>
              )}
              <LeadsHistory key={activeTab} initialTab={activeTab === 'fishbowl' ? 'shared' : 'all'} onLeadClick={setSelectedLeadId} />
            </section>
          )}
          {activeTab === 'reviews' && checkModuleAccess('reviews') && <ReviewsView key={activeTab} />}
          {activeTab === 'sales_service_requests' && checkModuleAccess('service_requests') && <SalesServiceRequestsView key={activeTab} />}
          {activeTab === 'sticky-notes' && checkModuleAccess('sticky-notes') && <StickyNotes key={activeTab} />}
          {activeTab === 'design_queue' && checkModuleAccess('design_queue') && (
            <DesignQueue
              key={activeTab}
              onNavigateToProposal={(proposalId) => {
                setOpenProposalId(proposalId);
                setActiveTab('proposals');
              }}
              onNewBrief={() => setShowDesignBriefModal(true)}
            />
          )}
          {activeTab === 'report_templates' && checkModuleAccess('report_templates') && <ProposalTemplateManager key={activeTab} />}

          {activeTab === 'individual_dashboard' && checkModuleAccess('individual_dashboard') && <IndividualDashboard key={activeTab} onNavigate={setActiveTab} />}
          {activeTab === 'team_leaderboard' && checkModuleAccess('individual_dashboard') && <IndividualDashboard key={activeTab} onNavigate={setActiveTab} />}

          {activeTab === 'dispatch_dashboard' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} onNavigate={setActiveTab} />}
          {activeTab === 'service_requests' && checkModuleAccess('service_requests') && <ServiceRequestConsole key={activeTab} />}
          {activeTab === 'service_request_analytics' && checkModuleAccess('service_requests') && <ServiceRequestConsole key={activeTab} initialTab="analytics" />}
          {activeTab === 'project_work_orders' && checkModuleAccess('work_orders') && <ProjectWorkOrdersQueue key={activeTab} />}
          {activeTab === 'job_status' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="job_status" />}
          {activeTab === 'job_acceptance' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="job_acceptance" />}
          {activeTab === 'customer_comms' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="communications" />}
          {activeTab === 'tech_skills' && checkModuleAccess('dispatch_dashboard') && <DispatchConsole key={activeTab} initialTab="tech_skills" />}
          {activeTab === 'daily_clock' && checkModuleAccess('daily_clock') && <TimeClockHistory key={activeTab} onNavigate={setActiveTab} />}
          {activeTab === 'daily_clock_sessions' && checkModuleAccess('daily_clock') && <TimeClockHistory key={activeTab} onNavigate={setActiveTab} initialTab="sessions" />}

          {activeTab === 'production_dashboard' && checkModuleAccess('production_dashboard') && <ProductionManagerDashboard key={activeTab} />}
          {activeTab === 'production_manager' && checkModuleAccess('production_dashboard') && <ProductionManagerDashboard key={activeTab} />}
          {activeTab === 'punchlist' && checkModuleAccess('punchlist') && (
            <PunchlistAdminDashboard
              key={activeTab}
              onOpenSalesOrder={(id) => { setOpenSalesOrderId(id); setActiveTab('sales_orders'); }}
            />
          )}
          {activeTab === 'test_tune' && checkModuleAccess('test_tune') && <TestTunePerformanceDashboard key={activeTab} />}

          {activeTab === 'vip-plans' && checkModuleAccess('vip-plans') && <VIPPlanManagement key={activeTab} />}
          {activeTab === 'contract_management' && checkModuleAccess('contract_management') && <ContractManagement key={activeTab} onNavigateToImport={() => setActiveTab('contract_import')} onNavigateToOnboarding={checkModuleAccess('security_onboarding') ? () => setActiveTab('security_onboarding') : undefined} />}
          {activeTab === 'security_onboarding' && checkModuleAccess('security_onboarding') && <SecurityOnboarding key={activeTab} onNavigateToContracts={() => setActiveTab('contract_management')} canAccessContractManagement={checkModuleAccess('contract_management')} />}
          {activeTab === 'tax_reports' && checkModuleAccess('tax_reports') && <SalesTaxReports key={activeTab} onNavigateToGuide={checkModuleAccess('tax_filing_guide') ? () => setActiveTab('tax_filing_guide') : undefined} />}
          {activeTab === 'tax_filing_guide' && checkModuleAccess('tax_reports') && <SalesTaxReports key={activeTab} onNavigateToGuide={() => setActiveTab('tax_reports')} />}
          {activeTab === 'bonus_approvals' && checkModuleAccess('commissions_management') && <CommissionsPage key={activeTab} />}

          {activeTab === 'portal_punchlist' && checkModuleAccess('punchlist') && <PortalPunchlist key={activeTab} />}

          {activeTab === 'company_directory' && directoryEnabled && <CompanyDirectory key={activeTab} />}
          {activeTab === 'mycard' && <MyCardView key={activeTab} />}
          {activeTab === 'help' && <HowItWorks key={activeTab} />}
          {activeTab === 'improvements' && <ImprovementsView key={activeTab} />}

          {activeTab === 'feature_suggestions' && <ImprovementsView key={activeTab} />}


          {activeTab === 'preferences' && (
            <div key={activeTab} className="max-w-4xl mx-auto">
              {phoneNavigation && <div className="sticky top-0 z-20 flex items-center justify-between gap-3 bg-canvas text-primary px-4 py-2">
                <h1 className="text-lg font-semibold">My Profile</h1>
                <button type="button" onClick={closePhoneProfile} aria-label="Close My Profile" className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-elevated"><X className="h-5 w-5" /></button>
              </div>}
              <div className="bg-canvas text-primary rounded-xl shadow-sm border border-subtle p-4 sm:p-6">
                <UserPreferences directoryEnabled={directoryEnabled} onOpenDirectory={() => setActiveTab('company_directory')} />
              </div>
            </div>
          )}

          {(activeTab === 'settings' || activeTab.startsWith('settings_')) && profile.role === 'admin' && (
            <Settings
              key={activeTab}
              initialTab={activeTab.startsWith('settings_') ? activeTab.slice('settings_'.length) : undefined}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'department_access' && profile.role === 'admin' && <DepartmentManager key={activeTab} />}

          {activeTab === 'points_rewards' && profile.role === 'admin' && <PointsAndRewards key={activeTab} />}

          {activeTab === 'rewards_dashboard' && checkModuleAccess('rewards_dashboard') && <RewardsDashboard key={activeTab} />}

          {activeTab === 'time_clock_management' && canManageTimeOff(profile.role) && <TimeClockManagement key={activeTab} onLaborDashboard={()=>setActiveTab('tech_stats')} />}


          {activeTab === 'vehicle-tracking' && (profile.role === 'admin' || profile.role === 'manager') && <VehicleManagement key={activeTab} />}

          {activeTab === 'my_mileage' && <MileageEntryForm key={activeTab} />}

          {activeTab === 'pto_management' && canManageTimeOff(profile.role) && <TimeClockManagement key={activeTab} initialTab="timeoff" />}

          {activeTab === 'bug_management' && checkModuleAccess('bug_management') && <BugManagement key={activeTab} />}

          {activeTab === 'gps_diagnostics' && profile.role === 'admin' && <GPSDiagnostics key={activeTab} />}

          {activeTab === 'contact_import' && profile.role === 'admin' && <ContactCSVImport key={activeTab} />}

          {activeTab === 'contract_import' && profile.role === 'admin' && <SecurityContractCSVImport key={activeTab} />}

          {activeTab === 'maintenance_agreements' && checkModuleAccess('contract_management') && <ContractManagement key={activeTab} onNavigateToImport={() => setActiveTab('contract_import')} />}

          {activeTab === 'equipment_warranty' && checkModuleAccess('contract_management') && <ContractManagement key={activeTab} onNavigateToImport={() => setActiveTab('contract_import')} />}

          {activeTab === 'historical_sales_import' && profile.role === 'admin' && <HistoricalSalesImport key={activeTab} />}

          {activeTab === 'daily_sales_report_import' && profile.role === 'admin' && <DailySalesReportImport key={activeTab} />}

          {activeTab === 'my_time_off' && checkModuleAccess('my_time_off') && <MyTimeOff key={activeTab} />}
        </Suspense>

        {/* MyJobView removed - features available in department modules */}
        {/* Recur removed - available in Pipeline > Recurring Revenue */}
        </main>
      </div>

      {!isStandalone && !phoneNavigation && (
        <footer className="bg-canvas/50 border-t border-subtle mt-0 sm:mt-12 py-0 sm:py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-center justify-end gap-3 sm:gap-4">
            <div className="flex flex-wrap gap-2 sm:gap-3 justify-center items-center">
              <button
                onClick={signOut}
                className="inline-flex min-h-11 items-center gap-2 px-4 py-2 text-secondary hover:text-primary hover:bg-elevated rounded-lg transition-colors justify-center"
                title="Sign out"
              >
                <LogOut className="w-4 h-4 flex-shrink-0" />
                <span className="text-sm whitespace-nowrap">Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      </footer>
      )}

      {!isStandalone && (
        <PlatformFooter
          onTellUs={() => setShowTellUsModal(true)}
          onOpenPreferences={phoneNavigation ? togglePhoneProfile : undefined}
          onSignOut={phoneNavigation ? signOut : undefined}
        />
      )}

      {showJobMediaUpload && (
        <JobPhotosGallery
          modalOnly
          initialShowUpload
          onClose={() => setShowJobMediaUpload(false)}
        />
      )}

      {showAddProjectTime && (
        <Suspense fallback={null}>
          <AddProjectTimeModal
            onClose={() => setShowAddProjectTime(false)}
            onSave={() => setShowAddProjectTime(false)}
          />
        </Suspense>
      )}

      {showContactForm && (
        <Suspense fallback={null}>
          <ContactForm
            onClose={() => setShowContactForm(false)}
            onUseExisting={checkModuleAccess('contacts') ? openContactRecord : undefined}
            onSuccess={(id) => {
              setShowContactForm(false);
              if (!checkModuleAccess('contacts')) return;
              if (id && navigator.onLine) openContactRecord(id);
              else setActiveTab('contacts');
            }}
          />
        </Suspense>
      )}

      {showLeadForm && (
        <Suspense fallback={null}>
          <LeadForm
            aiPrefill={aiLeadPrefill}
            onClose={() => { setShowLeadForm(false); setAiLeadPrefill(null); }}
            onSuccess={() => {
              setShowLeadForm(false);
              setAiLeadPrefill(null);
              setActiveTab('feed');
            }}
          />
        </Suspense>
      )}



      {showServiceRequestForm && (
        <Suspense fallback={null}>
          <ServiceRequestForm
            onClose={() => { setShowServiceRequestForm(false); setAiServiceRequestPrefill(null); }}
            onSuccess={() => {
              setShowServiceRequestForm(false);
              setAiServiceRequestPrefill(null);
              setActiveTab('feed');
            }}
            aiPrefill={aiServiceRequestPrefill}
          />
        </Suspense>
      )}



      {taskFormMode && (
        <Suspense fallback={null}>
          <TaskForm
            key={taskFormMode}
            supportMode={taskFormMode === 'support'}
            onClose={() => { setTaskFormMode(null); setAiTaskPrefill(null); }}
            onSuccess={() => { setTaskFormMode(null); setAiTaskPrefill(null); }}
            onCreated={(taskId) => {
              if (!checkModuleAccess('tasks')) return;
              setOpenTaskId(taskId);
              setActiveTab('tasks');
            }}
            aiPrefill={aiTaskPrefill}
          />
        </Suspense>
      )}

      {showFlowUpdate && (
        <Suspense fallback={null}>
          <QuickFlowUpdateModal onClose={() => setShowFlowUpdate(false)} />
        </Suspense>
      )}

      {selectedLeadId && (
        <Suspense fallback={null}>
          <LeadDetail
            leadId={selectedLeadId}
            onClose={() => setSelectedLeadId(null)}
          />
        </Suspense>
      )}

      <TellUsModal
        isOpen={showTellUsModal}
        onClose={() => setShowTellUsModal(false)}
      />

      {showDesignBriefModal && (
        <Suspense fallback={<LoadingFallback />}>
          <DesignBriefModal
            onClose={() => { setShowDesignBriefModal(false); setAiDesignBrief(null); }}
            initialTitle={aiDesignBrief?.title}
            initialNotes={aiDesignBrief?.notes}
            contactName={aiDesignBrief?.customerName}
            onProposalCreated={(proposalId) => {
              setShowDesignBriefModal(false);
              setAiDesignBrief(null);
              setOpenProposalId(proposalId);
              setActiveTab('proposals');
            }}
          />
        </Suspense>
      )}

      {showAiSecurityContractModal && (
        <Suspense fallback={<LoadingFallback />}>
          <CreateSecurityContractModal
            prefill={aiSecurityContractPrefill ?? undefined}
            onClose={() => { setShowAiSecurityContractModal(false); setAiSecurityContractPrefill(null); }}
            onSuccess={() => { setShowAiSecurityContractModal(false); setAiSecurityContractPrefill(null); setActiveTab('security_onboarding'); }}
          />
        </Suspense>
      )}

      {!isStandalone && (
        <AIAssistant
          activeTab={activeTab}
          salesRepContext={activeTab === 'sales_dashboard' ? salesRepAIContext : null}
          onRegisterOpen={(fn) => { openAIAssistantRef.current = fn; }}
          onAction={(action) => {
            const actionModule: Record<string, string> = {
              CREATE_CONTACT: 'contacts', CREATE_LEAD: 'leads', CREATE_TASK: 'tasks', CREATE_SUPPORT_REQUEST: 'tasks',
              CREATE_SERVICE_REQUEST: 'service_requests', CREATE_MESSAGE: 'messages',
              CREATE_PROPOSAL: 'proposals', CREATE_SECURITY_CONTRACT: 'security_onboarding',
              OPEN_PROPOSAL: 'proposals',
            };
            const requiredModule = action.type === 'NAVIGATE_TO' ? action.tab : actionModule[action.type];
            if (!requiredModule || !checkModuleAccess(requiredModule)) {
              notify('That action is not available with your current permissions.', { theme: 'blue', tone: 'info' });
              return;
            }
            if (action.type === 'CREATE_CONTACT') {
              setShowContactForm(true);
            } else if (action.type === 'CREATE_LEAD') {
              setAiLeadPrefill((action.prefill as LeadPrefill | undefined) ?? null);
              setShowLeadForm(true);
            } else if (action.type === 'CREATE_TASK') {
              setAiTaskPrefill((action.prefill as typeof aiTaskPrefill) ?? null);
              setTaskFormMode('assignment');
            } else if (action.type === 'CREATE_SUPPORT_REQUEST') {
              setAiTaskPrefill((action.prefill as typeof aiTaskPrefill) ?? null);
              setTaskFormMode('support');
            } else if (action.type === 'CREATE_SERVICE_REQUEST') {
              if (action.prefill) setAiServiceRequestPrefill(action.prefill as ServiceRequestPrefill);
              setShowServiceRequestForm(true);
            } else if (action.type === 'CREATE_MESSAGE') {
              setCreateInternalChatRequested(true);
              setActiveTab('feed');
            } else if (action.type === 'CREATE_PROPOSAL') {
              const prefill = action.prefill as ProposalPrefill | undefined;
              setAiDesignBrief({
                title: typeof prefill?.title === 'string' ? prefill.title : undefined,
                customerName: typeof prefill?.contactSearchName === 'string' ? prefill.contactSearchName : undefined,
                notes: action.briefNotes,
              });
              setShowDesignBriefModal(true);
            } else if (action.type === 'CREATE_SECURITY_CONTRACT') {
              if (action.prefill) setAiSecurityContractPrefill(action.prefill as SecurityContractPrefill);
              setShowAiSecurityContractModal(true);
            } else if (action.type === 'NAVIGATE_TO' && action.tab) {
              setActiveTab(action.tab === 'messages' ? 'feed' : action.tab);
            } else if (action.type === 'OPEN_PROPOSAL' && action.proposalId) {
              setOpenProposalId(action.proposalId);
              setActiveTab('proposals');
            }
          }}
        />
      )}
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <ThemeProvider>
            <TenantProvider>
              <DepartmentProvider>
                <AppContent />
              </DepartmentProvider>
            </TenantProvider>
          </ThemeProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}

export default App;
