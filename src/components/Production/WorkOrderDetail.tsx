import { notify, requestConfirmation } from '../../lib/feedback';
import { ScheduleWorkOrderModal } from './ScheduleWorkOrderModal';
import { NotesPolishButton } from '../Shared/NotesPolishButton';
import {CreateInvoiceFromWorkOrderModal} from '../Invoices/CreateInvoiceFromWorkOrderModal';
import {InvoiceDetailModal} from '../Invoices/InvoiceDetailModal';
import { WorkOrderTimeControl } from './WorkOrderTimeControl';
import {useWorkOrderOptions,workOrderOptionLabel,workOrderOptionStyle} from '../../lib/workOrderOptions';
import Flow from '../Flow/Flow';
import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { formatCurrency } from '../../lib/utils';
import { ArrowLeft, CreditCard as Edit2, Save, X, Plus, Clock, Calendar, User, Package, CheckSquare, FileText, Camera, Wrench, Award, UserPlus, Archive, ArchiveRestore, Link, Copy, History, Phone, PhoneOff, Map, MapPin, Navigation, Repeat, Trash2 } from 'lucide-react';
import ConfirmModal from '../ui/ConfirmModal';
import { useAuth } from '../../contexts/AuthContext';
import { PartRequestForm } from './PartRequestForm';
import { JobPhotoGallery } from './JobPhotoGallery';
import { JobPhotoCapture } from './JobPhotoCapture';
import { JobCompletionWizard } from './JobCompletionWizard';
import { AddPartsModal } from './AddPartsModal';
import { CreateTaskFromWorkOrderModal } from './CreateTaskFromWorkOrderModal';
import WorkOrderPunchlistChecklist from './WorkOrderPunchlistChecklist';
import { ProjectCableTracker } from '../Projects/ProjectCableTracker';
import WorkOrderTasksChecklist from './WorkOrderTasksChecklist';
import ServiceWorkOrderTaskManager from './ServiceWorkOrderTaskManager';
import VipMaintenanceChecklist from './VipMaintenanceChecklist';
import { ContactLogModal } from '../Shared/ContactLogModal';
import { ContactLogHistory } from '../Shared/ContactLogHistory';

interface WorkOrderDetailProps {
  workOrderId: string;
  onBack: () => void;
}

interface WorkOrder {
  id: string;
  work_order_number: string;
  title: string;
  description: string;
  work_order_type_id?: string | null;
  work_order_status_id?: string | null;
  type: string;
  status: string;
  priority: string;
  start_date: string;
  scheduled_date: string | null;
  scheduled_start_time: string | null;
  scheduled_end_time: string | null;
  service_location_address?: string | null;
  service_location_city?: string | null;
  service_location_state?: string | null;
  service_location_zip?: string | null;
  address?: string | null;
  target_completion_date: string;
  actual_completion_date: string | null;
  estimated_hours: number;
  actual_hours: number;
  notes: string;
  internal_notes: string;
  assigned_to: string | null;
  project_id: string | null;
  contact_id: string;
  customer_sales_rep_id: string | null;
  created_at: string;
  updated_at?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  is_billable: boolean;
  is_archived: boolean;
  work_order_group_id: string | null;
  labor_phase_id: string | null;
  is_group_work_order: boolean;
  archived_at: string | null;
  customer_contacted: boolean;
  customer_contact_confirmed_at: string | null;
  customer_contact_confirmed_by: string | null;
  project: {
    name: string;
    project_number: string;
  } | null;
  labor_phase?: {
    name: string;
    description: string | null;
  };
  technician?: {
    full_name: string;
  };
  contact?: {
    id: string;
    full_name: string;
    company_name: string;
    street_address: string | null;
    city: string | null;
    state: string | null;
    zip_code: string | null;
  };
  sales_rep?: {
    id: string;
    full_name: string;
  };
  is_recurring_parent?: boolean;
  recurrence_parent_id?: string | null;
  recurrence_rule?: Record<string, unknown> | null;
}

interface Task {
  id: string;
  title: string;
  description: string;
  status: string;
  assigned_to: string | null;
  estimated_hours: number;
  actual_hours: number;
  completed_at: string | null;
  sort_order: number;
  technician?: {
    full_name: string;
  };
}

interface Material {
  id: string;
  material_name: string;
  quantity: number;
  unit: string;
  unit_cost: number;
  total_cost: number;
  used_date: string;
  notes: string;
}

interface TimeEntry {
  id: string;
  entry_date: string;
  clock_in: string;
  clock_out: string | null;
  total_hours: number;
  break_minutes: number;
  status: string;
  notes: string;
  clock_in_latitude: number | null;
  clock_in_longitude: number | null;
  clock_in_gps_accuracy: number | null;
  clock_in_gps_capture_method: string | null;
  clock_out_latitude: number | null;
  clock_out_longitude: number | null;
  clock_out_gps_accuracy: number | null;
  clock_out_gps_capture_method: string | null;
  technician: {
    full_name: string;
  };
}

interface PartRequest {
  id: string;
  status: string;
  priority: string;
  notes: string | null;
  created_at: string;
  requested_by_profile: {
    full_name: string;
  } | null;
  product_request_items: {
    id: string;
    product_name: string;
    quantity_requested: number;
    estimated_cost: number | null;
  }[];
}

interface JobCompletion {
  id: string;
  completed_at: string;
  quality_score: number;
  customer_name: string;
  customer_signature_url: string | null;
  technician: {
    full_name: string;
  };
}

interface PartUsed {
  id: string;
  part_name: string;
  part_sku: string | null;
  quantity: number;
  unit_cost: number;
  unit_price: number;
  total_price: number;
  warranty_item: boolean;
  product_id: string | null;
}

