import { formatBirthDate, parseBirthDate } from '../../utils/birthDate';
import { SalesCompensationFields, defaultSalesCompensation, validateSalesCompensation, type SalesCompensationValues } from './SalesCompensationFields';
import {
  UserNotifications,
  UserPickerEligibility,
  AdditionalUserRoles,
  UserDataCard,
  setupSections,
  notificationDefaults,
  validateSetup,
} from './UserSetup';
import { useState, useEffect, useRef } from 'react';
import { X, AtSign, Shield, Briefcase, Eye, EyeOff, UserCircle, DollarSign, Check } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { combineRolePageGrants, effectiveModuleAccess, isPermissionModule, type PermissionModule } from '../../lib/permissionCatalog';
import { UserModuleAccess } from './UserModuleAccess';
import { generateUsername } from '../../lib/username';
import { CompanyOffice } from '../../lib/types';
import { TimeClockAccess, defaultClockAccessForRole } from '../../lib/employeeTimePolicy';

interface PaySchedule {
  id: string;
  name: string;
  frequency: string;
  is_active: boolean;
}

interface Department {
  id: string;
  name: string;
  display_name: string;
  description: string;
  color: string;
  is_active: boolean;
}

export interface CreatedUserData {
  userId: string;
  email: string;
  full_name: string;
  role: string;
  classification: 'employee' | 'non_employee' | 'unreviewed';
  invitation?: { accepted: boolean; message?: string };
  departmentNames: string[];
  pending?: { message: string; pageChanges?: [string, boolean][]; section: 'profile' | 'access' | 'pay' | 'notifications' };
}

const steps = [
  { key: 'profile', label: 'Identity' },
  { key: 'access', label: 'Access' },
  { key: 'pay', label: 'Employment & Pay' },
  { key: 'review', label: 'Review & create' },
] as const;

type AddUserStep = (typeof steps)[number]['key'];
const stepFor = (section: (typeof setupSections)[number]['key']): AddUserStep =>
  section === 'profile' ? 'profile' : section === 'pay' ? 'pay' : 'access';

interface AddUserFormProps {
  onClose: () => void;
  onSuccess: (userData: CreatedUserData) => void;
}

interface Role {
  id: string;
  role_key: string;
  display_name: string;
  description: string;
}

