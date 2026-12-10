import { PermissionToggle } from './PermissionStatus';
import { formatBirthDate, parseBirthDate, displayBirthDate } from '../../utils/birthDate';
import { SalesCompensationFields, defaultSalesCompensation, validateSalesCompensation, type SalesCompensationValues } from './SalesCompensationFields';
import { UserModuleAccess } from './UserModuleAccess';
import { notifyPermissionsChanged, combineRolePageGrants, effectiveModuleAccess, isPermissionModule, permissionLabel, permissionOverridesMap, uniquePermissionModules } from '../../lib/permissionCatalog';
import {
  UserNotifications,
  UserPickerEligibility,
  AdditionalUserRoles,
  UserDataCard,
  notificationDefaults,
} from './UserSetup';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  ArrowLeft,
  AtSign,
  Briefcase,
  Shield,
  Calendar as CalendarIcon,
  UserCircle,
  Clock,
  AlertCircle,
  Radio,
} from 'lucide-react';
import { ManagedUserBusinessCard } from '../BusinessCard/ManagedUserBusinessCard';
import { supabase } from '../../lib/supabase';
import { convertEmployee } from './convertEmployee';
import { requestConfirmation } from '../../lib/feedback';
import { Profile, CompanyOffice } from '../../lib/types';
import { TimeClockAccess, defaultClockAccessForRole } from '../../lib/employeeTimePolicy';

const userSections = [
  { key: 'profile', label: 'Profile' },
  { key: 'access', label: 'Access' },
  { key: 'business-card', label: 'Business Card' },
  { key: 'pay', label: 'Employment & Pay' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'report', label: 'User Report' },
] as const;

export type UserSection = (typeof userSections)[number]['key'];

interface PaySchedule {
  id: string;
  name: string;
  frequency: string;
  is_active: boolean;
}

interface EmployeeRecord {
  id: string;
  employment_status: string;
  hire_date: string;
  termination_date: string | null;
  employee_number: string | null;
}

interface EmployeePayrollConfig {
  id: string;
  effective_from: string;
  effective_to: string | null;
  compensation_type: 'salary' | 'hourly';
  requires_daily_clock: boolean;
  requires_time_allocation: boolean;
  payroll_time_basis: 'salary' | 'daily_clock' | 'work_allocation';
  time_clock_access: TimeClockAccess | null;
  expected_weekly_hours: number | null;
  standard_start_time: string | null;
  standard_end_time: string | null;
  work_days: string[] | null;
  overtime_eligible: boolean;
  pto_eligible: boolean;
  pay_schedule_id: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
}

interface Role {
  id: string;
  role_key: string;
  display_name: string;
  description: string;
}

interface Department {
  id: string;
  name: string;
  display_name: string;
  description: string;
  color: string;
  is_active: boolean;
  sort_order: number;
}

interface Module {
  id: string;
  department_id: string;
  module_key: string;
  display_name: string;
  description: string;
  icon: string;
  sort_order: number;
  is_active: boolean;
}

interface DepartmentOverride {
  id: string;
  user_id: string;
  department_id: string;
  has_access: boolean;
}

interface RoleDepartmentAccess {
  department_id: string;
  has_access: boolean;
}

interface ModuleOverride {
  id: string;
  user_id: string;
  module_id: string;
  override_type: 'grant' | 'revoke';
}

interface EditUserFormProps {
  user: Profile;
  section: UserSection;
  onSectionChange: (section: UserSection) => void;
  accountStatus?: ReactNode;
  accountActions: ReactNode;
  initialPageChanges?: [string, boolean][];
  onClose: () => void;
  onSuccess: () => void;
  onNavigate?: (tab: string) => void;
}

