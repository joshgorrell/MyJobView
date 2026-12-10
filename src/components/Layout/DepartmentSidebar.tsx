import { useAssistMenu } from '../../hooks/useAssistMenu';
import { workspaceMenuKey } from '../../lib/workspaceNavigation';
import { getIcon } from '../../lib/iconMap';
import { FlowWaveIcon } from '../Flow/FlowWaveIcon';
import { MousePointer2, Menu, ChevronRight, Star, X, Search, ChevronsDownUp, ChevronsUpDown, Pin } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import { useDepartments } from '../../contexts/DepartmentContext';
import { useToast } from '../Shared/Toast';
import { useTaskCount } from '../../hooks/useTaskCount';
import { useFishbowlCount } from '../../hooks/useFishbowlCount';
import { useNoContactCount } from '../../hooks/useNoContactCount';
import { usePunchlistUnseenCount } from '../../hooks/usePunchlistUnseenCount';

interface DepartmentSidebarProps {
  activeModule: string;
  onModuleChange: (moduleKey: string) => void;
  isOpen?: boolean;
  phone?: boolean;
  onToggle?: () => void;
  isPinned?: boolean;
  onPinToggle?: () => void;
  bookmarksVisible?: boolean;
  onBookmarksToggle?: () => void;
}

export function DepartmentSidebar({ activeModule, onModuleChange, isOpen: externalIsOpen, onToggle, isPinned = false, onPinToggle, bookmarksVisible, onBookmarksToggle, phone = false }: DepartmentSidebarProps) {
  const toast = useToast();
  const assistEnabled = useAssistMenu();
  const { mainDepartments, footerDepartments, getUserModules, starredModules, starModule, unstarModule, loading, hasModuleAccess } = useDepartments();
  const taskCount = useTaskCount();
  const fishbowlCount = useFishbowlCount();
  const noContactCount = useNoContactCount();
  const punchlistUnseenCount = usePunchlistUnseenCount();
  const [internalIsOpen, setInternalIsOpen] = useState(() => {
    const saved = localStorage.getItem('departmentSidebarOpen');
    return saved !== null ? saved === 'true' : false;
  });

  const isOpen = externalIsOpen !== undefined ? externalIsOpen : internalIsOpen;
  const [expandedDepartments, setExpandedDepartments] = useState<Set<string>>(() => {
    const saved = localStorage.getItem('expandedDepartments');
    return saved ? new Set(JSON.parse(saved)) : new Set();
  });
  const [searchQuery, setSearchQuery] = useState('');
  const sidebarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (externalIsOpen === undefined) {
      localStorage.setItem('departmentSidebarOpen', internalIsOpen.toString());
    }
  }, [internalIsOpen, externalIsOpen]);

  const toggleSidebar = () => {
    if (onToggle) {
      onToggle();
    } else {
      setInternalIsOpen(!internalIsOpen);
    }
  };

  useEffect(() => {
    localStorage.setItem('expandedDepartments', JSON.stringify([...expandedDepartments]));
  }, [expandedDepartments]);

  useEffect(() => {
    const allDepts = [...mainDepartments, ...footerDepartments];
    allDepts.forEach(dept => {
      const modules = getUserModules(dept.id);
      if ((dept.name==='finance' && activeModule==='credit_memos' && hasModuleAccess('credit_memos')) || modules.some(m => (m.module_key === activeModule || m.module_key === workspaceMenuKey(activeModule)))) {
        setExpandedDepartments(prev => new Set(prev).add(dept.id));
      }
    });
  }, [activeModule, mainDepartments, footerDepartments]);

  useEffect(() => {
    if (phone) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (isPinned) return;
      if (isOpen && sidebarRef.current && !sidebarRef.current.contains(event.target as Node)) {
        const target = event.target as HTMLElement;
        if (!target.closest('[data-sidebar-toggle]')) {
          if (onToggle) {
            onToggle();
          } else {
            setInternalIsOpen(false);
          }
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onToggle, isPinned, phone]);

  useEffect(() => {
    if (!phone || !isOpen) return;
    const trigger = document.activeElement;
    sidebarRef.current?.focus();
    return () => {
      setSearchQuery('');
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, [phone, isOpen]);

  const renderIcon = (iconName: string, className: string = "w-4 h-4") => {
    const IconComponent = getIcon(iconName);
    return IconComponent ? <IconComponent className={className} /> : <Menu className={className} />;
  };

  const toggleDepartment = (deptId: string) => {
    setExpandedDepartments(prev => {
      const next = new Set(prev);
      if (next.has(deptId)) {
        next.delete(deptId);
      } else {
        next.add(deptId);
      }
      return next;
    });
  };

  const handleModuleClick = (moduleKey: string) => {
    // TV Dashboards should open in a new window for full-screen display
    if (moduleKey === 'tv_dashboard') {
      window.open('/tv-dashboard', '_blank', 'fullscreen=yes,width=1920,height=1080');
      if (phone) toggleSidebar();
      return;
    } else if (moduleKey === 'sales_tv_dashboard') {
      window.open('/sales-tv-dashboard', '_blank', 'fullscreen=yes,width=1920,height=1080');
      if (!isPinned) {
        if (onToggle) {
          onToggle();
        } else {
          setInternalIsOpen(false);
        }
      }
      return;
    }

    onModuleChange(moduleKey);
    // Only close sidebar after selection if not pinned
    if (!isPinned) {
      if (onToggle) {
        onToggle();
      } else {
        setInternalIsOpen(false);
      }
    }
  };

  const handleStarToggle = async (e: React.MouseEvent, moduleId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const isStarred = starredModules.some(sm => sm.id === moduleId);

    try {
      if (isStarred) {
        await unstarModule(moduleId);
      } else {
        await starModule(moduleId);
      }
    } catch (error: any) {
      toast.error(error.message || 'Failed to update starred modules');
    }
  };

  const isModuleStarred = (moduleId: string) => {
    return starredModules.some(sm => sm.id === moduleId);
  };

  const filterModules = (modules: any[]) => {
    if (!searchQuery.trim()) return modules;
    const query = searchQuery.trim().toLowerCase();
    return modules.filter(m =>
      m.display_name.toLowerCase().includes(query) ||
      m.module_key.toLowerCase().includes(query) ||
      (m.description && m.description.toLowerCase().includes(query))
    );
  };

  const allDepartments = [...mainDepartments, ...footerDepartments];
  const menuModules = (dept: typeof allDepartments[number]) => {
    const items = getUserModules(dept.id);
    if (dept.name !== 'finance' || !hasModuleAccess('credit_memos')) return items;
    const entry = {id:'credit-memos-workspace',department_id:dept.id,module_key:'credit_memos',display_name:'Credit Memos',description:'Customer credits and returns',icon:'FileText',sort_order:0,is_active:true,parent_module_id:null,is_quick_access:false};
    const index=items.findIndex(m=>m.module_key==='invoices');
    return [...items.slice(0,index<0?items.length:index+1),entry,...items.slice(index<0?items.length:index+1)];
  };
  const filteredDepartments = allDepartments.map(dept => ({
    ...dept,
    modules: dept.display_name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ? menuModules(dept) : filterModules(menuModules(dept))
  })).filter(dept => dept.modules.length > 0 || !searchQuery.trim());

  const allExpanded = filteredDepartments.length > 0 && filteredDepartments.every(d => expandedDepartments.has(d.id));

  const toggleAllDepartments = () => {
    if (allExpanded) {
      setExpandedDepartments(new Set());
    } else {
      setExpandedDepartments(new Set(filteredDepartments.map(d => d.id)));
    }
  };

  // Search results render expanded without modifying the user's saved expansion preferences.

  if (loading || (phone && !isOpen)) {
    return null;
  }

  return (
    <>
      {isOpen && !isPinned && !phone && (
        <div
          className="fixed inset-0 bg-black/50 z-30 backdrop-blur-sm"
          onClick={toggleSidebar}
        />
      )}

      <aside
        ref={sidebarRef}
        role={phone ? 'dialog' : undefined}
        aria-label={phone ? 'Departments and pages' : undefined}
        aria-modal={phone || undefined}
        tabIndex={phone ? -1 : undefined}
        onKeyDown={phone ? event => {
          if (event.key === 'Escape') {
            event.preventDefault();
            toggleSidebar();
          }
          if (event.key !== 'Tab') return;
          const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input');
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && (event.target === first || event.target === event.currentTarget)) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && (event.target === last || event.target === event.currentTarget)) {
            event.preventDefault();
            first?.focus();
          }
        } : undefined}
        className={`theme-chrome bg-canvas fixed overflow-hidden ${phone
          ? 'phone-department-menu mobile-navigation-panel inset-0 z-[55] outline-none'
          : `top-14 left-0 h-[calc(100vh-3.5rem)] border-r border-subtle transition-transform duration-300 ease-in-out w-64 shadow-2xl ${isPinned ? 'z-20' : 'z-40'} ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}`}
      >
        <div className="flex flex-col h-full">
          <div className="p-4 border-b border-subtle flex items-center justify-between">
            <h2 className="text-sm font-semibold text-muted uppercase tracking-wide">Departments</h2>
            <div className="flex items-center gap-1">
              <button
                onClick={toggleAllDepartments}
                className="p-1 hover:bg-surface rounded transition-colors"
                title={allExpanded ? 'Collapse all' : 'Expand all'}
              >
                {allExpanded
                  ? <ChevronsDownUp className="w-3.5 h-3.5 text-muted" />
                  : <ChevronsUpDown className="w-3.5 h-3.5 text-muted" />
                }
              </button>
              {onPinToggle && (
                <button
                  onClick={onPinToggle}
                  className={`p-1 rounded transition-colors hidden sm:flex items-center justify-center ${
                    isPinned
                      ? 'text-brand hover:bg-blue-500/20'
                      : 'text-muted hover:bg-surface hover:text-secondary'
                  }`}
                  title={isPinned ? 'Unpin menu (auto-hide)' : 'Pin menu (always visible)'}
                >
                  {isPinned
                    ? <Pin className="w-3.5 h-3.5 fill-current" />
                    : <Pin className="w-3.5 h-3.5" />
                  }
                </button>
              )}
              {onBookmarksToggle && (
                <button
                  type="button"
                  onClick={onBookmarksToggle}
                  aria-label={bookmarksVisible ? 'Hide bookmarks bar' : 'Show bookmarks bar'}
                  aria-pressed={bookmarksVisible}
                  title={bookmarksVisible ? 'Hide bookmarks bar' : 'Show bookmarks bar'}
                  className={`p-1 rounded transition-colors flex items-center justify-center ${bookmarksVisible ? 'text-brand hover:bg-blue-500/20' : 'text-muted hover:bg-surface hover:text-primary'}`}
                >
                  <Star className={`w-3.5 h-3.5 ${bookmarksVisible ? 'fill-current' : ''}`} />
                </button>
              )}
              {!isPinned && (
                <button
                  onClick={toggleSidebar}
                  className="p-1 hover:bg-surface rounded transition-colors"
                  title="Close menu"
                >
                  <X className="w-4 h-4 text-muted" />
                </button>
              )}
            </div>
          </div>

          <div className="p-3 border-b border-subtle">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
              <input
                aria-label="Search menu pages"
                type="text"
                placeholder="Search menu pages..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-surface border border-subtle rounded-lg text-sm text-secondary placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
          </div>

          <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 space-y-1" aria-label="Pages">
            {phone && !searchQuery.trim() && starredModules.length > 0 && (
              <section aria-label="Favorites">
                <h3 className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted">Favorites</h3>
                {starredModules.map(module => (
                  <button key={module.id} type="button" onClick={() => handleModuleClick(module.module_key)}
                    aria-current={activeModule === module.module_key ? 'page' : undefined}
                    className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm ${activeModule === module.module_key ? 'bg-blue-500/20 text-brand' : 'text-muted hover:bg-surface'}`}>
                    {module.module_key === 'feed' ? <FlowWaveIcon className="h-4 w-4" /> : renderIcon(module.icon, 'h-4 w-4 shrink-0')}
                    {module.display_name}
                  </button>
                ))}
              </section>
            )}
            {filteredDepartments.map((dept) => {
              const modules = dept.modules;
              const isExpanded = Boolean(searchQuery.trim()) || expandedDepartments.has(dept.id);
              const hasActiveModule = modules.some(m => (m.module_key === activeModule || m.module_key === workspaceMenuKey(activeModule)));

              return (
                <div key={dept.id}>
                  <button
                    onClick={() => toggleDepartment(dept.id)}
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg transition-colors ${
                      hasActiveModule
                        ? 'bg-blue-500/10 text-brand'
                        : 'text-muted hover:bg-surface hover:text-gray-200'
                    }`}
                    aria-expanded={modules.length ? isExpanded : undefined}
                    title={dept.description}
                  >
                    {modules.length > 0 && (
                      <ChevronRight className={`w-4 h-4 transition-transform flex-shrink-0 ${isExpanded ? 'rotate-90' : ''}`} />
                    )}
                    {modules.length === 0 && <div className="w-4" />}
                    {renderIcon(dept.icon, "w-4 h-4 flex-shrink-0")}
                    <span className="text-sm font-medium truncate flex-1 text-left">{dept.display_name}</span>
                    <span className="text-xs bg-surface text-muted px-1.5 py-0.5 rounded flex-shrink-0">
                      {modules.length}
                    </span>
                  </button>

                  {isExpanded && modules.length > 0 && (
                    <div className="ml-4 mt-1 space-y-0.5">
                      {modules.map((module) => {
                        const starred = isModuleStarred(module.id);
                        const isActive = activeModule === module.module_key || workspaceMenuKey(activeModule) === module.module_key;

                        return (
                          <div
                            key={module.id}
                            className={`flex items-center group rounded-lg ${
                              isActive
                                ? 'bg-blue-500/20'
                                : 'hover:bg-surface'
                            }`}
                          >
                            <button
                              onClick={() => handleModuleClick(module.module_key)}
                              className={`flex-1 flex items-center gap-2 px-3 py-2 text-left transition-colors ${
                                isActive
                                  ? 'text-brand'
                                  : 'text-muted group-hover:text-gray-200'
                              }`}
                              aria-current={isActive ? 'page' : undefined}
                              title={module.description || ''}
                            >
                              {module.module_key === 'feed' ? <FlowWaveIcon className="w-4 h-4 text-lg" /> : renderIcon(module.icon, "w-4 h-4 flex-shrink-0")}
                              <span className="text-sm truncate flex-1">{module.display_name}</span>
                              {(module.module_key === 'tasks' || (module.module_key === 'feed' && hasModuleAccess('tasks'))) && taskCount > 0 && (
                                <span className="flex items-center justify-center min-w-[18px] h-4 px-1 bg-red-500 text-white text-xs font-bold rounded-full flex-shrink-0">
                                  {taskCount > 99 ? '99+' : taskCount}
                                </span>
                              )}
                              {(module.module_key === 'fishbowl' || (module.module_key === 'pipeline_board' && hasModuleAccess('fishbowl'))) && fishbowlCount > 0 && (
                                <span className="flex items-center justify-center min-w-[18px] h-4 px-1 bg-red-500 text-white text-xs font-bold rounded-full flex-shrink-0">
                                  {fishbowlCount > 99 ? '99+' : fishbowlCount}
                                </span>
                              )}
                              {module.module_key === 'punchlist' && punchlistUnseenCount > 0 && (
                                <span className="flex items-center justify-center min-w-[18px] h-4 px-1 bg-red-500 text-white text-xs font-bold rounded-full flex-shrink-0">
                                  {punchlistUnseenCount > 99 ? '99+' : punchlistUnseenCount}
                                </span>
                              )}
                              {(module.module_key === 'service_requests' || module.module_key === 'sales_service_requests') && noContactCount > 0 && (
                                <span className="flex items-center justify-center min-w-[18px] h-4 px-1 bg-amber-500 text-white text-xs font-bold rounded-full flex-shrink-0">
                                  {noContactCount > 99 ? '99+' : noContactCount}
                                </span>
                              )}
                            </button>
                            {module.module_key !== 'credit_memos' && <button
                              onClick={(e) => handleStarToggle(e, module.id)}
                              className={`px-2 py-2 transition-colors flex-shrink-0 ${
                                starred
                                  ? 'text-yellow-400 hover:text-yellow-300'
                                  : phone ? 'text-muted hover:text-yellow-400' : 'text-gray-600 hover:text-yellow-400 opacity-0 group-hover:opacity-100'
                              }`}
                              title={starred ? 'Remove from Quick Access' : 'Add to Quick Access'}
                            >
                              <Star className={`w-3.5 h-3.5 ${starred ? 'fill-current' : ''}`} />
                            </button>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {assistEnabled && (!searchQuery.trim() || 'assist remote support'.includes(searchQuery.trim().toLowerCase())) && (
              <button type="button" onClick={() => handleModuleClick('assist')}
                aria-current={activeModule === 'assist' ? 'page' : undefined}
                className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${activeModule === 'assist' ? 'bg-blue-500/20 text-brand' : 'text-muted hover:bg-surface hover:text-primary'}`}>
                <MousePointer2 className="h-4 w-4 shrink-0 text-red-500" fill="currentColor" aria-hidden="true" />Assist
              </button>
            )}
            {searchQuery.trim() && filteredDepartments.length === 0 && !(assistEnabled && 'assist remote support'.includes(searchQuery.trim().toLowerCase())) && (
              <div className="text-center py-8 text-muted text-sm">
                No matching pages
              </div>
            )}
          </nav>
        </div>
      </aside>
    </>
  );
}