export function WorkOrderDetail({ workOrderId, onBack }: WorkOrderDetailProps) {
  const { profile } = useAuth();
  const workOrderOptions = useWorkOrderOptions();
  const [workOrder, setWorkOrder] = useState<WorkOrder | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [partsUsed, setPartsUsed] = useState<PartUsed[]>([]);
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([]);
  const [timeNow, setTimeNow] = useState(Date.now());
  const [partRequests, setPartRequests] = useState<PartRequest[]>([]);
  const [jobPhotos, setJobPhotos] = useState<any[]>([]);
  const [jobCompletion, setJobCompletion] = useState<JobCompletion | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const validTabs = ['overview','vip','notes','tasks','materials','time','parts','photos','completion','history','flow'] as const;
  type WorkOrderTab = typeof validTabs[number];
  const requestedTab = new URLSearchParams(window.location.search).get('subtab') as WorkOrderTab | null;
  const [activeTab, setActiveTab] = useState<WorkOrderTab>(requestedTab && validTabs.includes(requestedTab) ? requestedTab : 'overview');
  const [editedWorkOrder, setEditedWorkOrder] = useState<Partial<WorkOrder>>({});
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesError, setNotesError] = useState('');
  const notesDraftRef = useRef('');
  const notesDirtyRef = useRef(false);
  const notesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showPartRequestForm, setShowPartRequestForm] = useState(false);
  const [showPhotoCapture, setShowPhotoCapture] = useState(false);
  const [photoContext, setPhotoContext] = useState<'general' | 'work_order_notes' | 'vip_sales_lead'>('general');
  const [showCompletionWizard, setShowCompletionWizard] = useState(false);
  const [showBillingReview,setShowBillingReview] = useState(false);
  const [billingInvoiceId,setBillingInvoiceId] = useState<string | null>(null);
  const [showAddPartsModal, setShowAddPartsModal] = useState(false);
  const [showCreateTaskModal, setShowCreateTaskModal] = useState(false);
  const [vipFollowUpFinding, setVipFollowUpFinding] = useState<{id?:string;description:string}|null>(null);
  const [vipRefreshKey, setVipRefreshKey] = useState(0);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [deleteEligible, setDeleteEligible] = useState(false);
  useEffect(() => {
    let active = true;
    setDeleteEligible(false);
    void (async () => {
      const { data, error } = await supabase.rpc('can_delete_unused_work_order', { p_work_order_id: workOrderId });
      if (active) setDeleteEligible(!error && data === true);
    })();
    return () => { active = false; };
  }, [workOrderId, workOrder, timeEntries, partsUsed, materials, jobPhotos, partRequests]);
  const [linkedWorkOrders, setLinkedWorkOrders] = useState<any[]>([]);
  const [availableWorkOrders, setAvailableWorkOrders] = useState<any[]>([]);
  const [technicians, setTechnicians] = useState<any[]>([]);
  const [customerHistory, setCustomerHistory] = useState<any[]>([]);
  const [auditNames, setAuditNames] = useState<Record<string, string>>({});
  const [showContactLogModal, setShowContactLogModal] = useState(false);
  const [contactLogRefreshKey, setContactLogRefreshKey] = useState(0);
  const [selectedLinkIds, setSelectedLinkIds] = useState<string[]>([]);
  const [confirmModal, setConfirmModal] = useState<{ title: string; message: string; onConfirm: () => void } | null>(null);
  const [laborPhases, setLaborPhases] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    loadWorkOrderData();
    loadTechnicians();
    loadLaborPhases();
  }, [workOrderId]);

  async function loadLaborPhases() {
    const { data } = await supabase
      .from('labor_phases')
      .select('id, name')
      .eq('is_active', true)
      .order('sort_order');
    if (data) setLaborPhases(data);
  }

  async function loadTechnicians() {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name')
        .eq('is_technician', true).eq('is_active', true)
        .order('full_name');

      if (error) throw error;
      setTechnicians(data || []);
    } catch (error) {
      console.error('Error loading technicians:', error);
    }
  }

  async function loadLinkedWorkOrders(groupId: string | null) {
    if (!groupId) {
      setLinkedWorkOrders([]);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('work_orders')
        .select(`
          id,
          work_order_number,
          title,
          status,
          assigned_to,
          technician:profiles!assigned_to(full_name)
        `)
        .eq('work_order_group_id', groupId)
        .neq('id', workOrderId)
        .order('created_at');

      if (error) throw error;
      setLinkedWorkOrders(data || []);
    } catch (error) {
      console.error('Error loading linked work orders:', error);
    }
  }

  async function loadAvailableWorkOrders() {
    if (!workOrder) return;

    try {
      const { data, error } = await supabase
        .from('work_orders')
        .select('id, work_order_number, title, status, work_order_group_id')
        .eq('contact_id', workOrder.contact_id)
        .neq('id', workOrderId)
        .is('work_order_group_id', null)
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) throw error;
      setAvailableWorkOrders(data || []);
    } catch (error) {
      console.error('Error loading available work orders:', error);
    }
  }

  async function loadCustomerHistory(contactId: string) {
    try {
      const { data, error } = await supabase
        .from('work_orders')
        .select(`
          id,
          work_order_number,
          title,
          description,
          type,
          status,
          notes,
          internal_notes,
          created_at,
          completed_at,
          technician:profiles!assigned_to(full_name),
          completion:job_completions(
            completion_notes,
            quality_score,
            completed_at
          )
        `)
        .eq('contact_id', contactId)
        .neq('id', workOrderId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (error) throw error;
      setCustomerHistory(data || []);
    } catch (error) {
      console.error('Error loading customer history:', error);
    }
  }

  async function loadWorkOrderData() {
    try {
      const {data: source, error: sourceError} = await supabase.from('work_orders').select('id,work_order_group_id').eq('id',workOrderId).single();
      if(sourceError) throw sourceError;
      let visitIds = [workOrderId];
      if(source.work_order_group_id) {
        const {data: linked,error} = await supabase.from('work_orders').select('id').eq('work_order_group_id',source.work_order_group_id);
        if(error) throw error;
        visitIds = (linked || []).map(w=>w.id);
      }
      const [woResult, tasksResult, materialsResult, partsUsedResult, timeResult, partsResult, photosResult, completionResult] = await Promise.all([
        supabase
          .from('work_orders')
          .select(`
            *,
            project:projects(name, project_number),
            labor_phase:labor_phases(name, description),
            technician:profiles!assigned_to(full_name),
            contact:contacts(id, full_name, company_name, street_address, city, state, zip_code),
            sales_rep:profiles!customer_sales_rep_id(id, full_name)
          `)
          .eq('id', workOrderId)
          .single(),
        supabase
          .from('work_order_tasks')
          .select('*, technician:profiles!assigned_to(full_name)')
          .eq('work_order_id', workOrderId)
          .order('sort_order'),
        supabase
          .from('work_order_materials')
          .select('*')
          .eq('work_order_id', workOrderId)
          .order('used_date', { ascending: false }),
        supabase
          .from('service_parts_used')
          .select('*')
          .in('work_order_id', visitIds)
          .order('created_at', { ascending: false }),
        supabase
          .from('time_entries')
          .select(`
            *,
            clock_in_latitude,
            clock_in_longitude,
            clock_in_gps_accuracy,
            clock_in_gps_capture_method,
            clock_out_latitude,
            clock_out_longitude,
            clock_out_gps_accuracy,
            clock_out_gps_capture_method,
            technician:profiles!technician_id(full_name)
          `)
          .in('work_order_id', visitIds)
          .order('entry_date', { ascending: false }),
        supabase
          .from('product_requests')
          .select(`
            id,
            status,
            priority,
            notes,
            created_at,
            requested_by_profile:profiles!product_requests_requested_by_fkey(full_name),
            product_request_items(id, product_name, quantity_requested, estimated_cost)
          `)
          .eq('work_order_id', workOrderId)
          .order('created_at', { ascending: false }).overrideTypes<PartRequest[], { merge: false }>(),
        supabase
          .from('job_photos')
          .select('*')
          .eq('work_order_id', workOrderId)
          .order('captured_at', { ascending: false }),
        supabase
          .from('job_completions')
          .select('*, technician:profiles!technician_id(full_name)')
          .eq('work_order_id', workOrderId)
          .maybeSingle()
      ]);

      if (woResult.error) throw woResult.error;
      if (woResult.data) {
        setWorkOrder(woResult.data);
        // Resolve available creator/editor names without inventing a historical actor.
        const actorIds = [...new Set([woResult.data.created_by, woResult.data.updated_by].filter((id): id is string => Boolean(id)))];
        if (actorIds.length) {
          void supabase.from('profiles').select('id, full_name').in('id', actorIds).then(({ data }) => {
            if (data) setAuditNames(Object.fromEntries(data.map(actor => [actor.id, actor.full_name || 'Unknown user'])));
          });
        } else {
          setAuditNames({});
        }
        loadLinkedWorkOrders(woResult.data?.work_order_group_id || null);
        loadCustomerHistory(woResult.data.contact_id);
        setEditedWorkOrder(woResult.data);
        if (!notesDirtyRef.current) {
          const loadedNotes = woResult.data.notes || '';
          setNotesDraft(loadedNotes);
          notesDraftRef.current = loadedNotes;
        }
      }

      setTasks(tasksResult.data || []);
      setMaterials(materialsResult.data || []);
      if(partsUsedResult.error) throw partsUsedResult.error;
      if(timeResult.error) throw timeResult.error;
      setPartsUsed(partsUsedResult.data || []);
      setTimeEntries(timeResult.data || []);
      setPartRequests(partsResult.data || []);
      setJobPhotos(photosResult.data || []);
      setJobCompletion(completionResult.data);
    } catch (error) {
      console.error('Error loading work order:', error);
    } finally {
      setLoading(false);
    }
  }


  // Keep the whole crew's time visible without reloading notes or the work-order editor.
  useEffect(() => {
    if (!workOrder) return;
    let disposed = false;
    let requestId = 0;
    const refresh = async () => {
      const current = ++requestId;
      let ids = [workOrderId];
      if (workOrder.work_order_group_id) {
        const { data: visits, error: visitsError } = await supabase.from('work_orders')
          .select('id').eq('work_order_group_id', workOrder.work_order_group_id);
        if (visitsError) {
          console.error('Could not resolve linked work-order time:', visitsError);
          return;
        }
        ids = [...new Set([workOrderId, ...(visits || []).map(visit => visit.id)])];
      }
      if (disposed || current !== requestId) return;
      const { data, error } = await supabase.from('time_entries')
        .select('*, technician:profiles!technician_id(full_name)')
        .in('work_order_id', ids)
        .order('entry_date', { ascending: false });
      if (!disposed && current === requestId && !error) setTimeEntries(data || []);
      if (error) console.error('Could not refresh work-order time:', error);
    };
    const tick = window.setInterval(() => setTimeNow(Date.now()), 1000);
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 15000);
    const channel = supabase.channel(`work-order-team-time-${workOrderId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'time_entries' }, payload => {
        const changed = (payload.new || payload.old) as { work_order_id?: string };
        // A visit can be linked or unlinked while this screen is open; re-check group membership.
        if (!changed.work_order_id || changed.work_order_id === workOrderId || workOrder.work_order_group_id) void refresh();
      }).subscribe();
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        setTimeNow(Date.now());
        void refresh();
      }
    };
    const onOnline = () => void refresh();
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    void refresh();
    return () => {
      disposed = true; window.clearInterval(tick); window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      void supabase.removeChannel(channel);
    };
  }, [workOrderId, workOrder?.work_order_group_id]);

  async function saveNotesDraft() {
    if (!notesDirtyRef.current) return;
    const value = notesDraftRef.current;
    setNotesSaving(true);
    setNotesError('');
    const { error } = await supabase.from('work_orders').update({ notes: value, updated_at: new Date().toISOString() }).eq('id', workOrderId);
    setNotesSaving(false);
    if (error) { setNotesError(error.message); return; }
    notesDirtyRef.current = false;
    setWorkOrder(current => current ? { ...current, notes: value } : current);
    setEditedWorkOrder(current => ({ ...current, notes: value }));
  }

  function changeNotesDraft(value: string) {
    setNotesDraft(value);
    notesDraftRef.current = value;
    notesDirtyRef.current = true;
    setNotesError('');
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
    notesTimerRef.current = setTimeout(() => { void saveNotesDraft(); }, 500);
  }

  useEffect(() => () => {
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
    if (notesDirtyRef.current) void saveNotesDraft();
  }, [workOrderId]);

  async function handleSave() {
    if (!workOrder) return;

    try {
      const { error } = await supabase
        .from('work_orders')
        .update({
          title: editedWorkOrder.title,
          description: editedWorkOrder.description,
          status: editedWorkOrder.status,
          work_order_status_id: editedWorkOrder.work_order_status_id,
          priority: editedWorkOrder.priority,
          assigned_to: editedWorkOrder.assigned_to,
          start_date: editedWorkOrder.start_date,
          target_completion_date: editedWorkOrder.target_completion_date,
          actual_completion_date: editedWorkOrder.actual_completion_date,
          estimated_hours: editedWorkOrder.estimated_hours,
          notes: editedWorkOrder.notes,
          internal_notes: editedWorkOrder.internal_notes,
          labor_phase_id: editedWorkOrder.labor_phase_id !== undefined ? editedWorkOrder.labor_phase_id : workOrder.labor_phase_id,
          updated_at: new Date().toISOString()
        })
        .eq('id', workOrderId);

      if (error) throw error;

      setEditing(false);
      loadWorkOrderData();
    } catch (error) {
      console.error('Error updating work order:', error);
    }
  }


  async function handleDelete() {
    setConfirmModal({
      title: 'Delete Work Order',
      message: 'Permanently delete this unused work order? Work orders with activity or billing history cannot be deleted.',
      onConfirm: async () => {
        const { error } = await supabase.rpc('remove_work_order_from_schedule', { p_work_order_id: workOrderId });
        if (error) { notify(error.message, { theme: 'blue', tone: 'error' }); return; }
        notify('Work order deleted.', { theme: 'blue', tone: 'success' });
        onBack();
      }
    });
  }

  async function handleArchive() {
    if (!profile || !workOrder) return;

    const confirmMessage = workOrder.is_archived
      ? 'Unarchive this work order? It will appear in active queues again.'
      : 'Archive this work order? This marks the work as complete and billed. You can still view it by showing archived items.';

    setConfirmModal({
      title: workOrder.is_archived ? 'Unarchive Work Order' : 'Archive Work Order',
      message: confirmMessage,
      onConfirm: async () => {
        try {
          if (workOrder.is_archived) {
            const { error } = await supabase.rpc('unarchive_work_order', {
              p_work_order_id: workOrderId
            });
            if (error) throw error;
          } else {
            const { error } = await supabase.rpc('archive_work_order', {
              p_work_order_id: workOrderId,
              p_user_id: profile.id
            });
            if (error) throw error;
          }

          loadWorkOrderData();
          notify(workOrder.is_archived ? 'Work order unarchived successfully!' : 'Work order archived successfully!', { theme: 'blue', tone: 'success' });
        } catch (error) {
          console.error('Error archiving work order:', error);
          notify('Failed to archive work order. Please try again.', { theme: 'blue', tone: 'error' });
        }
      }
    });
  }

  async function handleLinkWorkOrders() {
    if (selectedLinkIds.length === 0) {
      notify('Please select at least one work order to link', { theme: 'blue', tone: 'warning' });
      return;
    }

    try {
      const allIds = [workOrderId, ...selectedLinkIds];
      const { error } = await supabase.rpc('link_work_orders', {
        p_work_order_ids: allIds
      });

      if (error) throw error;

      setShowLinkModal(false);
      setSelectedLinkIds([]);
      loadWorkOrderData();
      notify(`Successfully linked ${allIds.length} work orders together!`, { theme: 'blue', tone: 'success' });
    } catch (error) {
      console.error('Error linking work orders:', error);
      notify('Failed to link work orders. Please try again.', { theme: 'blue', tone: 'error' });
    }
  }

  async function handleUnlinkWorkOrder() {
    setConfirmModal({
      title: 'Remove from Group',
      message: 'Remove this work order from its group? This will not affect the other linked work orders.',
      onConfirm: async () => {
        try {
          const { error } = await supabase.rpc('unlink_work_order', {
            p_work_order_id: workOrderId
          });

          if (error) throw error;

          loadWorkOrderData();
          notify('Work order unlinked successfully!', { theme: 'blue', tone: 'success' });
        } catch (error) {
          console.error('Error unlinking work order:', error);
          notify('Failed to unlink work order. Please try again.', { theme: 'blue', tone: 'error' });
        }
      }
    });
  }

  function getStatusColor(status: string) {
    switch (status) {
      case 'completed': return 'bg-green-100 text-green-800 border-green-200';
      case 'in_progress': return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'assigned': return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'on_hold': return 'bg-orange-100 text-orange-800 border-orange-200';
      case 'cancelled': return 'bg-red-100 text-red-800 border-red-200';
      default: return 'bg-gray-100 text-gray-700 border-gray-200';
    }
  }

  function getPriorityColor(priority: string) {
    switch (priority) {
      case 'urgent': return 'text-red-600 bg-red-50';
      case 'high': return 'text-orange-600 bg-orange-50';
      case 'medium': return 'text-amber-600 bg-amber-50';
      default: return 'text-gray-600 bg-gray-50';
    }
  }

  function getPartStatusColor(status: string) {
    switch (status) {
      case 'approved': return 'bg-green-100 text-green-700';
      case 'pending': return 'bg-amber-100 text-amber-700';
      case 'fulfilled': return 'bg-blue-100 text-blue-700';
      case 'rejected': return 'bg-red-100 text-red-700';
      default: return 'bg-gray-100 text-gray-700';
    }
  }

  const isVipMaintenance = workOrder?.type === 'vip_program' || workOrderOptions.some(o => o.id === workOrder?.work_order_type_id && o.system_key === 'vip_program');

  useEffect(() => {
    if (workOrder && activeTab === 'vip' && !isVipMaintenance) {
      setActiveTab('tasks');
      const url = new URL(window.location.href);
      url.searchParams.delete('subtab');
      window.history.replaceState({}, '', url.toString());
    }
  }, [activeTab, isVipMaintenance,workOrder]);


  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Loading work order...</div>
      </div>
    );
  }

  if (!workOrder) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-500">Work order not found</p>
        <button onClick={onBack} className="mt-4 text-blue-600 hover:text-blue-700">
          Go back
        </button>
      </div>
    );
  }

  const canEdit = profile?.role === 'admin' ||
    profile?.role === 'manager';

  const canArchive = profile?.role === 'admin' || profile?.role === 'finance' || profile?.role === 'manager';

  const canManageParts = ['admin','office_manager','project_manager','service_manager','manager','finance'].includes(profile?.role || '') || workOrder.assigned_to===profile?.id;
  const isAssignedTech = workOrder.assigned_to === profile?.id;

  const validTimeEntries = timeEntries.filter(t => !['rejected', 'cancelled'].includes(t.status));
  const activeTimeEntries = validTimeEntries.filter(t => !t.clock_out && Number.isFinite(Date.parse(t.clock_in)));
  const elapsedHours = (entry: TimeEntry) => Math.max(0, (timeNow - Date.parse(entry.clock_in)) / 3600000 - Number(entry.break_minutes || 0) / 60);
  const completedTimeHours = validTimeEntries.filter(t => t.clock_out).reduce((sum, t) => sum + Number(t.total_hours || 0), 0);
  const activeTimeHours = activeTimeEntries.reduce((sum, entry) => sum + elapsedHours(entry), 0);
  const totalTimeHours = completedTimeHours + activeTimeHours;
  const pendingParts = partRequests.filter(p => p.status === 'pending').length;
  const canComplete = workOrder.status !== 'completed' && isAssignedTech && !jobCompletion;


  const customerName = workOrder.contact?.company_name || workOrder.contact?.full_name;
  const description = workOrder.description?.trim() || '';
  const titleDuplicatesDescription = workOrder.title.trim() === description
    || workOrder.title.trim() === `Service: ${Array.from(description).slice(0, 60).join('').trimEnd()}`;
  const serviceAddress = workOrder.service_location_address?.trim()
    ? [workOrder.service_location_address, workOrder.service_location_city, [workOrder.service_location_state, workOrder.service_location_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : workOrder.address || [workOrder.contact?.street_address, workOrder.contact?.city, [workOrder.contact?.state, workOrder.contact?.zip_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  const openWorkOrderTab = (tab: WorkOrderTab, scrollToSection = false) => {
    if (activeTab === 'notes' && notesDirtyRef.current) void saveNotesDraft();
    setActiveTab(tab);
    const url = new URL(window.location.href);
    if (tab === 'tasks') url.searchParams.delete('subtab');
    else url.searchParams.set('subtab', tab);
    window.history.replaceState({}, '', url.toString());
    if (tab === 'tasks' || scrollToSection) {
      const tasksSection = document.getElementById('work-order-tasks');
      const target = tab === 'tasks' && tasksSection?.firstElementChild
        ? tasksSection
        : document.getElementById('work-order-sections');
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const tabs = [
    { id: 'overview', label: 'Overview', icon: FileText },
    ...(isVipMaintenance ? [{ id: 'vip', label: 'VIP Maintenance', icon: CheckSquare }] : []),
    { id: 'tasks', label: 'Tasks', icon: CheckSquare, count: tasks.length },
    { id: 'notes', label: 'Notes', icon: FileText },
    { id: 'parts', label: 'Parts', icon: Wrench, count: partRequests.length + partsUsed.length + materials.length, badge: pendingParts },
    { id: 'photos', label: 'Media', icon: Camera, count: jobPhotos.length },
    { id: 'time', label: 'Time', icon: Clock, count: timeEntries.length },
    { id: 'completion', label: 'Completion', icon: Award, badge: jobCompletion ? 1 : 0 },
    { id: 'history', label: 'Past Work', icon: History, count: customerHistory.length },
    { id: 'flow', label: 'Activity', icon: History }
  ];

  return (
    <div className="space-y-2 sm:space-y-3">
      {/* Header */}
      <div className="flex items-start">
        <div className="flex items-start gap-2 sm:gap-3 min-w-0 max-w-full">
          <button
            onClick={onBack}
            aria-label="Back to work orders"
            className="p-2 text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded-lg shrink-0 mt-0.5"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            {editing ? (
              <input
                type="text"
                value={editedWorkOrder.title}
                onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, title: e.target.value })}
                className="text-xl font-bold text-gray-900 px-2 py-1 border border-gray-300 rounded-lg w-full"
              />
            ) : (
              <div className="min-w-0">
                <h1 className="break-words text-xl font-bold leading-tight text-gray-900">{customerName || workOrder.title}</h1>
                {customerName && (
                  <p className={`truncate text-sm text-gray-600 ${titleDuplicatesDescription ? 'hidden sm:block' : ''}`}>{workOrder.title}</p>
                )}
              </div>
            )}
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <span className="text-xs font-mono text-gray-400">{workOrder.work_order_number}</span>
              {workOrder.project && (
                <>
                  <span className="text-gray-300">•</span>
                  <span className="text-sm text-gray-500">
                    {workOrder.project.project_number} – {workOrder.project.name}
                  </span>
                </>
              )}
              <span className="text-gray-300">•</span>
              {editing ? (
                <select
                  value={editedWorkOrder.work_order_status_id || workOrderOptions.find(o=>o.kind==='status'&&o.system_key===(editedWorkOrder.status||workOrder.status))?.id || editedWorkOrder.status || workOrder.status}
                  onChange={(e) => {const option=workOrderOptions.find(o=>o.id===e.target.value);setEditedWorkOrder({...editedWorkOrder,status:option?.behavior || e.target.value,work_order_status_id:option?.id || null});}}
                  className={`text-xs font-medium px-2 py-0.5 rounded-full border ${getStatusColor(editedWorkOrder.status || workOrder.status)}`}
                >
                  {workOrderOptions.length ? workOrderOptions.filter(o=>o.kind==='status'&&(o.is_active||o.id===workOrder.work_order_status_id)).map(option=><option key={option.id} value={option.id}>{option.label}</option>) : <>
                  <option value="pending">Pending</option>
                  <option value="assigned">Assigned</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="on_hold">On Hold</option>
                  <option value="cancelled">Cancelled</option>
                  </>}
                </select>
              ) : (
                <span style={workOrderOptionStyle(workOrderOptions,'status',workOrder.status,workOrder.work_order_status_id)} className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${getStatusColor(workOrder.status)}`}>
                  {workOrderOptionLabel(workOrderOptions,'status',workOrder.status,workOrder.work_order_status_id)}
                </span>
              )}
              {workOrder.is_archived && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 border border-gray-200">
                  <Archive className="w-3 h-3" />
                  Archived
                </span>
              )}
              {workOrder.is_recurring_parent && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-700 border border-blue-200">
                  <Repeat className="w-3 h-3" />
                  Recurring Series
                </span>
              )}
              {workOrder.recurrence_parent_id && !workOrder.is_recurring_parent && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-50 text-blue-600 border border-blue-200">
                  <Repeat className="w-3 h-3" />
                  Part of Series
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-3 rounded-xl border border-gray-200 bg-white p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-5 lg:p-4">
        <section className="min-w-0 space-y-1" aria-labelledby="work-order-address">
          <h2 id="work-order-address" className="text-xs font-semibold text-gray-600">Service Address</h2>
          {serviceAddress ? (
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 break-words text-sm font-medium text-gray-900">{serviceAddress}</p>
              <a
                aria-label="Directions"
                title="Directions"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-blue-700 hover:bg-blue-50"
                href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(serviceAddress)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Map className="h-5 w-5" aria-hidden="true" />
              </a>
            </div>
          ) : (
            <p className="text-sm text-amber-700">No service address on this work order. Confirm the destination with dispatch.</p>
          )}
          {workOrder.scheduled_date && (
            <p className="text-xs text-gray-600">
              Scheduled: {workOrder.scheduled_date}{workOrder.scheduled_start_time ? ` · ${workOrder.scheduled_start_time.slice(0, 5)}` : ''}
            </p>
          )}
        </section>

        <section className="min-w-0 space-y-1 border-t border-gray-200 pt-2 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0" aria-labelledby="work-order-description">
          <h2 id="work-order-description" className="text-xs font-semibold text-gray-600">Work Order Description</h2>
          {editing ? (
            <textarea
              aria-labelledby="work-order-description"
              value={editedWorkOrder.description || ''}
              onChange={(event) => setEditedWorkOrder({ ...editedWorkOrder, description: event.target.value })}
              rows={4}
              className="w-full rounded-lg border border-gray-300 p-2 text-base sm:text-sm"
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-900">{workOrder.description || 'No description provided.'}</p>
          )}
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => openWorkOrderTab('time', true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700">
          <Clock className="h-4 w-4" /> Job Clock In / Out
        </button>
        <button type="button" onClick={() => openWorkOrderTab('tasks', true)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50">
          <CheckSquare className="h-4 w-4" /> View Tasks
        </button>
      </div>

      <div className="flex items-center gap-2 flex-wrap min-w-0 max-w-full">
        {workOrder.type==='service' && workOrder.status!=='cancelled' && ['admin','manager','service_manager','finance'].includes(profile?.role || '') && <button onClick={async()=>{
          const {data:link,error}=await supabase.from('work_order_invoice_links').select('invoice_id').eq('work_order_id',workOrderId).maybeSingle();
          if(error){notify(error.message, { theme: 'blue', tone: 'error' });return;}
          if(link){const {data:inv}=await supabase.from('invoices').select('status').eq('id',link.invoice_id).single();if(inv?.status!=='draft'){setBillingInvoiceId(link.invoice_id);return;}}
          setShowBillingReview(true);
        }} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-sm">Review & Invoice</button>}
        {canEdit && !editing && (
          <button
            onClick={() => setShowContactLogModal(true)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg font-medium border ${
              workOrder.customer_contact_confirmed_at
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100'
            }`}
          >
            <Phone className="w-3.5 h-3.5" />
            {workOrder.customer_contact_confirmed_at ? 'Log Contact' : 'Log Contact'}
          </button>
        )}
        {canComplete && (
          <button
            onClick={() => setShowCompletionWizard(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 font-medium"
          >
            <Award className="w-3.5 h-3.5" />
            Complete Job
          </button>
        )}
        {canEdit && !editing && (
          <>
            <button
              onClick={() => {
                loadAvailableWorkOrders();
                setShowLinkModal(true);
              }}
              className="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
              title="Link work orders"
            >
              <Link className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShowDuplicateModal(true)}
              className="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
              title="Duplicate to another technician"
            >
              <Copy className="w-4 h-4" />
            </button>
          </>
        )}
        {canArchive && !editing && deleteEligible && (
          <button onClick={handleDelete} className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-red-700 border border-red-200 rounded-lg hover:bg-red-50">
            <Trash2 className="w-4 h-4" /> Delete
          </button>
        )}
        {canArchive && !editing && (
          <button
            onClick={handleArchive}
            className="p-1.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
            title={workOrder.is_archived ? 'Unarchive' : 'Archive'}
          >
            {workOrder.is_archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
          </button>
        )}
        {canEdit && !editing && (
          <button
            onClick={() => setEditing(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            <Edit2 className="w-3.5 h-3.5" />
            Edit
          </button>
        )}
        {editing && (
          <>
            <button
              onClick={() => { setEditing(false); setEditedWorkOrder(workOrder); }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
            >
              <Save className="w-3.5 h-3.5" />
              Save
            </button>
          </>
        )}
      </div>

      {/* Recurring Series Banner */}
      {(workOrder.is_recurring_parent || workOrder.recurrence_parent_id) && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-1">
            <Repeat className="w-4 h-4 text-blue-600" />
            <span className="font-semibold text-gray-900 text-sm">
              {workOrder.is_recurring_parent ? 'Recurring Series Parent' : 'Part of Recurring Series'}
            </span>
          </div>
          {workOrder.is_recurring_parent && workOrder.recurrence_rule && (
            <p className="text-xs text-blue-700">
              {(() => {
                const r = workOrder.recurrence_rule as any;
                const freqMap: Record<string, string> = { daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)', yearly: 'year(s)' };
                let summary = `Repeats every ${r.interval ?? 1} ${freqMap[r.frequency] ?? r.frequency}`;
                if (r.end_date) summary += ` until ${new Date(r.end_date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
                else if (r.occurrences) summary += ` for ${r.occurrences} occurrence${r.occurrences !== 1 ? 's' : ''}`;
                return summary;
              })()}
            </p>
          )}
          {workOrder.recurrence_parent_id && !workOrder.is_recurring_parent && (
            <p className="text-xs text-blue-600">
              This is a generated instance of a recurring work order.
            </p>
          )}
        </div>
      )}

      <div id="work-order-tasks" className="space-y-3 scroll-mt-24 empty:hidden">
        <WorkOrderPunchlistChecklist workOrderId={workOrderId} contactId={workOrder.contact_id} readOnly={workOrder.status === 'completed' || !(isAssignedTech || canEdit)} />
        {workOrder.project_id && (isAssignedTech || canEdit) && <ProjectCableTracker projectId={workOrder.project_id} projectName={workOrder.title || 'Project'} readOnly />}
        <WorkOrderTasksChecklist
          workOrderId={workOrderId}
          projectId={workOrder.project_id ?? undefined}
          laborPhaseId={workOrder.labor_phase_id}
          workOrderGroupId={workOrder.work_order_group_id}
          isGroupWorkOrder={workOrder.is_group_work_order}
          currentUserId={profile?.id || ''}
        />
      </div>

      <section className="rounded-xl border border-gray-200 bg-white px-3 py-2 sm:px-4" aria-label="Work order team">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-800">Working on this job</span>
            <span className="text-gray-600">{[workOrder.technician?.full_name, ...linkedWorkOrders.map(order => order.technician?.full_name)].filter(Boolean).filter((name, index, all) => all.indexOf(name) === index).join(', ') || 'Unassigned'}</span>
          </div>
          <span className="text-xs text-gray-500">{activeTimeEntries.length} clocked in now</span>
        </div>
        {activeTimeEntries.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2 text-xs" aria-live="off">
            {activeTimeEntries.map(entry => (
              <span key={entry.id} className="rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 text-green-900">
                <span className="font-semibold">● {entry.technician?.full_name || 'Technician'} · Clocked in {new Date(entry.clock_in).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
                <span className="ml-2 tabular-nums">{Math.floor(elapsedHours(entry))}h {Math.floor(elapsedHours(entry) * 60) % 60}m elapsed</span>
              </span>
            ))}
          </div>
        )}
        {linkedWorkOrders.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-gray-500">Linked visits:</span>
            {linkedWorkOrders.map(order => (
              <a key={order.id} href={`/work-orders?workOrderId=${encodeURIComponent(order.id)}`} className="rounded-md border border-blue-200 px-2 py-1 text-blue-700 hover:bg-blue-50">
                {order.work_order_number}{order.technician?.full_name ? ` · ${order.technician.full_name}` : ''}
              </a>
            ))}
          </div>
        )}
        {workOrder.work_order_group_id && canEdit && (
          <button type="button" onClick={handleUnlinkWorkOrder} className="mt-2 text-xs text-red-600 hover:underline">Unlink this work order from the group</button>
        )}
      </section>

      <div id="work-order-sections" className="scroll-mt-24 overflow-hidden rounded-xl border border-gray-200 bg-white">
        <nav aria-label="Work order sections" className="flex items-center gap-1 overflow-x-auto border-b border-gray-200 bg-gray-50 px-2 py-1.5 sm:px-3">
          {tabs.map(tab => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={selected ? 'page' : undefined}
                onClick={() => openWorkOrderTab(tab.id as WorkOrderTab)}
                className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${selected ? 'bg-white text-blue-700 shadow-sm ring-1 ring-gray-200' : 'text-gray-600 hover:bg-white hover:text-gray-900'}`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
                {tab.count !== undefined && tab.count > 0 && <span className="rounded-full bg-gray-100 px-1.5 text-xs text-gray-600">{tab.count}</span>}
                {tab.badge !== undefined && tab.badge > 0 && <span className="rounded-full bg-orange-100 px-1.5 text-xs text-orange-700">{tab.badge}</span>}
              </button>
            );
          })}
        </nav>
        <div className="p-3 sm:p-4 space-y-3">
          {activeTab === 'tasks' && !workOrder.project_id && canEdit && (
            <ServiceWorkOrderTaskManager workOrderId={workOrderId} workOrderGroupId={workOrder.work_order_group_id || undefined} isGroupWorkOrder={workOrder.is_group_work_order} onTasksChange={loadWorkOrderData} />
          )}
          {activeTab === 'time' && (
            <WorkOrderTimeControl workOrderId={workOrderId} assignedTo={workOrder.assigned_to} onChanged={loadWorkOrderData} />
          )}
          {/* Section content shares the same panel as its navigation. */}

        {activeTab === 'flow' && <Flow workOrderId={workOrderId} />}
        {activeTab === 'vip' && isVipMaintenance && <VipMaintenanceChecklist key={`${workOrderId}-${vipRefreshKey}`} workOrderId={workOrderId} onChange={loadWorkOrderData} onAddPart={() => setShowAddPartsModal(true)} onAddSalesLeadPhoto={() => { setPhotoContext('vip_sales_lead'); setShowPhotoCapture(true); }} onCreateFollowUpTask={(finding) => { setVipFollowUpFinding({id:finding.id,description:finding.description}); setShowCreateTaskModal(true); }} />}
        {activeTab === 'notes' && (
          <div className="max-w-3xl space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div><h3 className="font-semibold text-gray-900">Work Order Notes</h3><p className="text-sm text-gray-500">Type normally or use your device keyboard's voice-to-text. Notes save automatically.</p></div>
              <div className="flex shrink-0 items-center gap-2">
                <NotesPolishButton key={workOrderId} value={notesDraft} onApply={changeNotesDraft} disabled={notesSaving} />
              {isAssignedTech && <button type="button" onClick={() => { setPhotoContext('work_order_notes'); setShowPhotoCapture(true); }} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border text-gray-600 hover:bg-gray-50" title="Take or upload photos" aria-label="Take or upload note photos"><Camera className="w-5 h-5" /></button>}
              </div>
            </div>
            <textarea value={notesDraft} onChange={e => changeNotesDraft(e.target.value)} onBlur={() => { if (notesDirtyRef.current) void saveNotesDraft(); }} rows={10} className="w-full min-h-56 rounded-xl border border-gray-300 p-3 text-base sm:text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200" placeholder="Add technician notes, customer comments, visit recap, or anything the next person should know…" />
            <div className="flex items-center justify-between text-xs"><span className={notesError ? 'text-red-600' : 'text-gray-400'}>{notesError ? `Could not save notes: ${notesError}` : notesSaving ? 'Saving…' : notesDirtyRef.current ? 'Unsaved changes' : 'Saved'}</span><span className="text-gray-500">Camera supports multiple photos.</span></div>
          </div>
        )}

        {/* Overview */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

              {/* Left column */}
              <div className="space-y-5">
                {workOrder.notes && !editing && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Notes</label>
                    {editing ? (
                      <textarea
                        value={editedWorkOrder.notes || ''}
                        onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, notes: e.target.value })}
                        rows={3}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                      />
                    ) : (
                      <p className="text-gray-800 text-sm leading-relaxed">{workOrder.notes}</p>
                    )}
                  </div>
                )}

                {editing && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Notes</label>
                    <textarea
                      value={editedWorkOrder.notes || ''}
                      onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, notes: e.target.value })}
                      rows={3}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                    />
                  </div>
                )}

                {(canEdit || isAssignedTech) && (workOrder.internal_notes || editing) && (
                  <div>
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Internal Notes</label>
                    {editing ? (
                      <textarea
                        value={editedWorkOrder.internal_notes || ''}
                        onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, internal_notes: e.target.value })}
                        rows={3}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                      />
                    ) : (
                      <p className="text-gray-800 text-sm leading-relaxed">{workOrder.internal_notes}</p>
                    )}
                  </div>
                )}

                {isAssignedTech && (
                  <div className="pt-2">
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Quick Actions</label>
                    <div className="flex gap-2 flex-wrap">
                      <button
                        onClick={() => setShowAddPartsModal(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                      >
                        <Package className="w-3.5 h-3.5" />
                        Add Parts Used
                      </button>
                      <button
                        onClick={() => setShowCreateTaskModal(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        Create Task
                      </button>
                      <button
                        onClick={() => setShowPartRequestForm(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-orange-600 text-white rounded-lg hover:bg-orange-700"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        Request Parts
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Right column */}
              <div className="space-y-4">
                <div className="bg-gray-50 rounded-xl border border-gray-200 divide-y divide-gray-100">

                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Technician</span>
                    {editing ? (
                      <select
                        value={editedWorkOrder.assigned_to || ''}
                        onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, assigned_to: e.target.value || null })}
                        className="text-sm border border-gray-300 rounded px-2 py-1"
                      >
                        <option value="">Unassigned</option>
                        {technicians.map(t => (
                          <option key={t.id} value={t.id}>{t.full_name}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-gray-400" />
                        {workOrder.technician?.full_name || 'Unassigned'}
                      </span>
                    )}
                  </div>

                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Priority</span>
                    {editing ? (
                      <select
                        value={editedWorkOrder.priority || workOrder.priority}
                        onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, priority: e.target.value })}
                        className="text-sm border border-gray-300 rounded px-2 py-1"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    ) : (
                      <span className={`text-xs font-semibold px-2.5 py-1 rounded-full capitalize ${getPriorityColor(workOrder.priority)}`}>
                        {workOrder.priority}
                      </span>
                    )}
                  </div>

                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Type</span>
                    <span className="text-sm text-gray-900 capitalize">{workOrderOptionLabel(workOrderOptions,'type',workOrder.type,workOrder.work_order_type_id)}</span>
                  </div>

                  {(workOrder.labor_phase || editing) && (
                    <div className="px-4 py-3 flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Labor Phase</span>
                      {editing ? (
                        <select
                          value={editedWorkOrder.labor_phase_id ?? workOrder.labor_phase_id ?? ''}
                          onChange={e => setEditedWorkOrder({ ...editedWorkOrder, labor_phase_id: e.target.value || null })}
                          className="text-sm border border-gray-300 rounded px-2 py-1"
                        >
                          <option value="">— None —</option>
                          {laborPhases.map(p => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-sm font-medium text-blue-700">{workOrder.labor_phase?.name}</span>
                      )}
                    </div>
                  )}

                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Est. Hours</span>
                    {editing ? (
                      <input
                        type="number"
                        value={editedWorkOrder.estimated_hours || 0}
                        onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, estimated_hours: parseFloat(e.target.value) })}
                        className="text-sm border border-gray-300 rounded px-2 py-1 w-20"
                        step="0.5"
                      />
                    ) : (
                      <span className="text-sm text-gray-900">{workOrder.estimated_hours || 0}h</span>
                    )}
                  </div>

                  <div className="px-4 py-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Target Date</span>
                    {editing ? (
                      <input
                        type="date"
                        value={editedWorkOrder.target_completion_date?.split('T')[0] || ''}
                        onChange={(e) => setEditedWorkOrder({ ...editedWorkOrder, target_completion_date: e.target.value })}
                        className="text-sm border border-gray-300 rounded px-2 py-1"
                      />
                    ) : (
                      <span className="text-sm text-gray-900">
                        {workOrder.target_completion_date
                          ? new Date(workOrder.target_completion_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                          : 'Not set'}
                      </span>
                    )}
                  </div>

                </div>

                {/* Customer card */}
                {workOrder.contact && (
                  <div className="bg-gray-50 rounded-xl border border-gray-200 p-4">
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Customer</label>
                    <div className="text-sm font-semibold text-gray-900 mb-1">
                      {workOrder.contact.full_name || workOrder.contact.company_name}
                    </div>
                    {(workOrder.contact.street_address || workOrder.contact.city) && (() => {
                      const parts = [workOrder.contact.street_address, workOrder.contact.city, workOrder.contact.state, workOrder.contact.zip_code].filter(Boolean);
                      const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(', '))}`;
                      return (
                        <div className="flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-gray-400 mt-0.5 shrink-0" />
                          <div>
                            <p className="text-xs text-gray-600 leading-snug">
                              {workOrder.contact.street_address && <span className="block">{workOrder.contact.street_address}</span>}
                              <span className="block">{[workOrder.contact.city, workOrder.contact.state, workOrder.contact.zip_code].filter(Boolean).join(', ')}</span>
                            </p>
                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 mt-1 text-xs text-blue-600 hover:text-blue-700 font-medium"
                            >
                              <Navigation className="w-3 h-3" />
                              Navigate
                            </a>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Customer confirmed checkbox */}
                <div className={`rounded-xl border p-4 ${workOrder.customer_contacted ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-300'}`}>
                  <div className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide mb-2 ${workOrder.customer_contacted ? 'text-emerald-700' : 'text-red-700'}`}>
                    {workOrder.customer_contacted ? <Phone className="w-3.5 h-3.5" /> : <PhoneOff className="w-3.5 h-3.5" />}
                    Customer Confirmation
                  </div>
                  <label className="flex items-start gap-3 cursor-pointer group">
                    <div className="relative mt-0.5 shrink-0">
                      <input
                        type="checkbox"
                        checked={workOrder.customer_contacted}
                        onChange={async (e) => {
                          const newValue = e.target.checked;
                          setWorkOrder(prev => prev ? { ...prev, customer_contacted: newValue } : prev);
                          const { error } = await supabase
                            .from('work_orders')
                            .update({ customer_contacted: newValue })
                            .eq('id', workOrderId);
                          if (error) {
                            setWorkOrder(prev => prev ? { ...prev, customer_contacted: !newValue } : prev);
                          }
                        }}
                        className="sr-only"
                      />
                      <div className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                        workOrder.customer_contacted
                          ? 'bg-emerald-600 border-emerald-600'
                          : 'bg-white border-red-400 group-hover:border-red-500'
                      }`}>
                        {workOrder.customer_contacted && (
                          <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </div>
                    </div>
                    <div>
                      <p className={`text-sm font-medium ${workOrder.customer_contacted ? 'text-emerald-800' : 'text-red-700'}`}>
                        Customer confirmed about this visit
                      </p>
                      <p className={`text-xs mt-0.5 ${workOrder.customer_contacted ? 'text-emerald-600' : 'text-red-500'}`}>
                        {workOrder.customer_contacted
                          ? 'Customer is aware of the scheduled visit'
                          : 'Customer has not been contacted yet — tap to mark confirmed'}
                      </p>
                    </div>
                  </label>
                </div>

                {/* Contact log status */}
                <div className={`rounded-xl border p-4 ${workOrder.customer_contact_confirmed_at ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
                  <div className={`flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide mb-1 ${workOrder.customer_contact_confirmed_at ? 'text-emerald-700' : 'text-amber-700'}`}>
                    <Phone className="w-3.5 h-3.5" />
                    Customer Contact Log
                  </div>
                  {workOrder.customer_contact_confirmed_at ? (
                    <p className="text-sm text-emerald-800">
                      First logged {new Date(workOrder.customer_contact_confirmed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  ) : (
                    <p className="text-sm text-amber-700">No contact logged yet</p>
                  )}
                </div>

                <ContactLogHistory workOrderId={workOrderId} refreshKey={contactLogRefreshKey} />

                {workOrder.sales_rep && (
                  <div className="bg-blue-50 rounded-xl border border-blue-200 p-4">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 uppercase tracking-wide mb-1">
                      <UserPlus className="w-3.5 h-3.5" />
                      Sales Rep
                    </div>
                    <p className="text-sm font-semibold text-blue-900">{workOrder.sales_rep.full_name}</p>
                    <p className="text-xs text-blue-600 mt-0.5">For quotes or follow-up</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Parts Requests */}
        {activeTab === 'parts' && (
          <div className="space-y-4">
            {isAssignedTech && (
              <button
                onClick={() => setShowPartRequestForm(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
              >
                <Plus className="w-4 h-4" />
                Request Parts
              </button>
            )}

            {partRequests.length === 0 ? (
              <div className="text-center py-12">
                <Wrench className="w-12 h-12 text-gray-200 mx-auto mb-3" />
                <p className="text-gray-500 text-sm">No parts requested yet</p>
              </div>
            ) : (
              <div className="space-y-3">
                {partRequests.map(request => (
                  <div key={request.id} className="border border-gray-200 rounded-xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="font-semibold text-gray-900">
                            {request.product_request_items?.map(i => i.product_name).join(', ') || 'Parts Request'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${getPartStatusColor(request.status)}`}>
                            {request.status}
                          </span>
                          {request.priority === 'urgent' && (
                            <span className="px-2 py-0.5 bg-red-100 text-red-700 rounded-full text-xs font-medium">
                              Urgent
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-gray-600">
                          Qty: {request.product_request_items?.map(i => i.quantity_requested).join(', ') || '—'}
                        </p>
                        {request.notes && <p className="text-sm text-gray-600 mt-1">{request.notes}</p>}
                        <p className="text-xs text-gray-400 mt-2">
                          Requested by {request.requested_by_profile?.full_name || 'Unknown'} · {new Date(request.created_at).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Photos */}
        {activeTab === 'photos' && (
          <div className="space-y-4">
            {isAssignedTech && (
              <button
                onClick={() => { setPhotoContext('general'); setShowPhotoCapture(true); }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium"
              >
                <Camera className="w-4 h-4" />
                Add Photos
              </button>
            )}
            <JobPhotoGallery workOrderId={workOrderId} />
          </div>
        )}

        {/* Materials */}
        {activeTab === 'parts' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-900">Parts {workOrder.work_order_group_id ? '— all linked work orders' : ''}</h3>
              {(isAssignedTech || canEdit || ['service_manager','finance','manager'].includes(profile?.role || '')) && (
                <button
                  onClick={() => setShowAddPartsModal(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Parts
                </button>
              )}
            </div>

            {partsUsed.length === 0 ? (
              <div className="text-center py-12 border-2 border-dashed border-gray-200 rounded-xl">
                <Package className="w-12 h-12 text-gray-200 mx-auto mb-3" />
                <p className="text-gray-500 text-sm">No parts logged yet</p>
                {isAssignedTech && (
                  <button
                    onClick={() => setShowAddPartsModal(true)}
                    className="mt-3 flex items-center gap-1.5 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 mx-auto"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Parts Used
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200">
                      <th className="pb-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Part</th>
                      <th className="pb-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">SKU</th>
                      <th className="pb-2 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Qty</th>
                      <th className="pb-2 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Cost</th>
                      <th className="pb-2 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Price</th>
                      <th className="pb-2 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Total</th>
                      <th className="pb-2 text-center text-xs font-semibold text-gray-500 uppercase tracking-wide">Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {partsUsed.map(part => (
                      <tr key={part.id} className={part.warranty_item ? 'bg-amber-50' : ''}>
                        <td className="py-2.5 text-gray-900 font-medium">{part.part_name}</td>
                        <td className="py-2.5 text-gray-500">{part.part_sku || '—'}</td>
                        <td className="py-2.5 text-gray-700 text-right">{canManageParts ? <input aria-label={`Quantity for ${part.part_name}`} type="number" min="0.01" step="0.01" defaultValue={part.quantity} key={`${part.id}-${part.quantity}`} className="w-20 px-2 py-1 border rounded text-right" onBlur={async e=>{
                          const quantity=Number(e.target.value);if(!Number.isFinite(quantity) || quantity<=0){e.target.value=String(part.quantity);return;}
                          if(quantity===Number(part.quantity))return;
                          const {error}=await supabase.from('service_parts_used').update({quantity}).eq('id',part.id);
                          if(error){notify(error.message, { theme: 'blue', tone: 'error' });e.target.value=String(part.quantity);}else loadWorkOrderData();
                        }}/> : part.quantity}</td>
                        <td className="py-2.5 text-gray-700 text-right">{formatCurrency(part.unit_cost)}</td>
                        <td className="py-2.5 text-gray-700 text-right">{formatCurrency(part.unit_price)}</td>
                        <td className="py-2.5 font-semibold text-gray-900 text-right">{formatCurrency(part.total_price)}</td>
                        <td className="py-2.5 text-center">
                          {canManageParts && <button aria-label={`Remove ${part.part_name}`} className="block mx-auto mb-1 text-xs text-red-700 underline" onClick={async()=>{
                            if(!(await requestConfirmation(`Remove ${part.part_name} from this visit's parts list?`, { theme: 'blue' })))return;
                            const {error}=await supabase.from('service_parts_used').delete().eq('id',part.id);if(error)notify(error.message, { theme: 'blue', tone: 'error' });else loadWorkOrderData();
                          }}>Remove</button>}
                          {part.warranty_item ? (
                            <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded-full text-xs font-medium">Warranty</span>
                          ) : (
                            <span className="px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-xs font-medium">Billable</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-200">
                      <td colSpan={5} className="pt-3 text-sm font-semibold text-gray-700 text-right">Total:</td>
                      <td className="pt-3 text-sm font-bold text-gray-900 text-right">
                        {formatCurrency(partsUsed.reduce((sum, p) => sum + Number(p.total_price || 0), 0))}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {materials.length > 0 && (
              <div>
                <h3 className="font-semibold text-gray-900 mb-3 text-sm text-gray-500">Legacy Materials</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200">
                        <th className="pb-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Material</th>
                        <th className="pb-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Quantity</th>
                        <th className="pb-2 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Unit Cost</th>
                        <th className="pb-2 text-right text-xs font-semibold text-gray-500 uppercase tracking-wide">Total</th>
                        <th className="pb-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {materials.map(material => (
                        <tr key={material.id}>
                          <td className="py-2.5 text-gray-900">{material.material_name}</td>
                          <td className="py-2.5 text-gray-600">{material.quantity} {material.unit}</td>
                          <td className="py-2.5 text-gray-600 text-right">{formatCurrency(material.unit_cost)}</td>
                          <td className="py-2.5 font-semibold text-gray-900 text-right">{formatCurrency(material.total_cost)}</td>
                          <td className="py-2.5 text-gray-600">{new Date(material.used_date).toLocaleDateString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Time */}
        {activeTab === 'time' && (
          <div className="space-y-3">
            {timeEntries.length === 0 ? (
              <div className="text-center py-12">
                <Clock className="w-12 h-12 text-gray-200 mx-auto mb-3" />
                <p className="text-gray-500 text-sm">No time entries yet</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                  <span className="text-sm font-semibold text-gray-700">All Entries</span>
                  <span className="text-sm font-bold text-gray-900">{totalTimeHours.toFixed(2)}h total ({completedTimeHours.toFixed(2)}h completed + {activeTimeHours.toFixed(2)}h running){workOrder.work_order_group_id ? ' across linked work orders' : ''}</span>
                </div>
                {timeEntries.map(entry => (
                  <div key={entry.id} className="border border-gray-200 rounded-xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="font-semibold text-gray-900 text-sm">{entry.technician?.full_name || 'Unknown technician'}</span>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                            entry.status === 'approved' ? 'bg-green-100 text-green-700' :
                            entry.status === 'submitted' ? 'bg-amber-100 text-amber-700' :
                            'bg-gray-100 text-gray-600'
                          }`}>
                            {entry.status}
                          </span>
                          <span className="text-sm font-bold text-gray-900 ml-auto">{entry.clock_out ? Number(entry.total_hours || 0).toFixed(2) : elapsedHours(entry).toFixed(2)}h{!entry.clock_out ? ' running' : ''}</span>
                        </div>
                        <div className="text-xs text-gray-500 flex items-center gap-2">
                          <span>{new Date(entry.entry_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                          <span>·</span>
                          <span>
                            {new Date(entry.clock_in).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} –{' '}
                            {entry.clock_out ? new Date(entry.clock_out).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : 'Active'}
                          </span>
                        </div>

                        {(entry.clock_in_latitude || entry.clock_out_latitude) && (
                          <div className="mt-2 flex items-center gap-4 flex-wrap">
                            {entry.clock_in_latitude && entry.clock_in_longitude && (
                              <a
                                href={`https://www.google.com/maps?q=${entry.clock_in_latitude},${entry.clock_in_longitude}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1 text-xs text-blue-600 hover:underline"
                              >
                                <MapPin className="w-3 h-3 text-green-500" />
                                Clock in location
                                {entry.clock_in_gps_accuracy && <span className="text-gray-400">(±{Math.round(entry.clock_in_gps_accuracy)}m)</span>}
                              </a>
                            )}
                            {entry.clock_out_latitude && entry.clock_out_longitude && (
                              <a
                                href={`https://www.google.com/maps?q=${entry.clock_out_latitude},${entry.clock_out_longitude}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1 text-xs text-blue-600 hover:underline"
                              >
                                <MapPin className="w-3 h-3 text-red-400" />
                                Clock out location
                                {entry.clock_out_gps_accuracy && <span className="text-gray-400">(±{Math.round(entry.clock_out_gps_accuracy)}m)</span>}
                              </a>
                            )}
                          </div>
                        )}

                        {entry.notes && <p className="mt-2 text-xs text-gray-500">{entry.notes}</p>}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {/* Completion */}
        {activeTab === 'completion' && (
          <div className="space-y-4">
            {jobCompletion ? (
              <div className="border border-green-200 bg-green-50 rounded-xl p-6">
                <div className="flex items-center gap-2 mb-5">
                  <Award className="w-5 h-5 text-green-600" />
                  <h3 className="font-bold text-green-900">Job Completed</h3>
                </div>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-xs font-semibold text-green-700 uppercase tracking-wide block mb-0.5">Completed By</span>
                    <span className="text-gray-900 font-medium">{jobCompletion.technician.full_name}</span>
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-green-700 uppercase tracking-wide block mb-0.5">Date</span>
                    <span className="text-gray-900 font-medium">{new Date(jobCompletion.completed_at).toLocaleDateString()}</span>
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-green-700 uppercase tracking-wide block mb-0.5">Quality Score</span>
                    <span className="text-gray-900 font-medium">{jobCompletion.quality_score}/5</span>
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-green-700 uppercase tracking-wide block mb-0.5">Customer</span>
                    <span className="text-gray-900 font-medium">{jobCompletion.customer_name}</span>
                  </div>
                </div>
                {jobCompletion.customer_signature_url && (
                  <div className="mt-4">
                    <span className="text-xs font-semibold text-green-700 uppercase tracking-wide block mb-2">Signature</span>
                    <img
                      src={jobCompletion.customer_signature_url}
                      alt="Customer signature"
                      className="max-h-20 border border-green-200 rounded-lg"
                    />
                  </div>
                )}
              </div>
            ) : canComplete ? (
              <div className="text-center py-12">
                <Award className="w-16 h-16 text-gray-200 mx-auto mb-4" />
                <p className="text-gray-600 mb-4">This job is ready to be completed</p>
                <button
                  onClick={() => setShowCompletionWizard(true)}
                  className="flex items-center gap-2 px-5 py-2.5 bg-green-600 text-white rounded-lg hover:bg-green-700 font-medium mx-auto"
                >
                  <Award className="w-4 h-4" />
                  Complete Job
                </button>
              </div>
            ) : (
              <div className="text-center py-12">
                <Award className="w-16 h-16 text-gray-200 mx-auto mb-4" />
                <p className="text-gray-500 text-sm">Job not yet completed</p>
              </div>
            )}
          </div>
        )}

        {/* Customer History */}
        {activeTab === 'history' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-gray-900">Previous Work Orders for This Customer</h3>
              <span className="text-sm text-gray-500">{customerHistory.length} found</span>
            </div>

            {customerHistory.length === 0 ? (
              <div className="text-center py-12">
                <History className="w-12 h-12 text-gray-200 mx-auto mb-3" />
                <p className="text-gray-500 text-sm">No previous work orders for this customer</p>
              </div>
            ) : (
              <div className="space-y-3">
                {customerHistory.map((wo: any) => (
                  <div key={wo.id} className="border border-gray-200 rounded-xl p-4 hover:border-gray-300 transition-colors">
                    <div className="flex items-start gap-3 mb-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="font-semibold text-gray-900 text-sm">#{wo.work_order_number}</span>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${
                            wo.status === 'completed' ? 'bg-green-100 text-green-700' :
                            wo.status === 'in_progress' ? 'bg-blue-100 text-blue-700' :
                            wo.status === 'on_hold' ? 'bg-amber-100 text-amber-700' :
                            wo.status === 'cancelled' ? 'bg-red-100 text-red-700' :
                            'bg-gray-100 text-gray-600'
                          }`}>
                            {workOrderOptionLabel(workOrderOptions,'status',wo.status,wo.work_order_status_id)}
                          </span>
                          <span className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded-full text-xs capitalize">
                            {(wo.type || '').replace(/_/g, ' ')}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-gray-800 mb-1">{wo.title}</p>
                        <div className="flex items-center gap-3 text-xs text-gray-500">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {new Date(wo.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                          </span>
                          {wo.technician?.full_name && (
                            <span className="flex items-center gap-1">
                              <User className="w-3 h-3" />
                              {wo.technician.full_name}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {wo.description && (
                      <div className="mt-2 p-3 bg-gray-50 rounded-lg">
                        <p className="text-xs text-gray-700 whitespace-pre-wrap">{wo.description}</p>
                      </div>
                    )}

                    {wo.notes && (
                      <div className="mt-2 p-3 bg-blue-50 rounded-lg border border-blue-100">
                        <div className="text-xs font-semibold text-blue-700 uppercase tracking-wide mb-1">Notes</div>
                        <p className="text-xs text-gray-700 whitespace-pre-wrap">{wo.notes}</p>
                      </div>
                    )}

                    {wo.completion && wo.completion.length > 0 && (
                      <div className="mt-2 p-3 bg-green-50 rounded-lg border border-green-200">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-semibold text-green-700 uppercase tracking-wide">Completion Notes</span>
                          {wo.completion[0].quality_score && (
                            <span className="text-xs font-medium text-green-700">★ {wo.completion[0].quality_score}/5</span>
                          )}
                        </div>
                        <p className="text-xs text-gray-700 whitespace-pre-wrap">{wo.completion[0].completion_notes}</p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Modals */}
      {showPartRequestForm && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl w-full max-w-lg">
            <PartRequestForm
              workOrderId={workOrderId}
              projectId={workOrder.project_id ?? undefined}
              onSuccess={() => { setShowPartRequestForm(false); loadWorkOrderData(); }}
              onCancel={() => setShowPartRequestForm(false)}
            />
          </div>
        </div>
      )}

      {showPhotoCapture && (
        <JobPhotoCapture
          workOrderId={workOrderId}
          context={photoContext}
          onComplete={() => { setShowPhotoCapture(false); setPhotoContext('general'); loadWorkOrderData(); }}
          onCancel={() => { setShowPhotoCapture(false); setPhotoContext('general'); }}
        />
      )}

      {showCompletionWizard && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <JobCompletionWizard
            workOrderId={workOrderId}
            onComplete={() => { setShowCompletionWizard(false); loadWorkOrderData(); }}
            onCancel={() => setShowCompletionWizard(false)}
          />
        </div>
      )}

      {showBillingReview && <CreateInvoiceFromWorkOrderModal preSelectedWorkOrderId={workOrderId} onClose={()=>setShowBillingReview(false)} onSuccess={id=>{setShowBillingReview(false);setBillingInvoiceId(id);loadWorkOrderData();}} />}
      {billingInvoiceId && <InvoiceDetailModal invoiceId={billingInvoiceId} onClose={()=>setBillingInvoiceId(null)} />}
      {showAddPartsModal && (
        <AddPartsModal
          workOrderId={workOrderId}
          projectId={workOrder.project_id ?? undefined}
          onClose={() => setShowAddPartsModal(false)}
          onSuccess={() => { setShowAddPartsModal(false); loadWorkOrderData(); }}
        />
      )}

      {showCreateTaskModal && workOrder.contact && (
        <CreateTaskFromWorkOrderModal
          workOrderId={workOrderId}
          workOrderNumber={workOrder.work_order_number}
          workOrderTitle={workOrder.title}
          contactId={workOrder.contact_id}
          contactName={workOrder.contact.full_name || workOrder.contact.company_name}
          customerSalesRepId={workOrder.customer_sales_rep_id}
          initialTitle={vipFollowUpFinding ? vipFollowUpFinding.description.slice(0, 120) : undefined}
          initialDescription={vipFollowUpFinding ? `VIP Maintenance follow-up\n\n${vipFollowUpFinding.description}\n\nWork Order #${workOrder.work_order_number} - ${workOrder.title}\nCustomer: ${workOrder.contact.full_name || workOrder.contact.company_name}` : undefined}
          compact={!!vipFollowUpFinding}
          onClose={() => { setShowCreateTaskModal(false); setVipFollowUpFinding(null); }}
          onSuccess={async (taskId) => {
            const findingId = vipFollowUpFinding?.id;
            if (findingId && taskId) {
              const { error } = await supabase.rpc('link_vip_follow_up_task', { p_finding_id: findingId, p_task_id: taskId });
              if (error) {
                notify(`Task was created, but the VIP Finding could not be linked: ${error.message}`, { theme: 'blue', tone: 'error' });
                return;
              }
            }
            setShowCreateTaskModal(false);
            setVipFollowUpFinding(null);
            setVipRefreshKey(k => k + 1);
            loadWorkOrderData();
          }}
        />
      )}

      {showContactLogModal && (
        <ContactLogModal
          workOrderId={workOrderId}
          customerName={workOrder.contact?.full_name || workOrder.contact?.company_name || 'Customer'}
          onClose={() => setShowContactLogModal(false)}
          onSaved={() => { setContactLogRefreshKey(k => k + 1); loadWorkOrderData(); }}
        />
      )}

      {/* Link Work Orders Modal */}
      {showLinkModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[80vh] flex flex-col">
            <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-900">Link Work Orders</h2>
                <p className="text-sm text-gray-500 mt-0.5">Select work orders to link with #{workOrder.work_order_number}</p>
              </div>
              <button onClick={() => { setShowLinkModal(false); setSelectedLinkIds([]); }} className="p-2 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              {availableWorkOrders.length === 0 ? (
                <div className="text-center py-8 text-gray-500">
                  <Link className="w-10 h-10 mx-auto mb-3 text-gray-200" />
                  <p className="text-sm">No unlinked work orders found for this customer</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {availableWorkOrders.map(wo => (
                    <label
                      key={wo.id}
                      className={`flex items-center gap-3 p-3 border-2 rounded-xl cursor-pointer transition-all ${
                        selectedLinkIds.includes(wo.id) ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedLinkIds.includes(wo.id)}
                        onChange={(e) => {
                          setSelectedLinkIds(prev =>
                            e.target.checked ? [...prev, wo.id] : prev.filter(id => id !== wo.id)
                          );
                        }}
                        className="w-4 h-4 text-blue-600 rounded"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-gray-900 text-sm">#{wo.work_order_number}</div>
                        <div className="text-xs text-gray-500 truncate">{wo.title}</div>
                        <div className="text-xs text-gray-400 capitalize mt-0.5">{(wo.status || '').replace(/_/g, ' ')}</div>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex gap-3">
              <button
                onClick={() => { setShowLinkModal(false); setSelectedLinkIds([]); }}
                className="flex-1 px-4 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleLinkWorkOrders}
                disabled={selectedLinkIds.length === 0}
                className="flex-1 px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Link {selectedLinkIds.length > 0 ? `(${selectedLinkIds.length} selected)` : ''}
              </button>
            </div>
          </div>
        </div>
      )}

      {showDuplicateModal && <ScheduleWorkOrderModal title="Duplicate work order" organizationId={profile?.organization_id}
        technicians={technicians}
        duplicateDetails={{ hours: workOrder.estimated_hours || 1, description: workOrder.description || '' }}
        initialSchedule={{ date: workOrder.scheduled_date || '', start: workOrder.scheduled_start_time?.slice(0, 5) || '', end: workOrder.scheduled_end_time?.slice(0, 5) || '' }}
        onClose={() => setShowDuplicateModal(false)} onSave={async (schedule, technicianId, requestId, details) => {
          const { error } = await supabase.rpc('create_scheduled_work_order_copy', { p_source_id: workOrderId, p_request_id: requestId, p_tech_id: technicianId, p_date: schedule.date, p_start: schedule.start, p_end: schedule.end, p_estimated_hours: details?.hours, p_description: details?.description });
          if (error) throw new Error(error.message);
          await loadWorkOrderData();
        }} />}
      <footer className="border-t border-gray-200 pt-2 text-xs text-gray-500 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span>Created{workOrder.created_by ? ` by ${auditNames[workOrder.created_by] || 'Unknown user'}` : ''} · {new Date(workOrder.created_at).toLocaleString()}</span>
        {workOrder.updated_at && <span>Last changed{workOrder.updated_by ? ` by ${auditNames[workOrder.updated_by] || 'Unknown user'}` : ''} · {new Date(workOrder.updated_at).toLocaleString()}</span>}
        <span className="font-mono text-gray-400">{workOrder.work_order_number}</span>
        <button type="button" onClick={() => setActiveTab('history')} className="text-blue-600 hover:underline">
          View previous customer work orders
        </button>
      </footer>
      <ConfirmModal
        isOpen={!!confirmModal}
        title={confirmModal?.title || ''}
        message={confirmModal?.message || ''}
        variant="warning"
        onConfirm={() => {
          const fn = confirmModal?.onConfirm;
          setConfirmModal(null);
          if (fn) fn();
        }}
        onCancel={() => setConfirmModal(null)}
      />
    </div>
  );
}