export function EditUserForm({ user, section: activeTab, onSectionChange, accountStatus, accountActions, initialPageChanges, onClose, onSuccess, onNavigate }: EditUserFormProps) {
  const [pageChanges, setPageChanges] = useState(() => new Map<string, boolean | null>(initialPageChanges));
  const [dataLoadFailed, setDataLoadFailed] = useState(false);
  const [dataLoading, setDataLoading] = useState(true);
  const contentRef = useRef<HTMLFormElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const moduleRequest = useRef(0);
  const departmentRequest = useRef(0);
  const sectionHeading = useRef<HTMLHeadingElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);

  useEffect(() => {
    sectionHeading.current?.focus({ preventScroll: true });
  }, [activeTab]);

  const [notifications, setNotifications] = useState(() =>
    notificationDefaults(user as unknown as Record<string, unknown>),
  );
  // --- Details tab state ---
  const [roles, setRoles] = useState<Role[]>([]);
  const [offices, setOffices] = useState<CompanyOffice[]>([]);
  const [selectedOffices, setSelectedOffices] = useState<string[]>([]);
  const [visibleOffices, setVisibleOffices] = useState<string[]>([]);
  const [visibilityScope, setVisibilityScope] = useState<'all_offices' | 'selected_offices' | 'own_only' | 'office_only'>('all_offices');
  const [visibilitySettingExists, setVisibilitySettingExists] = useState(false);
  const [formData, setFormData] = useState({
    full_name: user.full_name,
    first_name: (user as any).first_name || '',
    last_name: (user as any).last_name || '',
    birth_date: '',
    avatar_url: user.avatar_url || '',
    birthday_visible: (user as any).birthday_visible ?? true,
    username: user.username,
    email: user.email,
    customer_contact_phone: (user as any).customer_contact_phone || '',
    role: user.role,
    role_id: user.role_id || '',
    additional_role_ids: user.additional_role_ids || [],
    email_leads: user.email_leads,
    is_sales_rep: (user as any).is_sales_rep ?? false,
    is_technician: user.is_technician ?? false,
    can_create_proposals: (user as any).can_create_proposals ?? true,
    can_create_purchase_orders:
      (user as any).can_create_purchase_orders ?? ['admin', 'manager', 'finance'].includes(user.role),
    can_view_prospects: (user as any).can_view_prospects ?? false,
    can_view_all_tasks: (user as any).can_view_all_tasks ?? false,
    can_view_all_messages: (user as any).can_view_all_messages ?? false,
    can_view_all_pipeline: (user as any).can_view_all_pipeline ?? false,
    can_edit_contact_assignments: (user as any).can_edit_contact_assignments ?? false,
    can_create_work_orders: (user as any).can_create_work_orders ?? false,
    can_edit_products: (user as any).can_edit_products ?? false,
    can_manage_monitoring_services: (user as any).can_manage_monitoring_services ?? (user.role === 'admin'),
    can_see_all_review_requests: (user as any).can_see_all_review_requests ?? false,
    can_request_google_reviews: (user as any).can_request_google_reviews ?? true,
    can_view_customer_feedback: (user as any).can_view_customer_feedback ?? ((user as any).can_see_all_review_requests ?? false),
    can_manage_customer_feedback: (user as any).can_manage_customer_feedback ?? false,
    can_send_lost_opportunity_reviews: user.can_send_lost_opportunity_reviews ?? false,
    can_view_lost_opportunity_submissions: user.can_view_lost_opportunity_submissions ?? false,
    notify_lost_opportunity_submissions: user.notify_lost_opportunity_submissions ?? false,
    can_edit_contacts: (user as any).can_edit_contacts ?? true,
    has_calendar_access: (user as any).has_calendar_access ?? true,
    proposal_visibility_scope: (user as any).proposal_visibility_scope || ('company' as 'own' | 'office' | 'company'),
    travel_bonus_enabled: (user as any).travel_bonus_enabled || false,
    travel_bonus_rate: (user as any).travel_bonus_rate || '0.50',
    travel_bonus_method: (user as any).travel_bonus_method || 'round_trip',
    sales_rep_start_date: (user as any).sales_rep_start_date
      ? new Date((user as any).sales_rep_start_date + 'T12:00:00').toISOString().split('T')[0]
      : '',
  });

  // --- Access tab state ---
  const [departments, setDepartments] = useState<Department[]>([]);
  const [, setDeptRoleAccess] = useState<Map<string, boolean>>(new Map());
  const [deptOverrides, setDeptOverrides] = useState<Map<string, DepartmentOverride>>(new Map());
  const [modules, setModules] = useState<Record<string, Module[]>>({});
  const [modRoleAccess, setModRoleAccess] = useState<Map<string, boolean>>(new Map());
  const [modOverrides, setModOverrides] = useState<Map<string, ModuleOverride>>(new Map());
  const [, setExpandedDepts] = useState<Set<string>>(new Set());
  const [accessMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // --- Employee tab state ---
  const [paySchedules, setPaySchedules] = useState<PaySchedule[]>([]);
  const [employeeRecord, setEmployeeRecord] = useState<EmployeeRecord | null>(null);
  const [currentConfig, setCurrentConfig] = useState<EmployeePayrollConfig | null>(null);
  const [isEmployee, setIsEmployee] = useState(false);
  const [showEmployeeSetup, setShowEmployeeSetup] = useState(false);
  const [classification, setClassification] = useState<string>('unreviewed');
  const savedBirthDate = useRef('');

  const [showNonEmployeeConfirm, setShowNonEmployeeConfirm] = useState(false);
  const [conversionDate, setConversionDate] = useState('');
  const [conversionBusy, setConversionBusy] = useState(false);
  const [conversionError, setConversionError] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().split('T')[0]);
  const [showEffectiveDatePrompt, setShowEffectiveDatePrompt] = useState(false);
  const [employeeForm, setEmployeeForm] = useState({
    hire_date: new Date().toISOString().split('T')[0],
    employment_status: 'active' as 'active' | 'inactive' | 'terminated',
    termination_date: '',
    employee_number: '',
    compensation_type: 'hourly' as 'salary' | 'hourly',
    requires_daily_clock: true,
    requires_time_allocation: false,
    payroll_time_basis: 'daily_clock' as 'salary' | 'daily_clock' | 'work_allocation',
    time_clock_access: defaultClockAccessForRole(user.role) as TimeClockAccess,
    expected_weekly_hours: '40',
    standard_start_time: '08:00',
    standard_end_time: '17:00',
    work_days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as string[],
    overtime_eligible: false,
    pto_eligible: false,
    pay_schedule_id: '' as string,
  });

  // Required setup indicators are derived from actual values, never from the manual review checklist.
  const requiredSetupIssues: Partial<Record<UserSection, string>> = {
    ...(!formData.full_name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email) || !formData.username.trim()
      ? { profile: 'Complete the name, username and valid email.' } : {}),
    ...(!formData.role_id && String(formData.role) !== 'no_role' ? { access: 'Select a role.' } : {}),
    ...(classification === 'unreviewed' ? { pay: 'Choose an employment classification.' } : {}),
    ...(isEmployee && (!employeeForm.hire_date || !employeeForm.pay_schedule_id)
      ? { pay: 'Enter the hire date and select a pay schedule.' } : {}),
  };

  const [salesCompensation, setSalesCompensation] = useState<SalesCompensationValues>(defaultSalesCompensation);
  const [savedSalesCompensation, setSavedSalesCompensation] = useState<SalesCompensationValues>(defaultSalesCompensation);

  // --- Shared state ---
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (error) errorSummary.current?.focus();
  }, [error]);

  useEffect(() => {
    Promise.all([
      loadBirthDate(),
      loadRoles(),
      loadOffices(),
      loadUserOffices(),
      loadOfficeVisibility(),
      loadVisibleOffices(),
      loadPaySchedules(),
      loadEmployeeData(),
      loadSalesCompensation(),
      loadDepartments(),
      loadModules(),
    ]).finally(() => setDataLoading(false));
  }, []);

  useEffect(() => {
    void loadDepartments();
    void loadModules();
  }, [formData.role_id, formData.additional_role_ids]);

  useEffect(() => {
    if (roles.length > 0 && !formData.role_id && formData.role && String(formData.role) !== 'no_role') {
      const matchingRole = roles.find((r) => r.role_key === formData.role);
      if (matchingRole) {
        setFormData((prev) => ({ ...prev, role_id: matchingRole.id }));
      }
    }
  }, [roles]);

  // ===== Data loading =====

  async function loadBirthDate() {
    const { data, error } = await supabase.rpc('get_employee_birth_date', { p_user_id: user.id });
    if (error) {
      console.error('Unable to load date of birth:', error);
      return;
    }
    savedBirthDate.current = displayBirthDate(data as string | null);
    setFormData(previous => ({ ...previous, birth_date: savedBirthDate.current }));
  }

  async function loadRoles() {
    try {
      const { data, error } = await supabase.from('roles').select('*').eq('is_active', true).order('role_key');
      if (error) throw error;
      setRoles(data || []);
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading roles:', error);
    }
  }

  async function loadOffices() {
    try {
      const { data, error } = await supabase
        .from('company_offices')
        .select('*')
        .order('display_order', { ascending: true });
      if (error) throw error;
      setOffices(data || []);
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading offices:', error);
    }
  }

  async function loadVisibleOffices() {
    try {
      const { data, error } = await supabase.from('user_visible_offices')
        .select('office_id').eq('user_id', user.id);
      if (error) throw error;
      setVisibleOffices((data || []).map((row) => row.office_id));
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load visible offices. Close and reopen before saving.');
      console.error('Error loading visible offices:', error);
    }
  }

  async function loadOfficeVisibility() {
    try {
      const { data, error } = await supabase.from('user_visibility_settings')
        .select('visibility_scope').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      setVisibilitySettingExists(Boolean(data));
      setVisibilityScope((data?.visibility_scope as typeof visibilityScope) || 'all_offices');
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load office visibility. Close and reopen before saving.');
      console.error('Error loading office visibility:', error);
    }
  }

  async function loadUserOffices() {
    try {
      const { data, error } = await supabase.from('user_offices').select('office_id').eq('user_id', user.id);
      if (error) throw error;
      setSelectedOffices((data || []).map((uo) => uo.office_id));
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading user offices:', error);
    }
  }

  async function loadPaySchedules() {
    try {
      const { data, error } = await supabase
        .from('pay_schedules')
        .select('id, name, frequency, is_active')
        .eq('is_active', true)
        .order('name');
      if (error) throw error;
      setPaySchedules(data || []);
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading pay schedules:', error);
    }
  }

  async function loadSalesCompensation() {
    try {
      const { data: emp, error: employeeError } = await supabase.from('employees').select('id').eq('user_id', user.id).maybeSingle();
      if (employeeError) throw employeeError;
      if (!emp) return;
      const { data, error } = await supabase.from('sales_compensation_arrangements').select('arrangement_type, base_amount_cents, base_frequency')
        .eq('employee_id', emp.id).is('effective_to', null).maybeSingle();
      if (error) throw error;
      const loaded: SalesCompensationValues = data ? {
        arrangement: data.arrangement_type as SalesCompensationValues['arrangement'],
        baseAmount: data.arrangement_type === 'base_plus_commission' ? (data.base_amount_cents / 100).toFixed(2) : '',
        baseFrequency: (data.base_frequency || 'weekly') as SalesCompensationValues['baseFrequency'],
      } : defaultSalesCompensation;
      setSalesCompensation(loaded);
      setSavedSalesCompensation(loaded);
    } catch (err) {
      setDataLoadFailed(true);
      setError('Unable to load sales compensation. Close and reopen before saving.');
      console.error('Error loading sales compensation:', err);
    }
  }

  async function loadEmployeeData() {
    try {
      const { data: empData, error: empError } = await supabase
        .from('employees')
        .select('id, employment_status, hire_date, termination_date, employee_number')
        .eq('user_id', user.id)
        .maybeSingle();

      if (empError) throw empError;

      if (empData) {
        const { data: classificationData, error: classificationError } = await supabase
          .from('profiles').select('employment_classification').eq('id', user.id).single();
        if (classificationError) throw classificationError;
        const converted = classificationData?.employment_classification === 'non_employee';
        setIsEmployee(!converted);
        setEmployeeRecord(empData);
        setClassification(converted ? 'non_employee' : 'employee');
        setEmployeeForm((prev) => ({
          ...prev,
          hire_date: empData.hire_date,
          employment_status: empData.employment_status as any,
          termination_date: empData.termination_date || '',
          employee_number: empData.employee_number || '',
        }));

        const { data: configData, error: configError } = await supabase
          .from('employee_payroll_configs')
          .select('*')
          .eq('employee_id', empData.id)
          .is('effective_to', null)
          .maybeSingle();

        if (configError) throw configError;

        setCurrentConfig(configData || null);
        if (configData) {
          setEmployeeForm((prev) => ({
            ...prev,
            compensation_type: configData.compensation_type,
            requires_daily_clock: configData.requires_daily_clock,
            requires_time_allocation: configData.requires_time_allocation,
            payroll_time_basis: configData.payroll_time_basis,
            time_clock_access: (configData.time_clock_access as TimeClockAccess) || defaultClockAccessForRole(user.role),
            expected_weekly_hours: configData.expected_weekly_hours?.toString() || '40',
            standard_start_time: configData.standard_start_time || '08:00',
            standard_end_time: configData.standard_end_time || '17:00',
            work_days: configData.work_days || ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
            overtime_eligible: configData.overtime_eligible,
            pto_eligible: configData.pto_eligible,
            pay_schedule_id: configData.pay_schedule_id || '',
          }));
        }
      } else {
        const { data: profData } = await supabase
          .from('profiles')
          .select('employment_classification')
          .eq('id', user.id)
          .maybeSingle();
        if (profData?.employment_classification) {
          setClassification(profData.employment_classification);
          if (profData.employment_classification === 'non_employee') {
            setIsEmployee(false);
          }
        }
      }
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading employee data:', error);
    }
  }

  async function loadDepartments() {
    const request = ++departmentRequest.current;
    try {
      const { data: deptData, error: deptError } = await supabase
        .from('departments')
        .select('*')
        .eq('is_active', true)
        .order('sort_order');
      if (deptError) throw deptError;
      setDepartments(deptData || []);

      const initialExpanded = new Set<string>();
      (deptData || []).forEach((d: Department) => initialExpanded.add(d.id));
      setExpandedDepts(initialExpanded);

      if (formData.role_id) {
        const roleId = formData.role_id;
        const { data: roleAccessData, error: roleError } = await supabase
          .from('role_department_access')
          .select('department_id, has_access')
          .eq('role_id', roleId);
        if (roleError) throw roleError;
        const accessMap = new Map<string, boolean>();
        (roleAccessData || []).forEach((item: RoleDepartmentAccess) => {
          accessMap.set(item.department_id, item.has_access);
        });
        if (request !== departmentRequest.current) return;
        setDeptRoleAccess(accessMap);
      } else setDeptRoleAccess(new Map());

      const { data: overrideData, error: overrideError } = await supabase
        .from('department_user_overrides')
        .select('*')
        .eq('user_id', user.id);
      if (overrideError) throw overrideError;
      const overrideMap = new Map<string, DepartmentOverride>();
      (overrideData || []).forEach((o: DepartmentOverride) => overrideMap.set(o.department_id, o));
      if (request !== departmentRequest.current) return;
      setDeptOverrides(overrideMap);
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading departments:', error);
    }
  }

  async function loadModules() {
    const request = ++moduleRequest.current;
    try {
      const { data: moduleData, error: moduleError } = await supabase
        .from('department_modules')
        .select('*')
        .eq('is_active', true)
        .order('sort_order');
      if (moduleError) throw moduleError;

      const grouped: Record<string, Module[]> = {};
      (moduleData || []).filter(isPermissionModule).forEach((m: Module) => {
        if (!grouped[m.department_id]) grouped[m.department_id] = [];
        grouped[m.department_id].push({ ...m, display_name: permissionLabel(m.module_key, m.display_name) });
      });
      setModules(grouped);

      if (formData.role_id) {
        const roleId = formData.role_id;
        const { data: roleAccessData, error: roleError } = await (formData.additional_role_ids.length
          ? supabase.from('role_module_access').select('module_id, has_access, roles!inner(is_active)').in('role_id', [roleId, ...formData.additional_role_ids]).eq('roles.is_active', true)
          : supabase.from('role_module_access').select('module_id, has_access').eq('role_id', roleId));
        if (roleError) throw roleError;
        const accessMap = combineRolePageGrants(roleAccessData || []);
        if (request !== moduleRequest.current) return;
        setModRoleAccess(accessMap);
      } else setModRoleAccess(new Map());

      const { data: overrideData, error: overrideError } = await supabase
        .from('user_permission_overrides')
        .select('*')
        .eq('user_id', user.id);
      if (overrideError) throw overrideError;
      const overrideMap = new Map<string, ModuleOverride>();
      (overrideData || []).forEach((o: ModuleOverride) => overrideMap.set(o.module_id, o));
      if (request !== moduleRequest.current) return;
      setModOverrides(overrideMap);
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form before saving.');
      console.error('Error loading modules:', error);
    }
  }

  // ===== Access tab helpers =====

  function getModEffectiveAccess(moduleId: string): boolean {
    const all = Object.values(modules).flat();
    const key = all.find(m => m.id === moduleId)?.module_key;
    if (!key || (key === 'my_time_off' && !isEmployee)) return false;
    const overrides = permissionOverridesMap([...modOverrides.values()]);
    for (const module of all) {
      if (!pageChanges.has(module.module_key)) continue;
      const change = pageChanges.get(module.module_key);
      if (change == null) overrides.delete(module.id);
      else overrides.set(module.id, change);
    }
    return effectiveModuleAccess(key, all, modRoleAccess, overrides, formData.role);
  }

  function getDeptEffectiveAccess(deptId: string): boolean {
    return (modules[deptId] || []).some(m => getModEffectiveAccess(m.id));
  }

  // ===== Employee tab helpers =====

  function checkConfigChanged(newValues: any): boolean {
    if (!currentConfig) return true;
    const fields = [
      'compensation_type',
      'requires_daily_clock',
      'requires_time_allocation',
      'payroll_time_basis',
      'time_clock_access',
      'expected_weekly_hours',
      'standard_start_time',
      'standard_end_time',
      'work_days',
      'overtime_eligible',
      'pto_eligible',
      'pay_schedule_id',
    ];
    return fields.some((f) => {
      const oldVal = (currentConfig as any)[f];
      const newVal = newValues[f];
      if (f === 'work_days') {
        const oldArr = [...(oldVal || [])].sort().join(',');
        const newArr = [...(newVal || [])].sort().join(',');
        return oldArr !== newArr;
      }
      if (f === 'expected_weekly_hours') {
        return (oldVal?.toString() || '') !== (newVal?.toString() || '');
      }
      return oldVal !== newVal;
    });
  }

  // ===== Submit =====

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (dataLoading) return;
    if (dataLoadFailed) {
      setError('Setup data did not load. Close and reopen this form before saving.');
      return;
    }

    setLoading(true);
    setError(null);

    const saved = [];

    try {
      if (!formData.full_name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email))
        throw new Error('Enter a full name and valid email.');
      if (!formData.username.trim()) throw new Error('Enter a username on Profile before saving.');
      if (visibilityScope === 'selected_offices' && visibleOffices.length === 0) {
        throw new Error('Select at least one visible office for Selected Offices visibility.');
      }
      // Existing incomplete payroll records must not block unrelated profile or permission edits.
      // Never silently discard an attempted payroll change: require the missing setup first.
      const salesArrangementChanged = salesCompensation.arrangement !== savedSalesCompensation.arrangement ||
        (salesCompensation.arrangement === 'base_plus_commission' && (
          Number(salesCompensation.baseAmount) !== Number(savedSalesCompensation.baseAmount) ||
          salesCompensation.baseFrequency !== savedSalesCompensation.baseFrequency
        ));
      if (salesArrangementChanged && validateSalesCompensation(salesCompensation)) {
        onSectionChange('pay');
        throw new Error(validateSalesCompensation(salesCompensation)!);
      }
      const payrollIncomplete = isEmployee && (!employeeForm.hire_date || !employeeForm.pay_schedule_id);
      const payrollEdited = isEmployee && (
        (employeeRecord && (
          employeeForm.hire_date !== (employeeRecord.hire_date || '') ||
          employeeForm.employment_status !== employeeRecord.employment_status ||
          employeeForm.employee_number !== (employeeRecord.employee_number || '') ||
          employeeForm.termination_date !== (employeeRecord.termination_date || '') ||
          (currentConfig !== null && checkConfigChanged(employeeForm)) || (!currentConfig && !!employeeForm.pay_schedule_id)
        )) ||
        (!employeeRecord && showEmployeeSetup)
      );
      if (payrollIncomplete && payrollEdited) {
        onSectionChange('pay');
        throw new Error('Complete the hire date and pay schedule before saving payroll changes. Other user settings can be saved without changing payroll.');
      }
      if (isEmployee && employeeForm.expected_weekly_hours !== '' &&
        (!Number.isFinite(Number(employeeForm.expected_weekly_hours)) || Number(employeeForm.expected_weekly_hours) < 0))
        throw new Error('Expected weekly hours must be a non-negative number on Pay & Time.');
      if (formData.travel_bonus_enabled &&
        (!Number.isFinite(Number(formData.travel_bonus_rate)) || Number(formData.travel_bonus_rate) < 0))
        throw new Error('Travel bonus rate must be a non-negative number on Pay & Time.');
      if (!formData.role_id && String(formData.role) !== 'no_role') throw new Error('Please select a role or No role');

      const {
        data: { user: currentUser },
      } = await supabase.auth.getUser();
      const { data: currentProfile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', currentUser?.id)
        .single();

      if (currentProfile?.role !== 'admin') throw new Error('Only admins can edit users');
      if (currentUser?.id === user.id && formData.role !== 'admin') throw new Error('You cannot remove your own administrator role.');

      const photoUrl = formData.avatar_url.trim();
      if (photoUrl !== (user.avatar_url || '') && photoUrl) {
        try {
          if (new URL(photoUrl).protocol !== 'https:') throw new Error();
        } catch {
          onSectionChange('profile');
          throw new Error('Enter an HTTPS link for the profile photo.');
        }
      }
      const parsedBirthDate = parseBirthDate(formData.birth_date);
      const birthDateChanged = formData.birth_date !== savedBirthDate.current;
      if ((showEmployeeSetup || (birthDateChanged && (isEmployee || formData.birth_date))) && !parsedBirthDate) {
        onSectionChange('profile');
        throw new Error('Enter a valid date of birth (MM/DD/YYYY).');
      }

      if (formData.email !== user.email) {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) throw new Error('Not authenticated');

        const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/update-user-email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ userId: user.id, newEmail: formData.email }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Failed to update email');
        saved.push('email');
      }

      const original = baseline.current ? JSON.parse(baseline.current) : null;
      const updateData = {
        ...notifications,
        full_name: formData.full_name,
        ...(photoUrl !== (user.avatar_url || '') ? { avatar_url: photoUrl || null } : {}),
        customer_contact_phone: formData.customer_contact_phone.trim() || null,
        first_name: formData.first_name || null,
        last_name: formData.last_name || null,
        birthday_visible: formData.birthday_visible,
        username: formData.username,
        role: formData.role,
        role_id: formData.role_id || null,
        additional_role_ids: formData.additional_role_ids,
        email_leads: formData.email_leads,
        is_sales_rep: formData.is_sales_rep,
        is_technician: formData.is_technician,
        can_create_proposals: formData.can_create_proposals,
        can_create_purchase_orders: formData.can_create_purchase_orders,
        can_view_prospects: formData.can_view_prospects,
        can_view_all_tasks: formData.can_view_all_tasks,
        can_view_all_messages: formData.can_view_all_messages,
        can_view_all_pipeline: formData.can_view_all_pipeline,
        can_edit_contact_assignments: formData.can_edit_contact_assignments,
        can_create_work_orders: formData.can_create_work_orders,
        can_edit_products: formData.can_edit_products,
        can_manage_monitoring_services: formData.can_manage_monitoring_services,
        can_see_all_review_requests: formData.can_see_all_review_requests,
        can_request_google_reviews: formData.can_request_google_reviews,
        can_view_customer_feedback: formData.can_view_customer_feedback,
        can_manage_customer_feedback: formData.can_manage_customer_feedback,
        can_send_lost_opportunity_reviews: formData.can_send_lost_opportunity_reviews,
        can_view_lost_opportunity_submissions: formData.can_view_lost_opportunity_submissions,
        notify_lost_opportunity_submissions: formData.notify_lost_opportunity_submissions,
        can_edit_contacts: formData.can_edit_contacts,
        has_calendar_access: formData.has_calendar_access,
        proposal_visibility_scope: formData.proposal_visibility_scope,
        travel_bonus_enabled: formData.travel_bonus_enabled,
        travel_bonus_rate: formData.travel_bonus_enabled ? parseFloat(formData.travel_bonus_rate as string) : null,
        travel_bonus_method: formData.travel_bonus_enabled ? formData.travel_bonus_method : null,
        sales_rep_start_date: formData.sales_rep_start_date || null,
      };

      const changedProfile = Object.fromEntries(Object.entries(updateData).filter(([key]) => {
        if (!original) return true;
        if (key === 'avatar_url') return true;
        const before = key in original.formData ? original.formData[key] : original.notifications[key];
        const after = key in formData ? formData[key as keyof typeof formData] : notifications[key as keyof typeof notifications];
        return JSON.stringify(before) !== JSON.stringify(after);
      }));
      if (Object.keys(changedProfile).length) {
      const { data: updatedProfile, error: updateError } = await supabase
        .from('profiles')
        .update(changedProfile)
        .eq('id', user.id)
        .eq('organization_id', user.organization_id)
        .select()
        .single();

      if (updateError) throw new Error(`Database error: ${updateError.message} (${updateError.code})`);
      if (!updatedProfile) throw new Error('Update succeeded but no data returned.');
      saved.push('profile and action permissions');
      }
      if (birthDateChanged) {
        const { error: birthDateError } = await supabase.rpc('set_employee_birth_date', { p_user_id: user.id, p_birth_date: parsedBirthDate });
        if (birthDateError) throw new Error(`Birthday could not be saved: ${birthDateError.message}`);
        savedBirthDate.current = formData.birth_date;
        saved.push('date of birth');
      }

      if (['sales', 'admin', 'manager', 'sales_manager'].includes(formData.role) && (['role', 'sales_rep_start_date', 'is_sales_rep'].some(key => key in changedProfile))) {
        await supabase.rpc('recalculate_sales_quota_for_user', {
          p_user_id: user.id,
        });
      }

      const sameIds = (a: string[], b: string[]) => [...a].sort().join(',') === [...b].sort().join(',');
      // Never rewrite another administrator's office edits from an unchanged draft.
      if (original && !sameIds(original.visibleOffices, visibleOffices)) {
      // Visibility is independent from office membership. Update only changed rows.
      const { data: previousVisible, error: visibleReadError } = await supabase.from('user_visible_offices')
        .select('office_id').eq('user_id', user.id);
      if (visibleReadError) throw new Error(`Unable to verify visible offices: ${visibleReadError.message}`);
      if (!sameIds((previousVisible || []).map(row => row.office_id), original.visibleOffices)) throw new Error('Visible offices changed elsewhere. Reopen the user before editing offices.');
      const priorVisibleIds = new Set((previousVisible || []).map((row) => row.office_id));
      const nextVisibleIds = new Set(visibleOffices);
      const visibleRemoved = [...priorVisibleIds].filter((id) => !nextVisibleIds.has(id));
      const visibleAdded = [...nextVisibleIds].filter((id) => !priorVisibleIds.has(id));
      if (visibleRemoved.length) {
        const { error: removeError } = await supabase.from('user_visible_offices')
          .delete().eq('user_id', user.id).in('office_id', visibleRemoved);
        if (removeError) throw new Error(`Visible office removal failed: ${removeError.message}`);
      }
      if (visibleAdded.length) {
        const { error: addError } = await supabase.from('user_visible_offices').insert(
          visibleAdded.map((office_id) => ({ user_id: user.id, office_id, organization_id: user.organization_id })),
        );
        if (addError) throw new Error(`Visible office assignment failed: ${addError.message}`);
      }

      saved.push('visible office selection');
      }
      if (original && !sameIds(original.selectedOffices, selectedOffices)) {
      // Only change memberships that were actually edited. A full delete/reinsert
      // briefly removes report access and can erase memberships on partial failure.
      const { data: currentMemberships, error: membershipReadError } = await supabase
        .from('user_offices').select('office_id').eq('user_id', user.id);
      if (membershipReadError) throw new Error(`Unable to verify office assignments: ${membershipReadError.message}`);
      if (!sameIds((currentMemberships || []).map(row => row.office_id), original.selectedOffices)) throw new Error('Office memberships changed elsewhere. Reopen the user before editing offices.');
      const previous = new Set((currentMemberships || []).map((entry) => entry.office_id));
      const desired = new Set(selectedOffices);
      const removed = [...previous].filter((id) => !desired.has(id));
      const added = [...desired].filter((id) => !previous.has(id));
      if (removed.length > 0) {
        const { error: deleteError } = await supabase.from('user_offices')
          .delete().eq('user_id', user.id).in('office_id', removed);
        if (deleteError) throw new Error(`Office assignment update failed: ${deleteError.message}`);
      }
      if (added.length > 0) {
        const { error: officeError } = await supabase.from('user_offices').insert(
          added.map((officeId) => ({ user_id: user.id, office_id: officeId })),
        );
        if (officeError) throw new Error(`Office assignment failed: ${officeError.message}`);
      }
      saved.push('office memberships');
      }
      if (original && original.visibilityScope !== visibilityScope) {
      if (visibilitySettingExists) {
        const { error: visibilityError } = await supabase.from('user_visibility_settings')
          .update({ visibility_scope: visibilityScope, updated_at: new Date().toISOString() })
          .eq('user_id', user.id);
        if (visibilityError) throw new Error(`Office visibility update failed: ${visibilityError.message}`);
      } else {
        const { error: visibilityError } = await supabase.from('user_visibility_settings')
          .insert({ user_id: user.id, organization_id: user.organization_id, visibility_scope: visibilityScope });
        if (visibilityError) throw new Error(`Office visibility creation failed: ${visibilityError.message}`);
        setVisibilitySettingExists(true);
      }

      saved.push('office access');
      }
      const {
        data: { user: currentUser2 },
      } = await supabase.auth.getUser();

      if (isEmployee && employeeRecord && !payrollIncomplete && payrollEdited) {
        const { error: rpcError } = await supabase.rpc('update_employee_and_config', {
          p_user_id: user.id,
          p_hire_date: employeeForm.hire_date,
          p_employee_number: employeeForm.employee_number || null,
          p_employment_status: employeeForm.employment_status,
          p_termination_date: employeeForm.termination_date || null,
          p_compensation_type: employeeForm.compensation_type,
          p_requires_daily_clock: employeeForm.requires_daily_clock,
          p_requires_time_allocation: employeeForm.requires_time_allocation,
          p_payroll_time_basis: employeeForm.payroll_time_basis,
          p_time_clock_access: employeeForm.time_clock_access,
          p_expected_weekly_hours: employeeForm.expected_weekly_hours
            ? parseFloat(employeeForm.expected_weekly_hours)
            : null,
          p_standard_start_time: employeeForm.standard_start_time,
          p_standard_end_time: employeeForm.standard_end_time,
          p_work_days: employeeForm.work_days,
          p_overtime_eligible: employeeForm.overtime_eligible,
          p_pto_eligible: employeeForm.pto_eligible,
          p_pay_schedule_id: employeeForm.pay_schedule_id || null,
          p_effective_date: showEffectiveDatePrompt && checkConfigChanged(employeeForm) ? effectiveDate : null,
          p_reviewed_by: currentUser2?.id,
        });
        if (rpcError) throw new Error(`Employee update failed: ${rpcError.message}`);
        saved.push('employee and payroll settings');
      } else if (showEmployeeSetup && isEmployee && !employeeRecord) {
        const { error: rpcError } = await supabase.rpc('classify_as_employee', {
          p_user_id: user.id,
          p_hire_date: employeeForm.hire_date,
          p_employee_number: employeeForm.employee_number || null,
          p_employment_status: employeeForm.employment_status,
          p_compensation_type: employeeForm.compensation_type,
          p_requires_daily_clock: employeeForm.requires_daily_clock,
          p_requires_time_allocation: employeeForm.requires_time_allocation,
          p_payroll_time_basis: employeeForm.payroll_time_basis,
          p_time_clock_access: employeeForm.time_clock_access,
          p_expected_weekly_hours: employeeForm.expected_weekly_hours
            ? parseFloat(employeeForm.expected_weekly_hours)
            : null,
          p_standard_start_time: employeeForm.standard_start_time,
          p_standard_end_time: employeeForm.standard_end_time,
          p_work_days: employeeForm.work_days,
          p_overtime_eligible: employeeForm.overtime_eligible,
          p_pto_eligible: employeeForm.pto_eligible,
          p_pay_schedule_id: employeeForm.pay_schedule_id || null,
          p_reviewed_by: currentUser2?.id,
        });
        if (rpcError) throw new Error(`Employee creation failed: ${rpcError.message}`);
        saved.push('employee classification and payroll settings');
      } else if (showNonEmployeeConfirm) {
        const { error: rpcError } = await supabase.rpc('classify_as_non_employee', {
          p_user_id: user.id,
          p_reviewed_by: currentUser2?.id,
        });
        if (rpcError) throw new Error(`Non-employee classification failed: ${rpcError.message}`);
        saved.push('non-employee classification');
      }

      if (salesArrangementChanged) {
        const { data: emp, error: empError } = await supabase.from('employees').select('id, organization_id').eq('user_id', user.id).single();
        if (empError || !emp) throw new Error('Employee record required for sales compensation.');
        const { error: saveError } = await supabase.rpc('save_sales_compensation_arrangement', {
          p_employee_id: emp.id,
          p_arrangement_type: salesCompensation.arrangement,
          p_base_amount_cents: salesCompensation.arrangement === 'base_plus_commission' ? Math.round(Number(salesCompensation.baseAmount) * 100) : 0,
          p_base_frequency: salesCompensation.arrangement === 'base_plus_commission' ? salesCompensation.baseFrequency : null,
        });
        if (saveError) throw saveError;
      }

      const keysFor = (value: boolean | null) => [...pageChanges].filter(([, change]) => change === value).map(([key]) => key);
      const defaults = keysFor(null), grants = keysFor(true), revokes = keysFor(false);
      const clearSaved = (keys: string[]) => setPageChanges(previous => {
        const remaining = new Map(previous);
        for (const key of keys) remaining.delete(key);
        return remaining;
      });
      if (grants.length && revokes.length) {
        const { error: pageError } = await supabase.rpc('set_user_page_permissions_bulk', {
          p_user_id: user.id, p_grant_keys: grants, p_revoke_keys: revokes,
        });
        if (pageError) throw new Error(`Page grants/revokes could not be saved: ${pageError.message}`);
        saved.push('page grants and revokes');
        clearSaved([...grants, ...revokes]);
      } else {
        const keys = [...grants, ...revokes];
        if (keys.length) {
          const { error: pageError } = await supabase.rpc('set_user_page_permissions', {
            p_user_id: user.id, p_module_keys: keys, p_has_access: grants.length > 0,
          });
          if (pageError) throw new Error(`Page permissions could not be saved: ${pageError.message}`);
          saved.push('page permissions');
          clearSaved(keys);
        }
      }
      if (defaults.length) {
        const { error: pageError } = await supabase.rpc('set_user_page_permissions', {
          p_user_id: user.id, p_module_keys: defaults, p_has_access: null,
        });
        if (pageError) throw new Error(`Page defaults could not be saved: ${pageError.message}`);
        saved.push('page defaults');
        clearSaved(defaults);
      }
      notifyPermissionsChanged();
      onSuccess();
      onClose();
    } catch (err: any) {
      console.error('Error during update:', err);
      const detail = err.message || 'Failed to update user';
      if (saved.includes('profile and action permissions')) notifyPermissionsChanged();
      setError(saved.length
        ? `Saved ${saved.join(', ')}. The remaining setup did not finish. ${detail}`
        : `Changes were not saved. ${detail}`);
      editorScrollRef.current?.scrollTo({ top: 0 });
    } finally {
      setLoading(false);
    }
  }

  const baseline = useRef<string>();
  const draft = JSON.stringify({
    formData, notifications, selectedOffices, visibleOffices, visibilityScope, pageChanges: [...pageChanges],
    employeeForm, salesCompensation, effectiveDate, showNonEmployeeConfirm, showEmployeeSetup,
  });
  useEffect(() => {
    if (!dataLoading && baseline.current === undefined) baseline.current = draft;
  }, [dataLoading, draft]);

  function hasUnsavedChanges() {
    return !!initialPageChanges?.length || (baseline.current !== undefined && baseline.current !== draft);
  }

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!initialPageChanges?.length && (baseline.current === undefined || baseline.current === draft)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [draft, initialPageChanges]);

  async function leaveWorkspace() {
    if (loading) return;
    if (hasUnsavedChanges() && !(await requestConfirmation('Discard unsaved changes to this user?', { title: 'Discard user changes?', confirmLabel: 'Discard changes' }))) return;
    onClose();
    return true;
  }

  // ===== Shared styling =====
  const inputClass =
    'w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent';
  const selectClass = inputClass;
  const checkboxClass =
    'mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500';

  return (
    <div ref={editorScrollRef} className="mjv-user-workspace mjv-user-record mx-auto max-w-7xl rounded-xl border border-subtle bg-canvas text-primary">
      <header className="mjv-user-record-header flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-subtle bg-surface px-3 py-2.5 sm:px-4">
        <button type="button" aria-label="Close Edit User" title="Back to users" onClick={() => void leaveWorkspace()} className="mjv-user-control inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-subtle bg-canvas hover:bg-elevated">
          <ArrowLeft className="size-4" aria-hidden />
        </button>
        {user.avatar_url ? <img src={user.avatar_url} alt="" className="hidden size-9 shrink-0 rounded-full object-cover sm:block" /> :
          <UserCircle className="hidden size-9 shrink-0 text-muted sm:block" aria-hidden />}
        <div className="min-w-0 flex-[1_1_11rem]">
          <h2 className="text-base font-semibold leading-tight sm:text-lg">{user.full_name}</h2>
          <p className="text-xs text-muted">{user.email}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span aria-hidden className={`size-2 rounded-full ${user.is_active ? 'bg-emerald-500' : 'bg-slate-400'}`} />
          {user.is_active ? 'Sign-in enabled' : 'Sign-in suspended'}
        </div>
        {accountActions}
      </header>
      <div className="mjv-user-workspace-layout">
        <nav aria-label="User sections" className="mjv-user-section-nav border-subtle bg-canvas p-2">
          <label className="mjv-user-section-picker text-sm">
            <span className="sr-only">User section</span>
            <select aria-label="User section" className="mjv-user-control w-full rounded-lg border border-subtle bg-canvas px-3" value={activeTab} onChange={event => onSectionChange(event.target.value as UserSection)}>
              {userSections.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <div className="mjv-user-section-links space-y-1">
            {userSections.map(({ key, label }) => <button
              key={key} type="button" aria-current={activeTab === key ? 'page' : undefined}
              className={`mjv-user-control w-full rounded-lg px-3 text-left text-sm font-medium ${activeTab === key ? 'bg-blue-500/10 text-brand' : 'text-secondary hover:bg-surface'}`}
              onClick={() => onSectionChange(key)}
            >{label}</button>)}
          </div>
        </nav>
        <div className="min-w-0">
          <h3 ref={sectionHeading} tabIndex={-1} className="px-3 pt-3 text-base font-semibold sm:px-5">{userSections.find(item => item.key === activeTab)?.label}</h3>
          {requiredSetupIssues[activeTab] && <p className="px-4 pt-2 text-sm text-muted sm:px-6">{requiredSetupIssues[activeTab]}</p>}
        {/* Messages */}
        {(error || accessMessage) && (
          <div className="px-4 sm:px-6 pt-4 flex-shrink-0 space-y-2">
            {error && (
              <div ref={errorSummary} role="alert" tabIndex={-1} className="p-3 bg-rose-500/10 border border-rose-500/50 rounded-lg text-primary text-sm">{error}</div>
            )}
            {accessMessage && activeTab === 'access' && (
              <div
                className={`p-3 rounded-lg text-sm ${
                  accessMessage.type === 'success'
                    ? 'bg-green-500/20 border border-green-500/50 text-green-300'
                    : 'bg-red-500/20 border border-red-500/50 text-red-300'
                }`}
              >
                {accessMessage.text}
              </div>
            )}
          </div>
        )}

        {activeTab === 'business-card' && <div className="p-3 sm:p-5"><ManagedUserBusinessCard user={user} /></div>}
        <form
          hidden={activeTab === 'business-card'}
          id="edit-user-form"
          noValidate
          ref={contentRef}
          onSubmit={handleSubmit}
          className="w-full"
        >
          <fieldset disabled={loading || dataLoading} className="min-w-0 p-3 sm:p-4 space-y-4">
            {activeTab === 'notifications' && (
              <UserNotifications
                value={{
                  ...notifications,
                  email_leads: formData.email_leads,
                  notify_lost_opportunity_submissions: formData.notify_lost_opportunity_submissions,
                }}
                onChange={(v) => {
                  setNotifications(v);
                  setFormData({
                    ...formData,
                    email_leads: v.email_leads,
                    notify_lost_opportunity_submissions: v.notify_lost_opportunity_submissions,
                  });
                }}
                canViewResponses={formData.can_view_lost_opportunity_submissions}
              />
            )}
            {activeTab === 'report' && !dataLoading && !dataLoadFailed && (
              <div className="space-y-3">
              {hasUnsavedChanges() && <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">Draft preview — save changes before printing an authoritative report.</p>}
              <UserDataCard
                draft={hasUnsavedChanges()}
                profile={{
                  ...user,
                  ...formData,
                  ...notifications,
                  email_leads: formData.email_leads,
                  notify_lost_opportunity_submissions: formData.notify_lost_opportunity_submissions,
                }}
                classification={isEmployee ? 'employee' : showNonEmployeeConfirm ? 'non_employee' : classification}
                employee={employeeForm}
                offices={offices.filter((o) => selectedOffices.includes(o.id)).map((o) => o.office_name)}
                roleName={[formData.role_id, ...formData.additional_role_ids]
                  .map(id => roles.find(role => role.id === id)?.display_name)
                  .filter(Boolean).join(', ')}
                paySchedule={paySchedules.find((p) => p.id === employeeForm.pay_schedule_id)?.name}
                access={departments.map((d) => ({
                  id: d.id,
                  name: d.display_name,
                  enabled: getDeptEffectiveAccess(d.id),
                  custom: deptOverrides.has(d.id),
                  modules: uniquePermissionModules(Object.values(modules).flat()).filter(m => m.department_id === d.id).map((m) => ({
                    id: m.module_key,
                    name: permissionLabel(m.module_key, m.display_name),
                    enabled: getModEffectiveAccess(m.id),
                    custom: pageChanges.has(m.module_key) ? pageChanges.get(m.module_key) != null :
                      Object.values(modules).flat().some(module => module.module_key === m.module_key && modOverrides.has(module.id)),
                  })),
                }))}
              />
              </div>
            )}
            {/* ===== USER DETAILS TAB ===== */}
            {activeTab === 'profile' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">Identity</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1">Full Name *</label>
                      <input
                        type="text"
                        required
                        value={formData.full_name}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            full_name: e.target.value,
                          })
                        }
                        className={inputClass}
                      />
                    </div>

                    <div className="contents">
                      <div>
                        <label className="block text-sm font-medium text-secondary mb-1">First Name</label>
                        <input
                          type="text"
                          value={formData.first_name}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              first_name: e.target.value,
                            })
                          }
                          className={inputClass}
                          placeholder="John"
                        />
                        <p className="text-xs text-muted mt-1">Optional - for QuickBooks payroll</p>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-secondary mb-1">Last Name</label>
                        <input
                          type="text"
                          value={formData.last_name}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              last_name: e.target.value,
                            })
                          }
                          className={inputClass}
                          placeholder="Doe"
                        />
                        <p className="text-xs text-muted mt-1">Optional - for QuickBooks payroll</p>
                      </div>
                    </div>

              <div className="contents">
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1">Date of birth (MM/DD/YYYY)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={10}
                    placeholder="MM/DD/YYYY"
                    value={formData.birth_date}
                    onChange={(e) => setFormData({ ...formData, birth_date: formatBirthDate(e.target.value) })}
                    className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg"
                  />
                  <p className="text-xs text-muted mt-1">Required for employees. Birth year is never shown in greetings.</p>
                </div>
                <label className="flex items-center gap-2 text-sm text-secondary">
                  <input type="checkbox" checked={formData.birthday_visible}
                    onChange={(e) => setFormData({ ...formData, birthday_visible: e.target.checked })} />
                  Show birthday in Company Messages
                </label>
              </div>
                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1">
                        Username (@ mention name) *
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                          <AtSign className="w-4 h-4 text-muted" />
                        </div>
                        <input
                          type="text"
                          required
                          value={formData.username}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              username: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''),
                            })
                          }
                          className="w-full pl-10 pr-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                        />
                      </div>
                      <p className="text-xs text-muted mt-1">Lowercase letters and numbers only</p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1">Email *</label>
                      <input
                        type="email"
                        name="user-email"
                        autoComplete="email"
                        required
                        value={formData.email}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        className={inputClass}
                      />
                      <p className="text-xs text-muted mt-1">This will update the user's login email</p>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1" htmlFor="customer-contact-phone">Customer-facing direct phone</label>
                      <input id="customer-contact-phone" type="tel" value={formData.customer_contact_phone} onChange={e => setFormData({ ...formData, customer_contact_phone: e.target.value })} className={inputClass} placeholder="Optional business number" />
                      <p className="text-xs text-muted mt-1">Shown to assigned customers on proposals as Call your Rep. Leave blank to hide this link.</p>
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="managed-user-photo" className="mb-1 block text-sm font-medium text-secondary">Profile photo link</label>
                      <input id="managed-user-photo" type="url" inputMode="url" autoComplete="off"
                        value={formData.avatar_url} onChange={event => setFormData(previous => ({ ...previous, avatar_url: event.target.value }))}
                        className={inputClass} placeholder="https://" />
                      {formData.avatar_url && <button type="button" className="min-h-11 text-sm underline"
                        onClick={() => setFormData(previous => ({ ...previous, avatar_url: '' }))}>Remove profile photo</button>}
                    </div>
                  </div>
                </div>
                {accountStatus}
              </div>
            )}
            {activeTab === 'access' && (
                <section className="grid gap-3 rounded-xl border border-subtle bg-surface/50 p-3 sm:grid-cols-2 sm:p-4" aria-label="Assigned roles">
                  <div className="space-y-2">
                    <label htmlFor="managed-primary-role" className="block text-sm font-semibold">Primary role</label>
                    <select id="managed-primary-role"
                    value={formData.role_id}
                    onChange={(e) => {
                      const selectedRole = roles.find((r) => r.id === e.target.value);
                      setFormData({
                        ...formData,
                        role_id: e.target.value,
                        additional_role_ids: e.target.value ? formData.additional_role_ids.filter(id => id !== e.target.value) : [],
                        role: (selectedRole?.role_key as any) || 'no_role',
                      });
                    }}
                    className={`w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent`}
                  >
                    <option value="">No role — individual access</option>
                    {roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.display_name}
                      </option>
                    ))}
                  </select>
                    {formData.role_id && roles.length > 0 && (
                      <p className="text-xs text-muted">{roles.find(role => role.id === formData.role_id)?.description}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2"><h4 className="text-sm font-semibold">Additional roles</h4>
                    <button type="button" className="text-xs text-danger underline min-h-10" onClick={async () => {
                      if (!(await requestConfirmation('Clear all roles and individual page access? Changes take effect when saved.', {title:'Clear all access?', confirmLabel:'Clear access'}))) return;
                      setFormData(previous => ({...previous, role: 'no_role' as typeof previous.role, role_id: '', additional_role_ids: []}));
                      setPageChanges(new Map(uniquePermissionModules(Object.values(modules).flat()).filter(m => !['settings','feature_suggestions','preferences'].includes(m.module_key) && (m.module_key !== 'my_time_off' || isEmployee)).map(m => [m.module_key, false])));
                    }}>Clear roles & pages</button></div>
                    {formData.role_id ? <AdditionalUserRoles roles={roles} primaryRoleId={formData.role_id} value={formData.additional_role_ids}
                      onChange={additional_role_ids => setFormData(previous => ({ ...previous, additional_role_ids }))} /> : <p className="text-xs text-muted">No inherited page access. Select pages below.</p>}
                  </div>
                </section>
            )}
            {activeTab === 'access' && (
              <section aria-label="Page access" className="space-y-3">
                <h3 className="text-sm font-semibold">Page access</h3>
                <UserModuleAccess inline userId={user.id} userName={user.full_name} userRoleId={formData.role_id || null} additionalRoles={formData.additional_role_ids.map(id => ({ id, name: roles.find(role => role.id === id)?.display_name || 'Unavailable role' }))} previewRole={formData.role} roleName={roles.find(role => role.id === formData.role_id)?.display_name}
                savedRoleIds={[...(user.role_id ? [user.role_id] : []), ...(user.additional_role_ids || [])]}
                previewClassification={isEmployee ? 'employee' : classification} signInEnabled={user.is_active}
                stagedChanges={pageChanges} onStage={(keys, value) => {
                  setPageChanges(previous => {
                    const next = new Map(previous);
                    for (const key of keys) next.set(key, value);
                    return next;
                  });
                }} onClose={() => {}} />
              </section>
            )}

            {activeTab === 'access' && (
              <section aria-label="Feedback Access" className="space-y-2 border-t border-subtle pt-4">
                <h3 className="text-sm font-semibold text-primary">Feedback Access</h3>
                <p className="text-sm text-secondary">Enable the Feedback page above, then choose which feedback actions this user can perform.</p>
                <div className="grid gap-x-5 sm:grid-cols-2">
                  {[
                    ['can_request_google_reviews', 'Ask for Google Reviews', 'Send Google review requests.'],
                    ['can_view_customer_feedback', 'View Customer Feedback', 'View the customer feedback dashboard and responses.'],
                    ['can_manage_customer_feedback', 'Manage Feedback & Send Proposal Follow-Ups', 'Send customer feedback requests and regular proposal follow-ups.'],
                    ['can_send_lost_opportunity_reviews', 'Send Lost Opportunity Reviews', 'Send private feedback requests for lost opportunities.'],
                    ['can_view_lost_opportunity_submissions', 'View Lost Opportunity Responses', 'Read private responses and competing bids.'],
                    ['can_see_all_review_requests', 'See All Company Review Requests', 'View company-wide request history instead of only this user’s requests.'],
                  ].map(([key, label, description]) => (
                    <label key={key} className="flex min-h-12 cursor-pointer items-center justify-between gap-3 border-b border-subtle py-2 [&>span:first-child]:order-last">
                      <PermissionToggle checked={Boolean((formData as any)[key])} onChange={e => setFormData({ ...formData, [key]: e.target.checked })} />
                      <span><span className="block font-medium text-primary">{label}</span><span className="block text-xs text-muted mt-1">{description}</span></span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted">Owner Proposal Follow-Up is available only to Josh Gorrell. These permissions do not grant access to that email.</p>
              </section>
            )}

            {activeTab === 'access' && (
              <div className="space-y-5">
                <div>
                  <h3 className="mb-2 text-sm font-semibold">Action permissions</h3>
                  <div className="grid grid-cols-1 gap-x-5 sm:grid-cols-2">
                    {[
                      {
                        key: 'can_create_proposals',
                        icon: Briefcase,
                        label: 'Can Create Proposals',
                        desc: 'Permission to create and manage proposals',
                      },
                      {
                        key: 'can_create_purchase_orders',
                        icon: Briefcase,
                        label: 'Manage Purchasing',
                        desc: 'View all product requests, request vendor quotes, create POs and receive items. No request approval step.',
                      },
                      {
                        key: 'can_view_prospects',
                        icon: Shield,
                        label: 'Can View Prospects',
                        desc: 'Access to prospect contacts and competitor tracking',
                      },
                      {
                        key: 'can_view_all_tasks',
                        icon: Shield,
                        label: 'Can View All Tasks',
                        desc: 'See all company tasks (off = own tasks only)',
                      },
                      {
                        key: 'can_view_all_messages',
                        icon: Shield,
                        label: 'View All Company Conversations',
                        desc: 'Executive oversight of customer and job conversations',
                      },
                      {
                        key: 'can_view_all_pipeline',
                        icon: Shield,
                        label: 'Can View All Pipeline',
                        desc: 'See company-wide pipeline data',
                      },
                      {
                        key: 'can_edit_contact_assignments',
                        icon: Shield,
                        label: 'Can Edit Contact Assignments',
                        desc: 'Reassign contacts to different sales reps',
                      },
                      {
                        key: 'can_create_work_orders',
                        icon: Briefcase,
                        label: 'Can Create Work Orders',
                        desc: 'Create work orders from My Work Center',
                      },
                      {
                        key: 'can_edit_products',
                        icon: Shield,
                        label: 'Can Edit Products',
                        desc: 'Add, edit, and delete products in the catalog',
                      },
                      {
                        key: 'can_manage_monitoring_services',
                        icon: Radio,
                        label: 'Manage Monitoring Services',
                        desc: 'Add, edit, activate, and delete security monitoring services',
                      },
                      {
                        key: 'can_edit_contacts',
                        icon: Shield,
                        label: 'Can Edit Contacts',
                        desc: 'Add, edit, and delete contacts',
                      },
                      {
                        key: 'has_calendar_access',
                        icon: CalendarIcon,
                        label: 'Has Calendar Access',
                        desc: 'Access personal calendar for scheduling',
                      },
                    ].map(({ key, icon: Icon, label, desc }) => (
                      <label
                        key={key}
                        className="flex min-h-12 cursor-pointer items-center justify-between gap-3 border-b border-subtle py-2 [&>span:first-child]:order-last"
                      >
                        <PermissionToggle
                          checked={Boolean((formData as any)[key])}
                          onChange={event => setFormData(previous => ({ ...previous, [key]: event.target.checked }))}
                        />
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <Icon className="size-4 shrink-0 text-muted" />
                            <span className="text-sm font-medium text-primary">{label}</span>
                          </div>
                          <p className="text-xs text-muted mt-1">{desc}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">
                    Visibility Scopes
                  </h3>
                  <div className="space-y-3">
                    <div className="bg-surface border border-subtle rounded-lg p-4">
                      <label className="block text-sm font-medium text-primary mb-2">Proposal Visibility Scope</label>
                      <select
                        value={formData.proposal_visibility_scope}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            proposal_visibility_scope: e.target.value as any,
                          })
                        }
                        className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                      >
                        <option value="own">Only My Proposals</option>
                        <option value="office">My Office Proposals</option>
                        <option value="company">All Company Proposals</option>
                      </select>
                      <p className="text-xs text-muted mt-2">
                        <span className="font-medium">Only My:</span> sees only proposals they created &middot;{' '}
                        <span className="font-medium">My Office:</span> sees proposals from assigned office(s) &middot;{' '}
                        <span className="font-medium">All Company:</span> sees all proposals
                      </p>
                    </div>

                    <div className="bg-surface border border-subtle rounded-lg p-4">
                      <h4 className="text-sm font-medium text-primary mb-2">Flow Message Visibility</h4>
                      <p className="text-xs text-muted">
                        Direct messages are visible to their participants. Department messages are visible
                        to users with access to that department. Company messages are visible to users
                        with Flow access. Customer conversations follow their assigned access.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'access' && (
              <div className="space-y-5">
                {offices.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">
                      Office access
                    </h3>
                    <div className="bg-surface border border-subtle rounded-lg p-4 space-y-2">
                      <p className="text-xs text-muted mb-3">
                        Select the offices this user belongs to. These assignments do not by themselves restrict report visibility or grant module access.
                      </p>
                      {offices.map((office) => (
                        <label key={office.id} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedOffices.includes(office.id)}
                            onChange={(e) => {
                              if (e.target.checked) setSelectedOffices([...selectedOffices, office.id]);
                              else setSelectedOffices(selectedOffices.filter((id) => id !== office.id));
                            }}
                            className={checkboxClass}
                          />
                          <span className="text-sm text-primary">{office.office_name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                <div>
                  <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">Office Visibility</h3>
                  <div className="bg-surface border border-subtle rounded-lg p-4 space-y-3">
                    <p className="text-xs text-muted">Controls which offices this user can see in office-aware reports, independently of module permissions. Selected Offices uses the separate checkboxes below, not the employee's office assignments.</p>
                    <select aria-label="Office Visibility" value={visibilityScope} onChange={(e) => setVisibilityScope(e.target.value as typeof visibilityScope)} className="w-full rounded-lg bg-canvas border border-subtle text-primary p-2">
                      <option value="all_offices">All Offices</option>
                      <option value="selected_offices">Selected Offices</option>
                      <option value="own_only">Own Records Only</option>
                      <option value="office_only">Primary Office Only</option>
                    </select>
                    {visibilityScope === 'selected_offices' && <div className="space-y-2 pt-2 border-t border-subtle">
                      {offices.map((office) => <label key={office.id} className="flex items-center gap-2 text-sm text-primary cursor-pointer">
                        <input type="checkbox" className={checkboxClass} checked={visibleOffices.includes(office.id)}
                          onChange={(e) => setVisibleOffices((prev) => e.target.checked ? [...prev, office.id] : prev.filter((id) => id !== office.id))} />
                        {office.office_name}
                      </label>)}
                      {visibleOffices.length === 0 && <p className="text-xs text-orange-300">Select at least one visible office before saving.</p>}
                    </div>}
                    {visibilityScope === 'office_only' && <p className="text-xs text-muted">Primary Office is maintained separately from office memberships.</p>}
                  </div>
                </div>

              </div>
            )}
            {activeTab === 'access' && (
              <UserPickerEligibility value={formData} onChange={(key, enabled) => setFormData(previous => ({ ...previous, [key]: enabled }))} />
            )}
            {activeTab === 'pay' && (
              <div className="space-y-5">
                <div className="bg-surface border border-subtle rounded-lg p-4 space-y-4">
                  <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                    <UserCircle className="w-4 h-4 text-blue-400" />
                    Employment Classification
                  </h3>

                  {!isEmployee ? (
                    <div className="space-y-3">
                      {classification === 'non_employee' && (
                        <div className="flex items-center gap-2 p-2 bg-green-500/20 border border-green-500/50 rounded-lg text-green-300 text-xs">
                          <UserCircle className="w-4 h-4 flex-shrink-0" />
                          <span>Classified as Non-Employee. Payroll and timekeeping are not enabled.</span>
                        </div>
                      )}
                      {classification === 'unreviewed' && !showNonEmployeeConfirm && (
                        <div className="flex items-center gap-2 p-2 bg-amber-500/20 border border-amber-500/50 rounded-lg text-amber-300 text-xs">
                          <AlertCircle className="w-4 h-4 flex-shrink-0" />
                          <span>This legacy user has not been classified yet. Choose a classification below.</span>
                        </div>
                      )}
                      <p className="text-xs text-muted">
                        {employeeRecord && classification === 'non_employee'
                          ? 'Former employee. Historical payroll records are preserved. Technician permissions are managed separately.'
                          : classification === 'non_employee'
                          ? 'Change classification to enable payroll and timekeeping.'
                          : 'Designate this person as an Employee to enable payroll and timekeeping, or confirm them as a Non-Employee.'}
                      </p>
                      {!employeeRecord && <button
                        type="button"
                        onClick={() => {
                          setIsEmployee(true);
                          setShowEmployeeSetup(true);
                          setShowNonEmployeeConfirm(false);
                        }}
                        className="w-full px-4 py-2 bg-blue-600 text-primary rounded-lg hover:bg-blue-700 transition-colors font-medium text-sm"
                      >
                        {classification === 'non_employee' ? 'Change to Employee' : 'Make this person an Employee'}
                      </button>}
                      {!employeeRecord && classification !== 'non_employee' && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowNonEmployeeConfirm(true);
                            setShowEmployeeSetup(false);
                          }}
                          aria-pressed={showNonEmployeeConfirm}
                          className="w-full px-4 py-2 bg-surface text-gray-200 rounded-lg hover:bg-gray-600 transition-colors font-medium text-sm border border-subtle"
                        >
                          {showNonEmployeeConfirm ? 'Non-Employee Selected' : 'Confirm as Non-Employee User'}
                        </button>
                      )}
                      {showNonEmployeeConfirm && (
                        <div role="status" className="p-3 bg-blue-500/10 border border-blue-500/40 rounded-lg text-blue-200 text-sm">
                          Non-Employee selected. Save the user to apply this classification.
                          Subcontractors and other external users can retain their assigned access;
                          employee payroll and timekeeping will not be enabled.
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {employeeRecord && (
                        <div className="space-y-2 rounded-lg border border-amber-600/50 p-3">
                          <p className="text-sm text-amber-200">Convert this employee to a subcontractor. Historical employee records will be retained.</p>
                          <label className="block text-xs text-secondary">Last day as employee</label>
                          <input type="date" value={conversionDate} onChange={e => setConversionDate(e.target.value)} className={inputClass} />
                          {conversionError && <p role="alert" className="text-xs text-red-400">{conversionError}</p>}
                          <button type="button" disabled={!conversionDate || conversionBusy} className="px-3 py-2 rounded bg-amber-700 text-primary disabled:opacity-50" onClick={async () => {
                            if (!(await requestConfirmation('End employee payroll eligibility after ' + conversionDate + ' and retain historical records?', { theme: 'amber' }))) return;
                            setConversionBusy(true);
                            setConversionError('');
                            try {
                              await convertEmployee(user.id, conversionDate);
                              await loadEmployeeData();
                            } catch (err) { setConversionError(err instanceof Error ? err.message : 'Conversion failed'); }
                            finally { setConversionBusy(false); }
                          }}> {conversionBusy ? 'Converting...' : 'Convert to Subcontractor'} </button>
                        </div>
                      )}
                      {!employeeRecord && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsEmployee(false);
                            setShowEmployeeSetup(false);
                            setShowNonEmployeeConfirm(true);
                          }}
                          className="w-full px-4 py-2 bg-surface text-gray-200 rounded-lg hover:bg-gray-600 transition-colors font-medium text-sm border border-subtle"
                        >
                          Select Non-Employee Instead
                        </button>
                      )}
                      {currentConfig && !currentConfig.reviewed_at && (
                        <div className="flex items-center gap-2 p-2 bg-amber-500/20 border border-amber-500/50 rounded-lg text-amber-300 text-xs">
                          <AlertCircle className="w-4 h-4 flex-shrink-0" />
                          <span>Timekeeping configuration needs review. Payroll will be blocked until reviewed.</span>
                        </div>
                      )}

                      <SalesCompensationFields value={salesCompensation} onChange={setSalesCompensation} />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Hire Date *</label>
                          <input
                            type="date"
                            required={isEmployee}
                            value={employeeForm.hire_date}
                            onChange={(e) =>
                              setEmployeeForm({
                                ...employeeForm,
                                hire_date: e.target.value,
                              })
                            }
                            className={inputClass}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Employee #</label>
                          <input
                            type="text"
                            value={employeeForm.employee_number}
                            onChange={(e) =>
                              setEmployeeForm({
                                ...employeeForm,
                                employee_number: e.target.value,
                              })
                            }
                            className={inputClass}
                            placeholder="Optional"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Employment Status</label>
                          <select
                            value={employeeForm.employment_status}
                            onChange={(e) =>
                              setEmployeeForm({
                                ...employeeForm,
                                employment_status: e.target.value as any,
                              })
                            }
                            className={selectClass}
                          >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                            <option value="terminated">Terminated</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Termination Date</label>
                          <input
                            type="date"
                            value={employeeForm.termination_date}
                            onChange={(e) =>
                              setEmployeeForm({
                                ...employeeForm,
                                termination_date: e.target.value,
                              })
                            }
                            disabled={employeeForm.employment_status !== 'terminated'}
                            className={`${inputClass} disabled:opacity-50`}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
            {activeTab === 'pay' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">Travel Bonus</h3>
                  <div className="bg-surface border border-subtle rounded-lg p-4 space-y-4">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.travel_bonus_enabled}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            travel_bonus_enabled: e.target.checked,
                          })
                        }
                        className={checkboxClass}
                      />
                      <div className="flex-1">
                        <span className="text-sm font-medium text-primary">Enable Travel Bonus</span>
                        <p className="text-xs text-muted mt-1">
                          GPS tracking with automatic travel bonus calculation
                        </p>
                      </div>
                    </label>
                    {formData.travel_bonus_enabled && (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Rate per Mile</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={formData.travel_bonus_rate}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                travel_bonus_rate: e.target.value,
                              })
                            }
                            className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Method</label>
                          <select
                            value={formData.travel_bonus_method}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                travel_bonus_method: e.target.value as any,
                              })
                            }
                            className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                          >
                            <option value="round_trip">Round Trip</option>
                            <option value="one_way">One Way</option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            {activeTab === 'pay' && (
              <div className="space-y-5">
                {formData.is_sales_rep && (
                  <div>
                    <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">
                      Sales Target Settings
                    </h3>
                    <div className="bg-surface border border-subtle rounded-lg p-4 space-y-3">
                      <div>
                        <label className="block text-sm font-medium text-secondary mb-1">Sales Start Date</label>
                        <input
                          type="date"
                          value={formData.sales_rep_start_date}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              sales_rep_start_date: e.target.value,
                            })
                          }
                          className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                        />
                        <p className="text-xs text-muted mt-1">
                          Drives automatic annual quota calculation. For the full 30-year trajectory and growth rate
                          overrides,{' '}
                          <button
                            type="button"
                            onClick={() => {
                              void leaveWorkspace().then(closed => { if (closed) onNavigate?.('settings_salestargets'); });
                            }}
                            className="text-cyan-400 font-medium hover:text-cyan-300 underline underline-offset-2 transition-colors"
                          >
                            go to Settings &rarr; Sales Targets
                          </button>
                          .
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'pay' && (
              <div className="space-y-5">
                {isEmployee && (
                  <div className="bg-surface border border-subtle rounded-lg p-4 space-y-4">
                    <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                      <Clock className="w-4 h-4 text-cyan-400" />
                      Timekeeping & Payroll
                    </h3>

                    {showEffectiveDatePrompt && (
                      <div className="p-3 bg-blue-500/20 border border-blue-500/50 rounded-lg space-y-2">
                        <p className="text-sm text-blue-300 font-medium">When should this change take effect?</p>
                        <input
                          type="date"
                          aria-label="Payroll effective date"
                          value={effectiveDate}
                          onChange={(e) => setEffectiveDate(e.target.value)}
                          className={inputClass}
                        />
                        <p className="text-xs text-muted">
                          The prior configuration will be preserved through the day before this date.
                        </p>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-sm font-medium text-secondary mb-1">Compensation Type</label>
                        <select
                          value={employeeForm.compensation_type}
                          onChange={(e) => {
                            const val = e.target.value as 'salary' | 'hourly';
                            const newBasis = val === 'salary' ? 'salary' : 'daily_clock';
                            setEmployeeForm({
                              ...employeeForm,
                              compensation_type: val,
                              payroll_time_basis: newBasis as any,
                            });
                            setShowEffectiveDatePrompt(true);
                          }}
                          className={selectClass}
                        >
                          <option value="hourly">Hourly</option>
                          <option value="salary">Salary</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-secondary mb-1">Pay Schedule</label>
                        <select
                          value={employeeForm.pay_schedule_id}
                          onChange={(e) => {
                            setEmployeeForm({
                              ...employeeForm,
                              pay_schedule_id: e.target.value,
                            });
                            setShowEffectiveDatePrompt(true);
                          }}
                          className={selectClass}
                        >
                          <option value="">No pay schedule assigned</option>
                          {paySchedules.map((ps) => (
                            <option key={ps.id} value={ps.id}>
                              {ps.name} ({ps.frequency})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1">What determines payable time?</label>
                      <select
                        value={employeeForm.payroll_time_basis}
                        onChange={(e) => {
                          setEmployeeForm({
                            ...employeeForm,
                            payroll_time_basis: e.target.value as any,
                            requires_daily_clock: e.target.value === 'work_allocation' ? false : e.target.value === 'daily_clock' ? true : employeeForm.requires_daily_clock,
                          });
                          setShowEffectiveDatePrompt(true);
                        }}
                        className={selectClass}
                      >
                        <option value="salary">Salary</option>
                        <option value="daily_clock">Daily Clock / Hourly</option>
                        <option value="work_allocation">Job Time Only</option>
                      </select>
                      <p className="text-xs text-muted mt-1">
                        {employeeForm.payroll_time_basis === 'work_allocation' ? 'No Daily Clock. Approved Work Order time determines pay. Manual Job Time and Shop/Training Time require permission and approval.' : employeeForm.payroll_time_basis === 'salary' ? 'Salary determines pay. Recorded time is used for job costing and operational reporting.' : 'Daily Clock determines paid hours. Job Time records where that labor went.'}
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1">Time Clock Access</label>
                      <select
                        value={employeeForm.time_clock_access}
                        onChange={(e) => {
                          setEmployeeForm({
                            ...employeeForm,
                            time_clock_access: e.target.value as TimeClockAccess,
                          });
                          setShowEffectiveDatePrompt(true);
                        }}
                        className={selectClass}
                      >
                        <option value="mobile">Mobile App Only</option>
                        <option value="web">Web Only</option>
                        <option value="both">Web and Mobile App</option>
                      </select>
                      <p className="text-xs text-muted mt-1">
                        {employeeForm.time_clock_access === 'mobile'
                          ? 'Clock in/out from the mobile app only. The website Time Clock icon directs them to the app for GPS, route tracking, and breadcrumbs.'
                          : employeeForm.time_clock_access === 'web'
                          ? 'Clock in/out from the website only. No mobile app clock access.'
                          : 'Clock in/out from either the website or the mobile app. The mobile app provides better GPS and route tracking.'}
                        {' '}Role default for this user: {defaultClockAccessForRole(formData.role) === 'mobile' ? 'Mobile App Only' : 'Web and Mobile App'}.
                      </p>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-secondary mb-1">Expected Weekly Hours</label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={employeeForm.expected_weekly_hours}
                        onChange={(e) => {
                          setEmployeeForm({
                            ...employeeForm,
                            expected_weekly_hours: e.target.value,
                          });
                          setShowEffectiveDatePrompt(true);
                        }}
                        className={inputClass}
                      />
                    </div>

                    <div className="space-y-2 border-t border-subtle pt-3">
                      {[
                        {
                          key: 'requires_daily_clock',
                          label: 'Requires Daily Clock',
                          desc: 'Employee must clock in/out each work day',
                        },
                        {
                          key: 'requires_time_allocation',
                          label: 'Requires Time Allocation',
                          desc: 'Employee must allocate time to specific jobs/projects',
                        },
                        {
                          key: 'overtime_eligible',
                          label: 'Overtime Eligible',
                          desc: 'Overtime rules may apply to this employee',
                        },
                        {
                          key: 'pto_eligible',
                          label: 'PTO Eligible',
                          desc: 'PTO functionality applies',
                        },
                      ].map(({ key, label, desc }) => (
                        <label key={key} className="flex items-start gap-3 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={(employeeForm as any)[key]}
                            onChange={(e) => {
                              setEmployeeForm({
                                ...employeeForm,
                                [key]: e.target.checked,
                              });
                              setShowEffectiveDatePrompt(true);
                            }}
                            className={checkboxClass}
                          />
                          <div className="flex-1">
                            <span className="text-sm font-medium text-primary">{label}</span>
                            <p className="text-xs text-muted mt-0.5">{desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>

                    {employeeForm.requires_daily_clock && (
                      <div className="border-t border-subtle pt-3 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-sm font-medium text-secondary mb-1">Standard Start Time</label>
                            <input
                              type="time"
                              value={employeeForm.standard_start_time}
                              onChange={(e) => {
                                setEmployeeForm({
                                  ...employeeForm,
                                  standard_start_time: e.target.value,
                                });
                                setShowEffectiveDatePrompt(true);
                              }}
                              className={inputClass}
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-secondary mb-1">Standard End Time</label>
                            <input
                              type="time"
                              value={employeeForm.standard_end_time}
                              onChange={(e) => {
                                setEmployeeForm({
                                  ...employeeForm,
                                  standard_end_time: e.target.value,
                                });
                                setShowEffectiveDatePrompt(true);
                              }}
                              className={inputClass}
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-2">Work Days</label>
                          <div className="flex flex-wrap gap-2">
                            {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
                              (day) => (
                                <label key={day} className="flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={employeeForm.work_days.includes(day)}
                                    onChange={(e) => {
                                      const newDays = e.target.checked
                                        ? [...employeeForm.work_days, day]
                                        : employeeForm.work_days.filter((d) => d !== day);
                                      setEmployeeForm({
                                        ...employeeForm,
                                        work_days: newDays,
                                      });
                                      setShowEffectiveDatePrompt(true);
                                    }}
                                    className={checkboxClass}
                                  />
                                  <span className="text-xs text-primary capitalize">{day.slice(0, 3)}</span>
                                </label>
                              ),
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </fieldset>
        </form>

        {/* Footer buttons */}
        {activeTab !== 'business-card' && <div className="sticky bottom-0 z-10 border-t border-subtle bg-canvas px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {(dataLoading || dataLoadFailed) && (
            <p role="status" className="mb-3 text-sm text-muted">
              {dataLoading ? 'Loading user setup before saving…'
                : 'Saving is unavailable because setup data did not load.'}
            </p>
          )}
          <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => void leaveWorkspace()}
            className="mjv-user-control whitespace-nowrap rounded-lg border border-subtle px-3 text-sm font-medium text-primary hover:bg-surface"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="edit-user-form"
            disabled={loading || dataLoading || dataLoadFailed}
            className="mjv-user-control whitespace-nowrap rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? 'Saving...' : 'Save Changes'}
          </button>
          </div>
        </div>}
        </div>
      </div>
    </div>
  );
}