export function AddUserForm({ onClose, onSuccess }: AddUserFormProps) {
  const [draftKey, setDraftKey] = useState('');
  const roleAccessRequest = useRef(0);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const [dataLoadFailed, setDataLoadFailed] = useState(false);
  const [dataLoading, setDataLoading] = useState(true);
  const [draftMessage, setDraftMessage] = useState('');
  function saveDraft() {
    const { password, birth_date, ...safeProfile } = formData;
    void password; void birth_date;
    if (!draftKey) return;
    sessionStorage.setItem(
      draftKey,
      JSON.stringify({
        profile: safeProfile,
        employee: employeeForm,
        salesCompensation,
        classification,
        offices: selectedOffices,
        notifications,
        pageChanges: [...pageChanges],
      }),
    );
    setDraftMessage('Draft saved for this browser session. Password and date of birth must be re-entered.');
  }
  const [activeTab, setActiveTab] = useState<AddUserStep>('profile');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState(() => notificationDefaults());
  const [roles, setRoles] = useState<Role[]>([]);
  const [offices, setOffices] = useState<CompanyOffice[]>([]);
  const [selectedOffices, setSelectedOffices] = useState<string[]>([]);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    full_name: '',
    first_name: '',
    last_name: '',
    birth_date: '',
    birthday_visible: true,
    username: '',
    role: 'sales' as 'admin' | 'finance' | 'manager' | 'sales' | 'tech' | 'service_manager',
    role_id: '' as string,
    additional_role_ids: [] as string[],
    email_leads: false,
    is_sales_rep: false,
    is_technician: false,
    can_create_proposals: true,
    can_create_purchase_orders: false,
    can_create_work_orders: false,
    can_view_prospects: true,
    can_view_all_tasks: false,
    can_view_all_messages: false,
    can_view_all_pipeline: false,
    can_edit_contact_assignments: false,
    can_edit_products: false,
    can_manage_monitoring_services: false,
    can_see_all_review_requests: false,
    can_send_lost_opportunity_reviews: true,
    can_view_lost_opportunity_submissions: false,
    notify_lost_opportunity_submissions: false,
    can_edit_contacts: true,
    has_calendar_access: true,
    proposal_visibility_scope: 'own' as 'own' | 'office' | 'company',
    employment_type: 'hourly' as 'hourly' | 'job_time' | 'salary' | 'salary_no_clock',
    standard_start_time: '08:00',
    standard_end_time: '17:00',
    travel_bonus_enabled: false,
    travel_bonus_rate: '0.50',
    travel_bonus_method: 'round_trip' as 'round_trip' | 'one_way',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [paySchedules, setPaySchedules] = useState<PaySchedule[]>([]);
  const [classification, setClassification] = useState<'employee' | 'non_employee' | ''>('');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [pages, setPages] = useState<{ roleSet: string; modules: PermissionModule[]; grants: Map<string, boolean> }>();
  const [pageChanges, setPageChanges] = useState(new Map<string, boolean | null>());
  const [salesCompensation, setSalesCompensation] = useState<SalesCompensationValues>(defaultSalesCompensation);
  const [employeeForm, setEmployeeForm] = useState({
    hire_date: new Date().toISOString().split('T')[0],
    employment_status: 'active' as 'active' | 'inactive' | 'terminated',
    termination_date: '',
    employee_number: '',
    compensation_type: 'hourly' as 'salary' | 'hourly',
    requires_daily_clock: true,
    requires_time_allocation: false,
    payroll_time_basis: 'daily_clock' as 'salary' | 'daily_clock' | 'work_allocation',
    time_clock_access: defaultClockAccessForRole(formData.role) as TimeClockAccess,
    expected_weekly_hours: '40',
    standard_start_time: '08:00',
    standard_end_time: '17:00',
    work_days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as string[],
    overtime_eligible: false,
    pto_eligible: false,
    pay_schedule_id: '' as string,
  });

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user) return;
      const key = 'mjv-new-user-draft:' + data.user.id;
      setDraftKey(key);
      const draft = sessionStorage.getItem(key);
      if (draft) {
        try {
          const d = JSON.parse(draft);
          setFormData((prev) => ({ ...prev, ...d.profile, password: '', birth_date: '' }));
          setEmployeeForm((prev) => ({ ...prev, ...d.employee }));
          if (d.salesCompensation) setSalesCompensation(d.salesCompensation);
          setClassification(d.classification || '');
          setSelectedOffices(d.offices || []);
          setNotifications(notificationDefaults(d.notifications));
          const savedPageChanges: unknown = d.pageChanges;
          if (Array.isArray(savedPageChanges)) {
            setPageChanges(new Map(savedPageChanges.filter((entry: unknown): entry is [string, boolean] =>
              Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean',
            )));
          }
          setDraftMessage('Saved draft restored. Complete required fields and re-enter the password.');
        } catch {
          sessionStorage.removeItem(key);
        }
      }
    });
    Promise.all([loadRoles(), loadOffices(), loadPaySchedules(), loadDepartments()]).finally(() =>
      setDataLoading(false),
    );
  }, []);

  useEffect(() => {
    void loadRoleDeptAccess(formData.role_id, formData.additional_role_ids);
  }, [formData.role_id, formData.additional_role_ids]);

  async function loadRoles() {
    try {
      const { data, error } = await supabase.from('roles').select('*').eq('is_active', true).order('role_key');

      if (error) throw error;
      setRoles(data || []);
      if (data && data.length > 0) {
        const salesRole = data.find((r) => r.role_key === 'sales');
        if (salesRole) {
          setFormData((prev) => ({
            ...prev,
            role_id: prev.role_id || (String(prev.role) === 'no_role' ? '' : salesRole.id),
          }));
        }
      }
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form.');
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
      setError('Unable to load user setup data. Close and reopen this form.');
      console.error('Error loading offices:', error);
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
      setError('Unable to load user setup data. Close and reopen this form.');
      console.error('Error loading pay schedules:', error);
    }
  }

  async function loadDepartments() {
    try {
      const { data, error } = await supabase.from('departments').select('*').eq('is_active', true).order('sort_order');
      if (error) throw error;
      setDepartments(data || []);
    } catch (error) {
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form.');
      console.error('Error loading departments:', error);
    }
  }

  async function loadRoleDeptAccess(roleId: string, additionalRoles: string[]) {
    const request = ++roleAccessRequest.current;
    try {
      const [modulesResult, grantsResult] = await Promise.all([
        supabase.from('department_modules').select('*').eq('is_active', true),
        !roleId ? Promise.resolve({ data: [], error: null }) : additionalRoles.length
          ? supabase.from('role_module_access').select('module_id, has_access, roles!inner(is_active)').in('role_id', [roleId, ...additionalRoles]).eq('roles.is_active', true)
          : supabase.from('role_module_access').select('module_id, has_access').eq('role_id', roleId),
      ]);
      if (request !== roleAccessRequest.current) return;
      if (modulesResult.error) throw modulesResult.error;
      if (grantsResult.error) throw grantsResult.error;
      const modules = (modulesResult.data || []).filter(isPermissionModule);
      const grants = combineRolePageGrants(grantsResult.data || []);
      setPages({ roleSet: [roleId, ...additionalRoles].join(','), modules, grants });
    } catch (error) {
      if (request !== roleAccessRequest.current) return;
      setDataLoadFailed(true);
      setError('Unable to load user setup data. Close and reopen this form.');
      console.error('Error loading role page access:', error);
    }
  }

  const activeDepartmentIds = new Set(departments.map(department => department.id));
  const availablePages = pages?.roleSet === [formData.role_id, ...formData.additional_role_ids].join(',')
    ? pages.modules.filter(module => activeDepartmentIds.has(module.department_id))
    : [];
  const effectivePageChanges = new Map(availablePages.flatMap(module => {
    const value = pageChanges.get(module.module_key);
    return value == null ? [] : [[module.id, value] as const];
  }));

  function getEffectivePageAccess(key: string): boolean {
    if (key === 'my_time_off' && classification !== 'employee') return false;
    return effectiveModuleAccess(key, availablePages, pages?.grants || new Map(), effectivePageChanges, formData.role);
  }

  function getEffectiveDeptAccess(deptId: string): boolean {
    return availablePages.some(module => module.department_id === deptId && getEffectivePageAccess(module.module_key));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (dataLoading) return;
    if (dataLoadFailed) {
      setError('Setup data did not load. Close and reopen this form before creating a user.');
      return;
    }
    const problem = setupIssues[0];
    if (activeTab !== 'review') return;
    if (problem) {
      setError(problem.message);
      selectStep(problem.step);
      return;
    }
    if (createdId) return;
    setLoading(true);
    setError(null);

    if (!classification) {
      setError('Please select an employment classification (Employee or Non-Employee).');
      setLoading(false);
      return;
    }

    const hasDeptAccess = departments.some((d) => getEffectiveDeptAccess(d.id));
    if (!hasDeptAccess && String(formData.role) !== 'no_role') {
      setError('At least one department must be enabled.');
      setLoading(false);
      return;
    }

    const parsedBirthDate = parseBirthDate(formData.birth_date);
    if (classification === 'employee' && !parsedBirthDate) {
      setError('Employees must have a valid date of birth (MM/DD/YYYY).');
      setLoading(false);
      return;
    }
    if (formData.birth_date && !parsedBirthDate) {
      setError('Enter a valid date of birth (MM/DD/YYYY).');
      setLoading(false);
      return;
    }
    let createdUser: CreatedUserData | undefined;
    const pendingPages = new Map([...pageChanges].filter((entry): entry is [string, boolean] =>
      typeof entry[1] === 'boolean' && (entry[0] !== 'my_time_off' || classification === 'employee') && formData.role !== 'admin',
    ));
    let pendingSection: NonNullable<CreatedUserData['pending']>['section'] = 'notifications';
    try {
      // Check if username is already taken
      if (formData.username) {
        const { data: existingProfile } = await supabase
          .from('profiles')
          .select('username')
          .eq('username', formData.username)
          .maybeSingle();

        if (existingProfile) {
          setError(`Username "@${formData.username}" is already taken. Please choose a different username.`);
          setLoading(false);
          return;
        }
      }

      const username = formData.username || generateUsername(formData.full_name);

      // Use edge function to create user without logging in
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-user`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session?.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: formData.email,
          password: formData.password,
          full_name: formData.full_name,
          first_name: formData.first_name || null,
          last_name: formData.last_name || null,
          username: username,
          role: formData.role,
          role_id: formData.role_id || null,
          additional_role_ids: formData.additional_role_ids,
          email_leads: formData.email_leads,
          is_sales_rep: formData.is_sales_rep,
          is_technician: formData.is_technician,
          can_view_prospects: formData.can_view_prospects,
          can_create_proposals: formData.can_create_proposals,
          can_create_work_orders: formData.can_create_work_orders,
          can_create_purchase_orders: formData.can_create_purchase_orders,
          can_view_all_tasks: formData.can_view_all_tasks,
          can_view_all_messages: formData.can_view_all_messages,
          can_view_all_pipeline: formData.can_view_all_pipeline,
          can_edit_contact_assignments: formData.can_edit_contact_assignments,
          can_edit_products: formData.can_edit_products,
          can_manage_monitoring_services: formData.can_manage_monitoring_services,
          can_see_all_review_requests: formData.can_see_all_review_requests,
          can_send_lost_opportunity_reviews: formData.can_send_lost_opportunity_reviews,
          can_view_lost_opportunity_submissions: formData.can_view_lost_opportunity_submissions,
          notify_lost_opportunity_submissions: formData.notify_lost_opportunity_submissions,
          can_edit_contacts: formData.can_edit_contacts,
          has_calendar_access: formData.has_calendar_access,
          proposal_visibility_scope: formData.proposal_visibility_scope,
          employment_type: formData.employment_type,
          standard_start_time: formData.standard_start_time,
          standard_end_time: formData.standard_end_time,
          travel_bonus_enabled: formData.travel_bonus_enabled,
          travel_bonus_rate: parseFloat(formData.travel_bonus_rate),
          travel_bonus_method: formData.travel_bonus_method,
          office_ids: selectedOffices,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        console.error('Server response error:', result);
        console.error('Status code:', response.status);
        const errorMsg = result.error || result.message || 'Failed to create user';
        throw new Error(errorMsg);
      }

      const newUserId = result.user?.id || result.userId;
      if (!newUserId) {
        throw new Error('User created but no user ID returned');
      }

      setCreatedId(newUserId);
      createdUser = {
        userId: newUserId,
        email: formData.email,
        full_name: formData.full_name,
        role: formData.role,
        classification: classification as CreatedUserData['classification'],
        departmentNames: departments.filter(d => getEffectiveDeptAccess(d.id)).map(d => d.display_name),
      };
      const { error: notificationError } = await supabase
        .from('profiles')
        .update({
          ...notifications,
          birthday_visible: formData.birthday_visible,
          email_leads: formData.email_leads,
          notify_lost_opportunity_submissions: formData.notify_lost_opportunity_submissions,
          can_create_proposals: formData.can_create_proposals,
          can_create_purchase_orders: formData.can_create_purchase_orders,
          can_create_work_orders: formData.can_create_work_orders,
        })
        .eq('id', newUserId);
      if (notificationError) throw notificationError;
      pendingSection = 'profile';
      const { error: birthDateError } = await supabase.rpc('set_employee_birth_date', { p_user_id: newUserId, p_birth_date: parsedBirthDate });
      if (birthDateError) throw new Error(`Birthday could not be saved: ${birthDateError.message}`);
      const {
        data: { user: currentUser },
      } = await supabase.auth.getUser();

      pendingSection = 'pay';
      if (classification === 'employee') {
        const { error: rpcError } = await supabase.rpc('classify_as_employee', {
          p_user_id: newUserId,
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
          p_reviewed_by: currentUser?.id,
        });
        if (rpcError) {
          console.error('Employee creation error:', rpcError);
          throw new Error(`Employee setup failed: ${rpcError.message}`);
        }
      } else if (classification === 'non_employee') {
        const { error: rpcError } = await supabase.rpc('classify_as_non_employee', {
          p_user_id: newUserId,
          p_reviewed_by: currentUser?.id,
        });
        if (rpcError) {
          console.error('Non-employee classification error:', rpcError);
          throw new Error(`Classification failed: ${rpcError.message}`);
        }
      }

      if (classification === 'employee' && salesCompensation.arrangement !== 'none') {
        const { data: employee, error: employeeError } = await supabase.from('employees')
          .select('id, organization_id').eq('user_id', newUserId).single();
        if (employeeError || !employee) throw new Error('Employee setup must finish before sales compensation can be saved.');
        const { error: compensationError } = await supabase.rpc('save_sales_compensation_arrangement', {
          p_employee_id: employee.id,
          p_arrangement_type: salesCompensation.arrangement,
          p_base_amount_cents: salesCompensation.arrangement === 'base_plus_commission' ? Math.round(Number(salesCompensation.baseAmount) * 100) : 0,
          p_base_frequency: salesCompensation.arrangement === 'base_plus_commission' ? salesCompensation.baseFrequency : null,
        });
        if (compensationError) throw new Error('Sales compensation setup failed: ' + compensationError.message);
      }

      pendingSection = 'access';
      if (formData.role !== 'admin') {
        for (const value of [false, true]) {
          const keys = [...pendingPages].filter(([, change]) => change === value).map(([key]) => key);
          if (!keys.length) continue;
          const { error: pageError } = await supabase.rpc('set_user_page_permissions', {
            p_user_id: newUserId, p_module_keys: keys, p_has_access: value,
          });
          if (pageError) throw new Error(`Page permissions could not be saved: ${pageError.message}`);
          for (const key of keys) pendingPages.delete(key);
        }
      }

      sessionStorage.removeItem(draftKey);
      onSuccess(createdUser);
    } catch (err: any) {
      const message = err.message || 'User setup failed.';
      if (createdUser) {
        sessionStorage.removeItem(draftKey);
        onSuccess({ ...createdUser, pending: { message, section: pendingSection, pageChanges: [...pendingPages] } });
      } else {
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  }

  const { password: provisioningPassword, ...reviewProfile } = formData;
  const setupIssues = setupSections.flatMap(({ key }) => {
    const problem = validateSetup(key, formData, classification, employeeForm, departments.some(d => getEffectiveDeptAccess(d.id)));
    if (!problem) return [];
    const step = key === 'access' && formData.password.length >= 6 && formData.role_id ? 'pay' : stepFor(key);
    return [{ step, message: problem }];
  });
  if (provisioningPassword.length < 6) setupIssues.unshift({ step: 'profile', message: 'Enter a password with at least six characters.' });
  if ((classification === 'employee' || formData.birth_date) && !parseBirthDate(formData.birth_date)) {
    setupIssues.push({ step: 'profile', message: 'Enter a valid date of birth.' });
  }
  const salesIssue = validateSalesCompensation(salesCompensation);
  if (salesIssue) setupIssues.push({ step: 'pay', message: salesIssue });
  if (classification !== 'employee' && salesCompensation.arrangement !== 'none') {
    setupIssues.push({ step: 'pay', message: 'Sales compensation requires an employee.' });
  }

  const stepIndex = steps.findIndex(step => step.key === activeTab);
  function selectStep(step: AddUserStep) {
    setActiveTab(step);
    editorScrollRef.current?.scrollTo({ top: 0 });
  }

  return (
    <div ref={editorScrollRef} className="mjv-user-workspace fixed inset-0 z-50 overflow-y-auto bg-canvas text-primary">
      <div className="mx-auto min-h-screen w-full max-w-6xl bg-canvas shadow-2xl sm:min-h-screen sm:border-x sm:border-subtle">
        <div className="flex items-center justify-between p-4 sm:p-6 border-b border-purple-500/30 flex-shrink-0">
          <h2 className="text-xl sm:text-2xl font-bold text-primary">Add User</h2>
          <button
            type="button"
            disabled={loading}
            aria-label="Close Add User"
            onClick={onClose}
            className="p-2 text-muted hover:text-primary hover:bg-surface rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav aria-label="Add user steps" className="grid grid-cols-2 gap-2 border-b border-subtle p-4 sm:grid-cols-4 sm:px-6">
          {steps.map(step => <button type="button" key={step.key} aria-current={step.key === activeTab ? 'step' : undefined}
            onClick={() => selectStep(step.key)} className={`mjv-user-control rounded-lg px-3 text-left text-sm font-medium ${step.key === activeTab ? 'bg-surface ring-1 ring-inset ring-blue-500' : ''}`}>
            {step.label}
          </button>)}
        </nav>
        <form
          noValidate
          onSubmit={handleSubmit}
          className="p-4 sm:p-6 space-y-4"
        >
          {error && (
            <div className="p-3 bg-red-500/20 border border-red-500/50 rounded-lg text-red-300 text-sm">{error}</div>
          )}
          {activeTab === 'profile' && (
            <div className="space-y-5">
              <div>
                <label className="block text-sm font-medium text-secondary mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                  placeholder="John Doe"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1">First Name</label>
                  <input
                    type="text"
                    value={formData.first_name}
                    onChange={(e) => setFormData({ ...formData, first_name: e.target.value })}
                    className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    placeholder="John"
                  />
                  <p className="text-xs text-gray-500 mt-1">Optional - for QuickBooks payroll</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-secondary mb-1">Last Name</label>
                  <input
                    type="text"
                    value={formData.last_name}
                    onChange={(e) => setFormData({ ...formData, last_name: e.target.value })}
                    className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    placeholder="Doe"
                  />
                  <p className="text-xs text-gray-500 mt-1">Optional - for QuickBooks payroll</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  <p className="text-xs text-gray-500 mt-1">Required for employees. Birth year is never shown in greetings.</p>
                </div>
                <label className="flex items-center gap-2 text-sm text-secondary">
                  <input type="checkbox" checked={formData.birthday_visible}
                    onChange={(e) => setFormData({ ...formData, birthday_visible: e.target.checked })} />
                  Show birthday in Company Messages
                </label>
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1">Username (@ mention name)</label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                    <AtSign className="w-4 h-4 text-gray-500" />
                  </div>
                  <input
                    type="text"
                    value={formData.username}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        username: e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''),
                      })
                    }
                    className="w-full pl-10 pr-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    placeholder={formData.full_name ? generateUsername(formData.full_name) : 'johndoe'}
                  />
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Leave blank to auto-generate from name. Lowercase letters and numbers only.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                  placeholder="john@example.com"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-secondary mb-1" htmlFor="new-user-password">Password *</label>
                <div className="relative">
                  <input
                    id="new-user-password"
                    autoComplete="new-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    className="w-full px-4 py-2 pr-10 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    placeholder="Minimum 6 characters"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted hover:text-primary"
                  >
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                  </button>
                </div>
              </div>
            </div>
          )}
          {activeTab === 'access' && (
            <div className="space-y-5">
              <div>
                <label className="block text-sm font-medium text-secondary mb-1">Roles</label>
                <select
                  aria-label="Primary role"
                  value={formData.role_id}
                  onChange={(e) => {
                    const selectedRole = roles.find((r) => r.id === e.target.value);
                    const roleKey = (selectedRole?.role_key as any) || 'no_role';
                    // Auto-set can_view_prospects for sales, admin, and manager roles
                    const canViewProspects = ['sales', 'admin', 'manager'].includes(roleKey);
                    setFormData({
                      ...formData,
                      role_id: e.target.value,
                        additional_role_ids: e.target.value ? formData.additional_role_ids.filter(id => id !== e.target.value) : [],
                      role: roleKey,
                      can_create_proposals: ['admin', 'manager', 'sales'].includes(roleKey),
                      can_create_work_orders: ['admin', 'manager'].includes(roleKey),
                      can_edit_products: ['admin', 'manager', 'finance'].includes(roleKey),
                      can_manage_monitoring_services: roleKey === 'admin',
                      can_view_all_tasks: ['admin', 'manager', 'service_manager'].includes(roleKey),
                      can_view_all_pipeline: ['admin', 'manager'].includes(roleKey),
                      proposal_visibility_scope: ['admin', 'manager'].includes(roleKey) ? 'company' : 'own',
                      can_send_lost_opportunity_reviews: [
                        'sales',
                        'sales_v2',
                        'sales_manager',
                        'admin',
                        'manager',
                      ].includes(roleKey),
                      can_view_lost_opportunity_submissions: roleKey === 'admin',
                      can_create_purchase_orders: ['admin', 'manager', 'finance'].includes(roleKey),
                      can_view_prospects: canViewProspects,
                      ...(roleKey === 'no_role' ? { can_edit_contacts: false, has_calendar_access: false, is_sales_rep: false, is_technician: false } : {}),
                    });
                    setEmployeeForm((prev) => ({
                      ...prev,
                      time_clock_access: prev.time_clock_access || defaultClockAccessForRole(roleKey),
                    }));
                  }}
                  className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                >
                  <option value="">No role — individual access</option>
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.display_name}
                    </option>
                  ))}
                </select>
                  {formData.role_id && <AdditionalUserRoles roles={roles} primaryRoleId={formData.role_id} value={formData.additional_role_ids}
                    onChange={additional_role_ids => setFormData(previous => ({ ...previous, additional_role_ids }))} />}

                {formData.role_id && roles.length > 0 && (
                  <p className="text-xs text-muted mt-1">
                    {roles.find((r) => r.id === formData.role_id)?.description}
                  </p>
                )}
              </div>
            </div>
          )}
          {activeTab === 'access' && (
            <div className="space-y-5">
              {(['can_create_proposals', 'can_create_purchase_orders', 'can_create_work_orders'] as const).map(
                (key) => (
                  <label key={key} className="flex gap-3 text-primary">
                    <input
                      type="checkbox"
                      checked={formData[key]}
                      onChange={(e) => setFormData({ ...formData, [key]: e.target.checked })}
                    />
                    {key==='can_create_purchase_orders'?'Manage Purchasing (requests, quotes, POs and receiving)':key.replace(/_/g, ' ')}
                  </label>
                ),
              )}
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_view_prospects}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_view_prospects: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can View Prospects</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Access to prospect contacts and competitor tracking. Default: ON for sales/admin/manager roles.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_view_all_tasks}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_view_all_tasks: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can View All Tasks</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to see all company tasks (if disabled, user can only see their own tasks)
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_view_all_messages}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_view_all_messages: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <span className="text-sm font-medium text-primary">View All Company Conversations</span>
                  <p className="text-xs text-muted mt-1">
                    For executive oversight, including customers and jobs not assigned to this user.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_view_all_pipeline}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_view_all_pipeline: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can View All Pipeline</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to see company-wide pipeline data (contacts, connections, leads, fishbowl). Business
                    Development Managers need this.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_edit_contact_assignments}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_edit_contact_assignments: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can Edit Contact Assignments</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to reassign contacts to different sales reps. Useful for sales managers and team leads.
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_edit_products}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_edit_products: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can Edit Products</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to add, edit, and delete products in the catalog (unchecked = view only)
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_edit_contacts}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_edit_contacts: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can Edit Contacts</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to add, edit, and delete contacts (unchecked = view only)
                  </p>
                </div>
              </label>
              {(['can_send_lost_opportunity_reviews', 'can_view_lost_opportunity_submissions'] as const).map((key) => (
                <label key={key} className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData[key]}
                    onChange={(e) => setFormData({ ...formData, [key]: e.target.checked })}
                  />
                  <span className="text-primary">
                    {key === 'can_send_lost_opportunity_reviews'
                      ? 'Can Send Lost Opportunity Reviews'
                      : 'Can View Lost Opportunity Responses'}
                  </span>
                </label>
              ))}
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.can_see_all_review_requests}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      can_see_all_review_requests: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Can See All Review Requests</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to see all company review requests (unchecked = only see their own)
                  </p>
                </div>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.has_calendar_access}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      has_calendar_access: e.target.checked,
                    })
                  }
                  className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-cyan-400" />
                    <span className="text-sm font-medium text-primary">Has Calendar Access</span>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    Allow user to access their personal calendar for scheduling and reminders (enabled by default)
                  </p>
                </div>
              </label>
              <div className="bg-surface border border-cyan-500/30 rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <Briefcase className="w-5 h-5 text-cyan-400 mt-2" />
                  <div className="flex-1">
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
                      <span className="font-medium">Only My Proposals:</span> User sees only proposals they created
                      <br />
                      <span className="font-medium">My Office:</span> User sees all proposals from their assigned
                      office(s)
                      <br />
                      <span className="font-medium">All Company:</span> User sees all proposals company-wide
                    </p>
                  </div>
                </div>
              </div>
              <div className="bg-surface border border-cyan-500/30 rounded-lg p-4">
                <h4 className="text-sm font-medium text-primary mb-2">Flow Message Visibility</h4>
                <p className="text-xs text-muted">
                  Direct messages are visible to their participants. Department messages are visible
                  to users with access to that department. Company messages are visible to users
                  with Flow access. Customer conversations follow their assigned access.
                </p>
              </div>
              <UserModuleAccess inline userName={formData.full_name} userRoleId={formData.role_id || null} additionalRoles={formData.additional_role_ids.map(id => ({ id, name: roles.find(role => role.id === id)?.display_name || 'Unavailable role' }))}
                previewRole={formData.role} roleName={roles.find(role => role.id === formData.role_id)?.display_name}
                previewClassification={classification} stagedChanges={pageChanges} onStage={(keys, value) => {
                  setPageChanges(previous => {
                    const next = new Map(previous);
                    for (const key of keys) {
                      if (value === null) next.delete(key);
                      else next.set(key, value);
                    }
                    return next;
                  });
                }} onClose={() => {}} />
            </div>
          )}
          {activeTab === 'pay' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <UserCircle className="w-4 h-4 text-blue-400" />
                <span className="text-sm font-medium text-primary">Employment Classification *</span>
              </div>
              <p className="text-xs text-muted">
                Every user must be classified as either an Employee or Non-Employee.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setClassification('employee');
                  }}
                  className={`px-4 py-3 rounded-lg border-2 transition-all text-left ${
                    classification === 'employee'
                      ? 'border-blue-500 bg-blue-500/20'
                      : 'border-subtle bg-surface/50 hover:border-subtle'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <UserCircle
                      className={`w-4 h-4 ${classification === 'employee' ? 'text-blue-400' : 'text-muted'}`}
                    />
                    <span className="text-sm font-medium text-primary">Employee</span>
                    {classification === 'employee' && <Check className="w-4 h-4 text-blue-400 ml-auto" />}
                  </div>
                  <p className="text-xs text-muted mt-1">Enable payroll, timekeeping, and pay schedule</p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setClassification('non_employee');
                  }}
                  className={`px-4 py-3 rounded-lg border-2 transition-all text-left ${
                    classification === 'non_employee'
                      ? 'border-blue-500 bg-blue-500/20'
                      : 'border-subtle bg-surface/50 hover:border-subtle'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Briefcase
                      className={`w-4 h-4 ${classification === 'non_employee' ? 'text-blue-400' : 'text-muted'}`}
                    />
                    <span className="text-sm font-medium text-primary">Non-Employee</span>
                    {classification === 'non_employee' && <Check className="w-4 h-4 text-blue-400 ml-auto" />}
                  </div>
                  <p className="text-xs text-muted mt-1">No payroll or timekeeping access</p>
                </button>
              </div>
              {classification === 'employee' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1">Hire Date *</label>
                    <input
                      type="date"
                      required
                      value={employeeForm.hire_date}
                      onChange={(e) =>
                        setEmployeeForm({
                          ...employeeForm,
                          hire_date: e.target.value,
                        })
                      }
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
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
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                      placeholder="Optional"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
          {activeTab === 'pay' && (
            <div className="space-y-5">
              {classification === 'employee' && (
                <div className="space-y-4">
                  <SalesCompensationFields value={salesCompensation} onChange={setSalesCompensation} />
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1">Compensation Type</label>
                    <select
                      value={employeeForm.compensation_type}
                      onChange={(e) => {
                        const val = e.target.value as 'salary' | 'hourly';
                        setEmployeeForm({
                          ...employeeForm,
                          compensation_type: val,
                          payroll_time_basis: (val === 'salary' ? 'salary' : 'daily_clock') as any,
                        });
                      }}
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    >
                      <option value="hourly">Hourly</option>
                      <option value="salary">Salary</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1">Payroll Time Basis</label>
                    <select
                      value={employeeForm.payroll_time_basis}
                      onChange={(e) =>
                        setEmployeeForm({
                          ...employeeForm,
                          payroll_time_basis: e.target.value as any,
                        })
                      }
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    >
                      <option value="salary">Salary (no hourly segments)</option>
                      <option value="daily_clock">Daily Clock (one segment per clock entry)</option>
                      <option value="work_allocation">Work Allocation (segments from job time)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1">Time Clock Access</label>
                    <select
                      value={employeeForm.time_clock_access}
                      onChange={(e) =>
                        setEmployeeForm({
                          ...employeeForm,
                          time_clock_access: e.target.value as TimeClockAccess,
                        })
                      }
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    >
                      <option value="mobile">Mobile App Only</option>
                      <option value="web">Web Only</option>
                      <option value="both">Web and Mobile App</option>
                    </select>
                    <p className="text-xs text-muted mt-1">
                      {employeeForm.time_clock_access === 'mobile'
                        ? 'Clock in/out from the mobile app only. The website Time Clock directs them to the app for GPS and route tracking.'
                        : employeeForm.time_clock_access === 'web'
                        ? 'Clock in/out from the website only.'
                        : 'Clock in/out from either the website or the mobile app.'}
                      {' '}Role default: {defaultClockAccessForRole(formData.role) === 'mobile' ? 'Mobile App Only' : 'Web and Mobile App'}.
                    </p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1">Pay Schedule</label>
                    <select
                      value={employeeForm.pay_schedule_id}
                      onChange={(e) =>
                        setEmployeeForm({
                          ...employeeForm,
                          pay_schedule_id: e.target.value,
                        })
                      }
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    >
                      <option value="">No pay schedule assigned</option>
                      {paySchedules.map((ps) => (
                        <option key={ps.id} value={ps.id}>
                          {ps.name} ({ps.frequency})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-secondary mb-1">Expected Weekly Hours</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={employeeForm.expected_weekly_hours}
                      onChange={(e) =>
                        setEmployeeForm({
                          ...employeeForm,
                          expected_weekly_hours: e.target.value,
                        })
                      }
                      className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    />
                  </div>
                  <div className="space-y-2 border-t border-subtle pt-3">
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={employeeForm.requires_daily_clock}
                        onChange={(e) =>
                          setEmployeeForm({
                            ...employeeForm,
                            requires_daily_clock: e.target.checked,
                          })
                        }
                        className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                      />
                      <span className="text-sm font-medium text-primary">Requires Daily Clock</span>
                    </label>
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={employeeForm.requires_time_allocation}
                        onChange={(e) =>
                          setEmployeeForm({
                            ...employeeForm,
                            requires_time_allocation: e.target.checked,
                          })
                        }
                        className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                      />
                      <span className="text-sm font-medium text-primary">Requires Time Allocation</span>
                    </label>
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={employeeForm.overtime_eligible}
                        onChange={(e) =>
                          setEmployeeForm({
                            ...employeeForm,
                            overtime_eligible: e.target.checked,
                          })
                        }
                        className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                      />
                      <span className="text-sm font-medium text-primary">Overtime Eligible</span>
                    </label>
                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={employeeForm.pto_eligible}
                        onChange={(e) =>
                          setEmployeeForm({
                            ...employeeForm,
                            pto_eligible: e.target.checked,
                          })
                        }
                        className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                      />
                      <span className="text-sm font-medium text-primary">PTO Eligible</span>
                      <p className="text-xs text-muted mt-1">Does not by itself generate payable hours</p>
                    </label>
                  </div>
                  {employeeForm.requires_daily_clock && (
                    <div className="border-t border-subtle pt-3 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Standard Start Time</label>
                          <input
                            type="time"
                            value={employeeForm.standard_start_time}
                            onChange={(e) =>
                              setEmployeeForm({
                                ...employeeForm,
                                standard_start_time: e.target.value,
                              })
                            }
                            className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-secondary mb-1">Standard End Time</label>
                          <input
                            type="time"
                            value={employeeForm.standard_end_time}
                            onChange={(e) =>
                              setEmployeeForm({
                                ...employeeForm,
                                standard_end_time: e.target.value,
                              })
                            }
                            className="w-full px-4 py-2 bg-surface border border-subtle text-primary rounded-lg focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-secondary mb-2">Work Days</label>
                        <div className="flex flex-wrap gap-2">
                          {['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => (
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
                                }}
                                className="w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                              />
                              <span className="text-xs text-primary capitalize">{day.slice(0, 3)}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="bg-surface border border-cyan-500/30 rounded-lg p-4 space-y-4">
                <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-cyan-400" />
                  Travel Bonus
                </h3>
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
                    className="mt-1 w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                  />
                  <div className="flex-1">
                    <span className="text-sm font-medium text-primary">Enable Travel Bonus</span>
                    <p className="text-xs text-muted mt-1">GPS tracking with automatic travel bonus calculation</p>
                  </div>
                </label>

                {formData.travel_bonus_enabled && (
                  <div className="grid grid-cols-2 gap-3 mt-3">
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
          )}
          {activeTab === 'access' && <>
              {offices.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-secondary mb-2">Office access</label>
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
                            if (e.target.checked) {
                              setSelectedOffices([...selectedOffices, office.id]);
                            } else {
                              setSelectedOffices(selectedOffices.filter((id) => id !== office.id));
                            }
                          }}
                          className="w-4 h-4 text-cyan-500 bg-surface border-subtle rounded focus:ring-2 focus:ring-cyan-500"
                        />
                        <span className="text-sm text-primary">{office.office_name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            <UserPickerEligibility value={formData} onChange={(key, enabled) => setFormData(previous => ({ ...previous, [key]: enabled }))} />
          </>}
          {activeTab === 'review' && (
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
          {activeTab === 'review' && setupIssues.length > 0 && (
            <ul aria-label="Required setup" className="space-y-2 rounded-lg border border-subtle bg-surface p-4 text-sm">
              {setupIssues.map(({ step, message }) => <li key={message}>
                <button type="button" className="text-left underline" onClick={() => selectStep(step)}>{message}</button>
              </li>)}
            </ul>
          )}
          {activeTab === 'review' && (
            <UserDataCard
              profile={{
                ...reviewProfile,
                ...notifications,
                email_leads: formData.email_leads,
                notify_lost_opportunity_submissions: formData.notify_lost_opportunity_submissions,
              }}
              classification={classification}
              employee={employeeForm}
              offices={offices.filter((o) => selectedOffices.includes(o.id)).map((o) => o.office_name)}
              roleName={[formData.role_id, ...formData.additional_role_ids]
                  .map(id => roles.find(role => role.id === id)?.display_name)
                  .filter(Boolean).join(', ')}
              paySchedule={paySchedules.find((p) => p.id === employeeForm.pay_schedule_id)?.name}
              access={departments.map((d) => ({
                name: d.display_name,
                enabled: getEffectiveDeptAccess(d.id),
                custom: false,
                modules: availablePages.filter(module => module.department_id === d.id).map(module => ({
                  name: module.display_name || module.module_key,
                  enabled: getEffectivePageAccess(module.module_key),
                  custom: effectivePageChanges.has(module.id),
                })),
              }))}
            />
          )}
          <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-subtle bg-canvas py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <button type="button" onClick={saveDraft} disabled={!!createdId || !draftKey} className="mjv-user-control px-3 text-sm">Save draft</button>
            <button type="button" onClick={onClose} disabled={loading} className="mjv-user-control px-3 text-sm">Cancel</button>
            {stepIndex > 0 && <button type="button" onClick={() => selectStep(steps[stepIndex - 1].key)} className="mjv-user-control px-3 text-sm">Back</button>}
            {activeTab === 'review' ? <button key="create" type="submit" disabled={loading || dataLoading || dataLoadFailed || !!createdId || !!setupIssues.length}
              className="mjv-user-control ml-auto rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
              {loading ? 'Creating…' : 'Create User'}
            </button> : <button key="continue" type="button" onClick={event => { event.preventDefault(); selectStep(steps[stepIndex + 1].key); }}
              className="mjv-user-control ml-auto rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white">Continue</button>}
            {draftMessage && <p role="status" className="w-full text-sm text-muted">{draftMessage}</p>}
          </div>
        </form>
      </div>
    </div>
  );
}

