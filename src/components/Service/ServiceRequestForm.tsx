import { missingContactFields } from '../../lib/contactCompleteness';
import { sendServiceApproval } from '../../lib/serviceApproval';
import { notify } from '../../lib/feedback';
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { AddressAutocomplete } from '../Shared/AddressAutocomplete';
import type { CustomerLocation } from '../Contacts/CustomerLocationSelector';
import { AIFormFill } from '../Shared/AIFormFill';
import { QuickActionModal } from '../Shared/QuickActionModal';
import {
  Search,
  MapPin,
  FileText,
  User,
  Paperclip,
  Plus,
  RotateCcw,
  AlertTriangle,
  Save,
  CheckCircle2,
  Camera,
  Trash2,
  Briefcase,
  ExternalLink
} from 'lucide-react';

interface EditingRequest {
  id: string;
  service_approval_required?: boolean;
  service_terms?: string;
  contact_id: string | null;
  customer_location_id?: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  job_location_address: string;
  job_location_city: string | null;
  job_location_state: string | null;
  job_location_zip: string | null;
  job_description: string;
  billable_type: string;
  billable_by: string;
  billable_by_user_id?: string | null;
  priority: string;
  estimated_duration: string | null;
  requested_date: string | null;
  requested_time: string | null;
  notes: string | null;
  kickback_reason: string | null;
  request_type?: 'service' | 'project' | null;
  project_id?: string | null;
  requested_tech_ids?: string[] | null;
  earliest_date?: string | null;
  customer_contact_instruction?: string;
  warranty_type?: string | null;
  warranty_reference?: string | null;
  warranty_notes?: string | null;
}

interface AIPrefill {
  contactId?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  jobAddress?: string;
  jobCity?: string;
  jobState?: string;
  jobZip?: string;
  jobDescription?: string;
  billableType?: 'billable' | 'warranty';
  priority?: 'normal' | 'urgent';
  estimatedDuration?: string;
  requestedDate?: string;
  requestedTime?: string;
  notes?: string;
}

interface ProjectOption {
  id: string;
  name: string;
  project_number: string;
  status: string;
  job_site_address: any;
  customer_location_id?: string | null;
}

interface ServiceRequestFormProps {
  onClose: () => void;
  onSuccess?: () => void;
  prefilledContactId?: string;
  sourcePhoneVoicemailId?: string;
  editingRequest?: EditingRequest;
  aiPrefill?: AIPrefill | null;
}

const MAX_PHOTOS = 3;

export function ServiceRequestForm({ onClose, onSuccess, prefilledContactId, editingRequest, aiPrefill, sourcePhoneVoicemailId }: ServiceRequestFormProps) {
  const { profile } = useAuth();
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const submissionSucceededRef = useRef(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [showCustomerDetails, setShowCustomerDetails] = useState(false);
  const [showAddressFields, setShowAddressFields] = useState(false);
  const [locations, setLocations] = useState<CustomerLocation[]>([]);
  const [loadingLocations, setLoadingLocations] = useState(false);
  const [locationError, setLocationError] = useState('');
  const locationTouched = useRef(false);
  const [explicitSiteSelected, setExplicitSiteSelected] = useState(false);
  const [searching, setSearching] = useState(false);
  const [technicians, setTechnicians] = useState<{id: string; full_name: string}[]>([]);
  const [technicianSearch, setTechnicianSearch] = useState('');
  const [technicianPickerOpen, setTechnicianPickerOpen] = useState(false);
  const [technicianStatus, setTechnicianStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [technicianRetry, setTechnicianRetry] = useState(0);
  const localToday = new Date();
  const todayDate = `${localToday.getFullYear()}-${String(localToday.getMonth() + 1).padStart(2, '0')}-${String(localToday.getDate()).padStart(2, '0')}`;
  const [salesReps, setSalesReps] = useState<any[]>([]);
  const [warrantyReferences, setWarrantyReferences] = useState<string[]>([]);
  const projectLoadVersion = useRef(0);
  const customerSearchVersion = useRef(0);
  const contactLoadVersion = useRef(0);
  const aiPrefillApplied = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [specificDate, setSpecificDate] = useState(!!(editingRequest?.earliest_date || editingRequest?.requested_date || aiPrefill?.requestedDate));
  const isEditMode = !!editingRequest;
  const [showSuccess, setShowSuccess] = useState(false);

  const [originalContact, setOriginalContact] = useState<{
    company_name: string;
    phone: string;
    email: string;
    street_address: string;
    city: string;
    state: string;
    zip_code: string;
  } | null>(null);
  const [showSaveToContactPrompt, setShowSaveToContactPrompt] = useState(false);
  const [pendingContactUpdates, setPendingContactUpdates] = useState<Record<string, string>>({});
  const [savingToContact, setSavingToContact] = useState(false);

  const [requestType] = useState<'service' | 'project'>(editingRequest?.request_type || 'service');
  const [customerProjects, setCustomerProjects] = useState<ProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(editingRequest?.project_id || '');
  const [loadingProjects, setLoadingProjects] = useState(false);

  const [photos, setPhotos] = useState<File[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  const [formData, setFormData] = useState({
    service_approval_required: editingRequest?.service_approval_required || false,
    service_terms: editingRequest?.service_terms || '',
    contact_id: editingRequest?.contact_id || prefilledContactId || null,
    customer_location_id: editingRequest?.customer_location_id || null as string | null,
    customer_name: editingRequest?.customer_name || '',
    customer_phone: editingRequest?.customer_phone || '',
    customer_email: editingRequest?.customer_email || '',
    job_location_address: editingRequest?.job_location_address || '',
    job_location_city: editingRequest?.job_location_city || '',
    job_location_state: editingRequest?.job_location_state || '',
    job_location_zip: editingRequest?.job_location_zip || '',
    job_description: editingRequest?.job_description || '',
    billable_type: (editingRequest?.billable_type || 'billable') as 'billable' | 'warranty',
    billable_by: (editingRequest?.billable_by || (profile?.role === 'sales' ? 'assigned_sales_rep' : 'dispatch')) as 'admin' | 'dispatch' | 'assigned_sales_rep' | 'other_sales_rep',
    billable_by_user_id: editingRequest?.billable_by_user_id || null as string | null,
    priority: (editingRequest?.priority || 'normal') as 'normal' | 'urgent',
    estimated_duration: editingRequest?.estimated_duration || '',
    requested_date: editingRequest?.requested_date ? editingRequest.requested_date.split('T')[0] : '',
    requested_time: editingRequest?.requested_time || '',
    requested_tech_ids: editingRequest?.requested_tech_ids || [] as string[],
    earliest_date: editingRequest?.earliest_date || '',
    customer_contact_instruction: editingRequest?.customer_contact_instruction || 'dispatch',
    warranty_type: editingRequest?.warranty_type || 'project',
    warranty_reference: editingRequest?.warranty_reference || '',
    warranty_notes: editingRequest?.warranty_notes || '',
    notes: editingRequest?.notes || ''
  });

  useEffect(() => {
    loadSalesReps();
    if (!isEditMode && prefilledContactId) {
      loadContact(prefilledContactId);
    }
    if (isEditMode && editingRequest?.contact_id) {
      setShowNewCustomer(false);
    }
  }, [prefilledContactId, isEditMode]);

  useEffect(() => {
    let active = true;
    setTechnicians([]);
    setTechnicianStatus('loading');
    if (!profile?.id) return;
    async function loadTechnicians() {
      try {
        let query = supabase.from('profiles').select('id, full_name').eq('is_active', true);
        if (profile?.organization_id) query = query.eq('organization_id', profile.organization_id);
        const { data, error } = await query.or('is_technician.eq.true,role.eq.tech').order('full_name');
        if (error) throw error;
        if (active) {
          setTechnicians(data || []);
          setTechnicianStatus('ready');
        }
      } catch {
        if (active) setTechnicianStatus('error');
      }
    }
    void loadTechnicians();
    return () => { active = false; };
  }, [profile?.id, profile?.organization_id, technicianRetry]);

  useEffect(() => {
    if (!aiPrefill || aiPrefillApplied.current || isEditMode) return;
    aiPrefillApplied.current = true;
    if (aiPrefill.requestedDate) setSpecificDate(true);

    setFormData(prev => ({
      ...prev,
      customer_name: aiPrefill.customerName || prev.customer_name,
      customer_phone: aiPrefill.customerPhone || prev.customer_phone,
      customer_email: aiPrefill.customerEmail || prev.customer_email,
      job_location_address: aiPrefill.jobAddress || prev.job_location_address,
      job_location_city: aiPrefill.jobCity || prev.job_location_city,
      job_location_state: aiPrefill.jobState || prev.job_location_state,
      job_location_zip: aiPrefill.jobZip || prev.job_location_zip,
      job_description: aiPrefill.jobDescription || prev.job_description,
      billable_type: aiPrefill.billableType || prev.billable_type,
      priority: aiPrefill.priority || prev.priority,
      estimated_duration: aiPrefill.estimatedDuration || prev.estimated_duration,
      requested_date: aiPrefill.requestedDate || prev.requested_date,
      requested_time: aiPrefill.requestedTime || prev.requested_time,
      notes: aiPrefill.notes || prev.notes,
    }));

    if (aiPrefill.contactId) {
      loadContact(aiPrefill.contactId, aiPrefill);
      setShowNewCustomer(false);
    } else if (aiPrefill.customerName) {
      setShowNewCustomer(true);
      if (aiPrefill.customerName.length >= 2) {
        setSearchQuery(aiPrefill.customerName);
      }
    }
  }, [aiPrefill, isEditMode]);

  useEffect(() => {
    customerSearchVersion.current++;
    setSearchResults([]);
    const delayDebounceFn = setTimeout(() => {
      if (searchQuery.trim().length >= 2) {
        searchContacts();
      } else {
        // Keep the fast-entry form clean until staff actually search.
        // Do not preload or suggest customers on open.
        setSearchResults([]);
        setSearching(false);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery]);

  useEffect(() => {
    projectLoadVersion.current++;
    if (formData.contact_id && requestType === 'project') {
      loadCustomerProjects(formData.contact_id);
    } else {
      setCustomerProjects([]);
      if (!isEditMode) setSelectedProjectId('');
    }
  }, [formData.contact_id, requestType]);

  useEffect(() => {
    let active = true;
    setLocations([]);
    setLocationError('');
    if (!formData.contact_id || (!originalContact && !isEditMode)) {
      setLoadingLocations(false);
      return;
    }
    setLoadingLocations(true);
    supabase.from('customer_locations').select('*')
      .eq('customer_contact_id', formData.contact_id).eq('is_active', true)
      .order('is_default', { ascending: false }).order('name')
      .then(({ data, error }) => {
        if (!active) return;
        setLoadingLocations(false);
        if (error) {
          setLocationError('Unable to load saved sites. Reopen this form to retry.');
          return;
        }
        const next = (data || []) as CustomerLocation[];
        setLocations(next);
        // Existing and AI-supplied request addresses must survive asynchronous loading.
        // The contact address is the default; additional sites require a deliberate choice.
      });
    return () => { active = false; };
  }, [formData.contact_id, originalContact]);

  useEffect(() => {
    let active = true;
    setWarrantyReferences([]);
    if (!formData.contact_id || formData.billable_type !== 'warranty') return;
    const table = formData.warranty_type === 'project' ? 'projects' : formData.warranty_type === 'previous_service' ? 'work_orders' : null;
    if (!table) return;
    supabase.from(table).select(table === 'projects' ? 'id, name, project_number' : 'id, title, work_order_number')
      .eq('contact_id', formData.contact_id).order('created_at', {ascending: false}).limit(50)
      .then(({data}) => { if (active) setWarrantyReferences((data || []).map(row => { const ref = row as {project_number?: string; name?: string; work_order_number?: string; title?: string}; return table === 'projects' ? `${ref.project_number || ''} ${ref.name || ''}`.trim() : `${ref.work_order_number || ''} ${ref.title || ''}`.trim(); })); });
    return () => { active = false; };
  }, [formData.contact_id, formData.billable_type, formData.warranty_type]);

  function selectLocation(site: CustomerLocation | null) {
    locationTouched.current = true;
    setExplicitSiteSelected(true);
    setFormData(prev => ({
      ...prev,
      customer_location_id: site?.id || null,
      job_location_address: site ? [site.street_address, site.address_line_2].filter(Boolean).join(', ') : originalContact?.street_address || '',
      job_location_city: site?.city || (site ? '' : originalContact?.city || ''),
      job_location_state: site?.state || (site ? '' : originalContact?.state || ''),
      job_location_zip: site?.zip_code || (site ? '' : originalContact?.zip_code || ''),
    }));
    setShowAddressFields(false);
  }

  async function loadSalesReps() {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('id, full_name')
        .eq('is_sales_rep', true)
        .eq('is_active', true)
        .order('full_name');

      setSalesReps(data || []);
    } catch (error) {
      console.error('Error loading sales reps:', error);
    }
  }

  async function loadContact(contactId: string, requestDetails?: AIPrefill) {
    const version = ++contactLoadVersion.current;
    try {
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        .eq('id', contactId)
        .single();

      if (error) throw error;
      if (version !== contactLoadVersion.current) return;

      if (data) {
        selectContact(data, requestDetails);
      }
    } catch (error) {
      console.error('Error loading contact:', error);
    }
  }

  async function searchContacts() {
    const version = customerSearchVersion.current;
    setSearching(true);
    try {
      const searchTerm = searchQuery.trim().replace(/[(),%*_]/g, ' ').trim();

      if (searchTerm.length < 2) {
        setSearchResults([]);
        setSearching(false);
        return;
      }

      const { data, error } = await supabase
        .from('contacts')
        .select('id, full_name, first_name, last_name, company_name, phone, email, street_address, city, state, zip_code')
        .or(`first_name.ilike.%${searchTerm}%,last_name.ilike.%${searchTerm}%,full_name.ilike.%${searchTerm}%,company_name.ilike.%${searchTerm}%,phone.ilike.%${searchTerm}%,email.ilike.%${searchTerm}%`)
        .limit(5);

      if (version !== customerSearchVersion.current) return;
      if (error) {
        console.error('Error searching contacts:', error);
        setSearchResults([]);
      } else {
        setSearchResults(data || []);
      }
    } catch (error: any) {
      console.error('Error searching contacts:', error);
      setSearchResults([]);
    } finally {
      if (version === customerSearchVersion.current) setSearching(false);
    }
  }

  async function loadCustomerProjects(contactId: string) {
    const version = projectLoadVersion.current;
    setLoadingProjects(true);
    try {
      const { data, error } = await supabase
        .from('projects')
        .select('id, name, project_number, status, job_site_address, customer_location_id')
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false });

      if (error) throw error;
      if (version !== projectLoadVersion.current) return;
      setCustomerProjects(data || []);

      if (!isEditMode && data && data.length === 1) {
        selectProject(data[0]);
      }
    } catch (error) {
      console.error('Error loading customer projects:', error);
      if (version === projectLoadVersion.current) setCustomerProjects([]);
    } finally {
      if (version === projectLoadVersion.current) setLoadingProjects(false);
    }
  }

  function selectProject(project: ProjectOption) {
    setSelectedProjectId(project.id);
    locationTouched.current = true;
    setFormData(prev => ({ ...prev, customer_location_id: project.customer_location_id || null }));
    const addr = project.job_site_address;
    if (addr && typeof addr === 'object') {
      setFormData(prev => ({
        ...prev,
        job_location_address: addr.street || addr.address || prev.job_location_address,
        job_location_city: addr.city || prev.job_location_city,
        job_location_state: addr.state || prev.job_location_state,
        job_location_zip: addr.zip || addr.zip_code || prev.job_location_zip,
      }));
    }
  }

  function selectContact(contact: any, requestDetails?: AIPrefill) {
    contactLoadVersion.current++;
    setExplicitSiteSelected(false);
    locationTouched.current = requestDetails?.jobAddress !== undefined;
    setShowCustomerDetails(false);
    setShowAddressFields(false);
    setShowNewCustomer(false);
    setOriginalContact({
      company_name: contact.company_name || '',
      phone: contact.phone || '',
      email: contact.email || '',
      street_address: contact.street_address || '',
      city: contact.city || '',
      state: contact.state || '',
      zip_code: contact.zip_code || '',
    });
    setFormData(prev => ({
      ...prev,
      contact_id: contact.id,
      customer_location_id: null,
      customer_name: requestDetails?.customerName ?? (contact.full_name || contact.company_name || ''),
      customer_phone: requestDetails?.customerPhone ?? (contact.phone || ''),
      customer_email: requestDetails?.customerEmail ?? (contact.email || ''),
      job_location_address: requestDetails?.jobAddress ?? (contact.street_address || ''),
      job_location_city: requestDetails?.jobCity ?? (contact.city || ''),
      job_location_state: requestDetails?.jobState ?? (contact.state || ''),
      job_location_zip: requestDetails?.jobZip ?? (contact.zip_code || '')
    }));
    setSearchQuery('');
    setSearchResults([]);
  }

  function handlePhotoSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    const remaining = MAX_PHOTOS - photos.length;
    const toAdd = files.slice(0, remaining);

    if (toAdd.length === 0) return;

    const newPreviews = toAdd.map(f => URL.createObjectURL(f));
    setPhotos(prev => [...prev, ...toAdd]);
    setPhotoPreviews(prev => [...prev, ...newPreviews]);

    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function removePhoto(index: number) {
    URL.revokeObjectURL(photoPreviews[index]);
    setPhotos(prev => prev.filter((_, i) => i !== index));
    setPhotoPreviews(prev => prev.filter((_, i) => i !== index));
  }

  async function uploadPhotos(requestId: string): Promise<string[]> {
    if (photos.length === 0) return [];

    const paths: string[] = [];
    for (let i = 0; i < photos.length; i++) {
      const file = photos[i];
      const ext = file.name.split('.').pop() || 'jpg';
      const fileName = `${requestId}/photo_${i + 1}.${ext}`;
      const { error } = await supabase.storage
        .from('attachments')
        .upload(fileName, file);

      if (error) {
        console.error('Error uploading photo:', error);
      } else {
        paths.push(fileName);
      }
    }
    return paths;
  }

  function getContactUpdates(): Record<string, string> {
    if (!originalContact || !formData.contact_id) return {};
    const updates: Record<string, string> = {};

    if (!originalContact.phone && formData.customer_phone?.trim())
      updates.phone = formData.customer_phone.trim();
    if (!originalContact.email && formData.customer_email?.trim())
      updates.email = formData.customer_email.trim();
    if (!formData.customer_location_id && !originalContact.street_address && formData.job_location_address?.trim())
      updates.street_address = formData.job_location_address.trim();
    if (!formData.customer_location_id && !originalContact.city && formData.job_location_city?.trim())
      updates.city = formData.job_location_city.trim();
    if (!formData.customer_location_id && !originalContact.state && formData.job_location_state?.trim())
      updates.state = formData.job_location_state.trim();
    if (!formData.customer_location_id && !originalContact.zip_code && formData.job_location_zip?.trim())
      updates.zip_code = formData.job_location_zip.trim();

    return updates;
  }

  async function saveUpdatesToContact() {
    if (!formData.contact_id || Object.keys(pendingContactUpdates).length === 0) return;
    setSavingToContact(true);
    try {
      const { error } = await supabase
        .from('contacts')
        .update(pendingContactUpdates)
        .eq('id', formData.contact_id);
      if (error) throw error;
    } catch (err) {
      console.error('Error updating contact:', err);
    } finally {
      setSavingToContact(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || submissionSucceededRef.current) return;
    if (!isEditMode && requestType === 'service' && formData.contact_id && (loadingLocations || locationError || (locations.length > 0 && !explicitSiteSelected))) {
      notify('Select the correct service location before submitting.', { theme: 'blue', tone: 'warning' });
      return;
    }

    if (!formData.customer_name.trim()) {
      notify('Please enter customer name', { theme: 'blue', tone: 'warning' });
      return;
    }

    if ((formData.earliest_date && formData.earliest_date < todayDate) || (formData.requested_date && formData.requested_date < todayDate)) {
      notify('Requested scheduling dates cannot be in the past.', { theme: 'blue', tone: 'warning' });
      return;
    }

    if (formData.earliest_date && formData.requested_date && formData.earliest_date > formData.requested_date) {
      notify('Earliest date must be on or before Need By.', { theme: 'blue', tone: 'warning' });
      return;
    }
    if (showNewCustomer && !formData.customer_phone.trim()) {
      notify('Please enter a phone number for the new customer.', { theme: 'blue', tone: 'warning' });
      return;
    }

    if (!formData.job_description.trim()) {
      notify('Please enter job description', { theme: 'blue', tone: 'warning' });
      return;
    }

    if (requestType === 'project' && !selectedProjectId) {
      notify('Please select a project', { theme: 'blue', tone: 'warning' });
      return;
    }

    if (formData.service_approval_required && (!formData.customer_email.trim() || !formData.service_terms.trim())) {
      notify('Customer email and service rates/terms are required.', { theme: 'blue', tone: 'warning' });
      return;
    }

    // Check if the user added info that was missing from the contact record
    if (!isEditMode && formData.contact_id && originalContact) {
      const updates = getContactUpdates();
      if (Object.keys(updates).length > 0) {
        setPendingContactUpdates(updates);
        setShowSaveToContactPrompt(true);
        return;
      }
    }

    await submitForm();
  }

  async function deliverApproval(id: string) {
    try { await sendServiceApproval(id); }
    catch (error) { notify(`Request saved and held for customer action. Email needs attention: ${(error as Error).message}. Send it again from the service queue.`, {theme:'blue',tone:'warning'}); }
  }

  async function submitForm() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    submissionSucceededRef.current = false;
    setLoading(true);

    try {
      if (!profile?.id) {
        notify('You must be logged in to submit a work order request.', { theme: 'blue', tone: 'warning' });
        setLoading(false);
        return;
      }

      let billableByUserId = formData.billable_by_user_id || null;
      if (formData.billable_by === 'assigned_sales_rep' && !billableByUserId) {
        billableByUserId = profile?.id || null;
      }

      const isProject = requestType === 'project';
      const billableType = isProject ? 'billable' : formData.billable_type;
      const billableBy = isProject ? 'admin' : formData.billable_by;
      const billableByUserIdFinal = isProject ? null : billableByUserId;

      if (isEditMode && editingRequest) {
        const { error } = await supabase
          .from('service_requests')
          .update({
            service_approval_required: formData.service_approval_required,
            service_terms: formData.service_terms,
            customer_location_id: formData.customer_location_id,
            customer_name: formData.customer_name,
            customer_phone: formData.customer_phone || null,
            customer_email: formData.customer_email || null,
            job_location_address: formData.job_location_address,
            job_location_city: formData.job_location_city || null,
            job_location_state: formData.job_location_state || null,
            job_location_zip: formData.job_location_zip || null,
            job_description: formData.job_description,
            billable_type: billableType,
            billable_by: billableBy,
            billable_by_user_id: billableByUserIdFinal,
            priority: formData.priority,
            estimated_duration: formData.estimated_duration || null,
            requested_date: formData.requested_date || null,
            requested_time: formData.requested_time || null,
            requested_tech_ids: formData.requested_tech_ids,
            earliest_date: formData.earliest_date || null,
            customer_contact_instruction: formData.customer_contact_instruction,
            warranty_type: billableType === 'warranty' ? formData.warranty_type : null,
            warranty_reference: billableType === 'warranty' ? formData.warranty_reference || null : null,
            warranty_notes: billableType === 'warranty' ? formData.warranty_notes || null : null,
            notes: formData.notes || null,
            status: 'open',
            kickback_reason: null,
            kicked_back_by: null,
            kicked_back_at: null,
            updated_at: new Date().toISOString()
          })
          .eq('id', editingRequest.id);

        if (error) throw error;

        submissionSucceededRef.current = true;
        if (formData.service_approval_required) {
          try {
            await deliverApproval(editingRequest.id);
          } catch (approvalError) {
            console.error('Service request updated, but approval delivery failed:', approvalError);
            notify('Service request updated, but approval delivery failed. Please retry approval from the request.', { theme: 'blue', tone: 'warning' });
          }
        }
        if (onSuccess) onSuccess();
        onClose();
        return;
      }

      let finalContactId = formData.contact_id;

      if (!finalContactId && showNewCustomer) {
        const { data: newContact, error: contactError } = await supabase
          .from('contacts')
          .insert({
            full_name: formData.customer_name,
            phone: formData.customer_phone || null,
            email: formData.customer_email || null,
            street_address: formData.job_location_address,
            city: formData.job_location_city || null,
            state: formData.job_location_state || null,
            zip_code: formData.job_location_zip || null,
            created_by: profile.id
          })
          .select()
          .single();

        if (contactError) {
          console.error('Error creating contact:', contactError);
          throw new Error(`Failed to create contact: ${contactError.message}`);
        }
        finalContactId = newContact.id;
      }

      if (!finalContactId) {
        notify('Please select an existing customer or use "Create New Customer" option.', { theme: 'blue', tone: 'warning' });
        setLoading(false);
        return;
      }

      const { data: serviceRequest, error: requestError } = await supabase
        .from('service_requests')
        .insert({
          service_approval_required: formData.service_approval_required,
          service_terms: formData.service_terms,
          created_by: profile.id,
          contact_id: finalContactId || null,
          customer_location_id: formData.customer_location_id,
          customer_name: formData.customer_name,
          customer_phone: formData.customer_phone || null,
          customer_email: formData.customer_email || null,
          job_location_address: formData.job_location_address,
          job_location_city: formData.job_location_city || null,
          job_location_state: formData.job_location_state || null,
          job_location_zip: formData.job_location_zip || null,
          job_description: formData.job_description,
          billable_type: billableType,
          billable_by: billableBy,
          billable_by_user_id: billableByUserIdFinal,
          priority: formData.priority,
          estimated_duration: formData.estimated_duration || null,
          requested_date: formData.requested_date || null,
          requested_time: formData.requested_time || null,
          requested_tech_ids: formData.requested_tech_ids,
          earliest_date: formData.earliest_date || null,
          customer_contact_instruction: formData.customer_contact_instruction,
          warranty_type: billableType === 'warranty' ? formData.warranty_type : null,
          warranty_reference: billableType === 'warranty' ? formData.warranty_reference || null : null,
          warranty_notes: billableType === 'warranty' ? formData.warranty_notes || null : null,
          notes: formData.notes || null,
          offline_created: !navigator.onLine,
          synced_at: navigator.onLine ? new Date().toISOString() : null,
          source_type: 'staff_form',
          ...(sourcePhoneVoicemailId ? { source_phone_voicemail_id: sourcePhoneVoicemailId } : {}),
          request_type: requestType,
          project_id: isProject ? selectedProjectId : null,
          attachments: [] as any[]
        })
        .select()
        .single();

      if (requestError) {
        console.error('Error creating work order request:', requestError);
        throw new Error(`Failed to create work order request: ${requestError.message}`);
      }

      // The request is committed. Never allow a retry to insert a duplicate if
      // optional follow-up work (approval email or photo upload) fails.
      submissionSucceededRef.current = true;
      if (formData.service_approval_required) {
        try {
          await deliverApproval(serviceRequest.id);
        } catch (approvalError) {
          console.error('Service request saved, but approval delivery failed:', approvalError);
          notify('Service request saved, but the approval could not be delivered. Please retry approval from the request.', { theme: 'blue', tone: 'warning' });
        }
      }

      // Upload photos if any
      if (photos.length > 0 && serviceRequest?.id) {
        setUploadingPhotos(true);
        try {
          const photoPaths = await uploadPhotos(serviceRequest.id);
          if (photoPaths.length > 0) {
            const { error: attachmentError } = await supabase
              .from('service_requests')
              .update({ attachments: photoPaths })
              .eq('id', serviceRequest.id);
            if (attachmentError) throw attachmentError;
          }
          const failedCount = photos.length - photoPaths.length;
          if (failedCount > 0) {
            notify(`Service request saved. ${failedCount} of ${photos.length} photos could not be attached.`, { theme: 'blue', tone: 'warning' });
          }
        } catch (photoError) {
          console.error('Service request saved, but photo upload failed:', photoError);
          notify('Service request saved, but photos could not be attached.', { theme: 'blue', tone: 'warning' });
        } finally {
          setUploadingPhotos(false);
        }
      }

      submissionSucceededRef.current = true;
      setShowSuccess(true);
      setTimeout(() => {
        if (serviceRequest?.id) {
          window.sessionStorage.setItem('mjv-new-service-request', serviceRequest.id);
          window.dispatchEvent(new CustomEvent('mjv-service-request-created', { detail: serviceRequest.id }));
        }
        if (onSuccess) onSuccess();
        onClose();
      }, 900);
    } catch (error: any) {
      console.error('Error submitting work order request:', error);
      const errorMessage = error?.message || 'Unknown error occurred';
      notify(`Failed to submit work order request: ${errorMessage}`, { theme: 'blue', tone: 'error' });
    } finally {
      if (!submissionSucceededRef.current) submittingRef.current = false;
      setLoading(false);
    }
  }

  const isValid = formData.customer_name.trim() && formData.job_description.trim() && (!showNewCustomer || formData.customer_phone.trim()) &&
    (requestType === 'service' || selectedProjectId);

  return (
    <>
    <QuickActionModal
      responsiveQuickAction
      title={isEditMode ? 'Update & Resubmit' : 'Work Order Request'}
      subtitle={isEditMode ? 'Address feedback, then resubmit for review' : 'Request service or project work'}
      icon={isEditMode ? <RotateCcw className="w-5 h-5 text-primary" /> : <FileText className="w-5 h-5 text-primary" />}
      accentColor={isEditMode ? 'from-amber-600 to-orange-700' : 'from-blue-600 to-cyan-700'}
      onClose={() => { if (!submittingRef.current) onClose(); }}
      scrollBody={false}
      mobilePageScroll
      wide
      showSuccess={showSuccess}
      successMessage="Service request created successfully."
    >
        <form onSubmit={handleSubmit} className="flex flex-col lg:flex-1 min-h-0 min-w-0 lg:overflow-hidden">
        <div className="service-request-compact qam-scroll lg:overflow-y-auto min-h-0 min-w-0 lg:flex-1 p-3 sm:p-4 lg:py-2 space-y-2.5 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-x-4 lg:gap-y-2 lg:items-start">
          <div className="lg:col-span-2">
          <div className="space-y-2 lg:space-y-0 lg:flex lg:items-center lg:justify-between [&>div]:mb-0">
          {!isEditMode && <AIFormFill kind="service" onFill={prefill => { if (prefill.contactId) { loadContact(prefill.contactId, prefill); setShowNewCustomer(false); } else if (prefill.customerName) { setShowNewCustomer(true); setSearchQuery(prefill.customerName); } setFormData(previous => ({ ...previous, customer_name: prefill.customerName ?? previous.customer_name, customer_phone: prefill.customerPhone ?? previous.customer_phone, customer_email: prefill.customerEmail ?? previous.customer_email, job_location_address: prefill.jobAddress ?? previous.job_location_address, job_location_city: prefill.jobCity ?? previous.job_location_city, job_location_state: prefill.jobState ?? previous.job_location_state, job_location_zip: prefill.jobZip ?? previous.job_location_zip, job_description: prefill.jobDescription ?? previous.job_description, priority: prefill.priority === 'normal' || prefill.priority === 'urgent' ? prefill.priority : previous.priority, notes: prefill.notes ?? previous.notes })); }} />}

          {!isEditMode&&<p className="text-sm text-secondary">For remaining project work, use the <a href="/?tab=punchlist" target="_blank" rel="noopener noreferrer" className="text-info underline">Project Punchlist</a>.</p>}
          </div>

          {/* Kickback reason banner (edit mode only) */}
          {isEditMode && editingRequest?.kickback_reason && (
            <div className="flex items-start gap-3 bg-amber-950/40 border border-amber-700/50 rounded-lg p-4">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-semibold text-amber-300 mb-1">Manager Feedback — Please Address Before Resubmitting</div>
                <p className="text-sm text-amber-400 leading-relaxed">{editingRequest.kickback_reason}</p>
              </div>
            </div>
          )}

          </div>
          <div className="min-w-0 space-y-2.5">
          {/* Customer Section */}
          <div className="space-y-3 lg:space-y-2">
            <h3 className="font-semibold text-primary flex items-center gap-2">
              <User className="w-5 h-5" />
              Customer
            </h3>

            {!isEditMode && !formData.contact_id && !showNewCustomer && (
              <>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-muted" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, company, phone, or email..."
                    className="w-full pl-10 pr-4 h-11 bg-surface border-2 border-blue-500/60 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-base text-primary placeholder-gray-500"
                  />
                </div>

                {(searching || searchQuery.trim().length >= 2) && (
                <div className="rounded-lg border border-subtle bg-surface">
                {searching && (
                  <div className="text-center py-4 text-muted">
                    <div className="animate-spin inline-block w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full"></div>
                    <p className="mt-2">Searching...</p>
                  </div>
                )}

                {!searching && searchResults.length > 0 && (
                  <div className="bg-surface">
                    <div className="bg-blue-900/40 px-3 py-2 border-b border-blue-500/40">
                      <p className="text-sm text-blue-300 font-medium">Found {searchResults.length} customer{searchResults.length !== 1 ? 's' : ''}</p>
                    </div>
                    {searchResults.map(contact => (
                      <button
                        key={contact.id}
                        type="button"
                        onClick={() => selectContact(contact)}
                        className="w-full text-left p-3 hover:bg-elevated border-b border-subtle last:border-b-0 transition-colors"
                      >
                        <p className="font-medium text-primary">
                          {contact.full_name || contact.company_name || 'Unnamed Contact'}
                        </p>
                        {contact.company_name && contact.full_name && (
                          <p className="text-sm text-muted">{contact.company_name}</p>
                        )}
                        <p className="text-sm text-muted">{contact.phone || 'No phone'}</p>
                      </button>
                    ))}
                  </div>
                )}

                {!searching && searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                  <div className="text-center py-4 text-muted border border-dashed border-strong rounded-lg">
                    <p>No customers found matching "{searchQuery}"</p>
                    <p className="text-sm mt-1">Try a different search or create a new customer below</p>
                  </div>
                )}

                </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowNewCustomer(true)}
                  className="w-fit min-h-9 px-2 rounded-lg text-sm text-blue-400 hover:bg-elevated transition-colors flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  New Customer
                </button>
              </>
            )}

            {(formData.contact_id || showNewCustomer || isEditMode) && (
              <>
                {formData.contact_id && (
                  <div className="rounded-lg border border-subtle bg-surface p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-1">
                        <p className="min-w-0 truncate font-semibold text-primary">{formData.customer_name || 'Loading customer…'}</p>
                        <a href={`/?tab=contacts&contactId=${encodeURIComponent(formData.contact_id)}`} target="_blank" rel="noopener noreferrer" title="Open master customer record" aria-label="Open master customer record in a new tab" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-blue-500 hover:bg-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        </a>
                      </div>
                      {!isEditMode && <button type="button" className="shrink-0 min-h-10 text-sm text-blue-500" onClick={() => {
                        contactLoadVersion.current++;
                        locationTouched.current = false;
                        setOriginalContact(null);
                        setShowCustomerDetails(false);
                        setShowAddressFields(false);
                        setFormData(prev => ({ ...prev, contact_id: null, customer_location_id: null, customer_name: '', customer_phone: '', customer_email: '', job_location_address: '', job_location_city: '', job_location_state: '', job_location_zip: '' }));
                      }}>Change</button>}
                    </div>
                    <div aria-label="Request customer details" className="flex flex-col lg:flex-row lg:flex-wrap gap-x-3 gap-y-1 text-sm lg:text-xs text-secondary break-words">
                      {originalContact?.company_name && originalContact.company_name !== formData.customer_name && <p>{originalContact.company_name}</p>}
                      <p>{formData.customer_phone ? <a className="inline-flex min-h-9 lg:min-h-6 items-center text-blue-500 underline" href={`tel:${formData.customer_phone}`}>{formData.customer_phone}</a> : 'No phone on file'}</p>
                      <p>{formData.customer_email ? <a className="inline-flex min-h-9 lg:min-h-6 items-center text-blue-500 underline break-all" href={`mailto:${formData.customer_email}`}>{formData.customer_email}</a> : 'No email on file'}</p>
                      <p className="w-full"><span className="font-medium">Service address: </span>{[formData.job_location_address, formData.job_location_city, formData.job_location_state, formData.job_location_zip].filter(Boolean).join(', ') || 'No service address on file'}</p>
                    </div>
                    {missingContactFields({ full_name: formData.customer_name, phone: formData.customer_phone, email: formData.customer_email, street_address: formData.job_location_address, city: formData.job_location_city, state: formData.job_location_state, zip_code: formData.job_location_zip }).length > 0 && <p className="mt-1 text-xs text-amber-400">Incomplete contact — missing: {missingContactFields({ full_name: formData.customer_name, phone: formData.customer_phone, email: formData.customer_email, street_address: formData.job_location_address, city: formData.job_location_city, state: formData.job_location_state, zip_code: formData.job_location_zip }).join(', ')}</p>}
                    <div className="flex flex-wrap items-center gap-x-4">
                    <button type="button" aria-expanded={showCustomerDetails} onClick={() => setShowCustomerDetails(value => !value)} className="min-h-10 lg:min-h-6 text-sm text-blue-500">
                      {showCustomerDetails ? 'Hide request contact details' : 'Edit request contact details'}
                    </button>
                    </div>
                  </div>
                )}

                {showNewCustomer && !formData.contact_id && (
                  <div className="bg-blue-950/40 border border-blue-700/50 rounded-lg px-3 py-1 flex items-center justify-between">
                    <span className="text-blue-400 font-medium">
                      Creating New Customer
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewCustomer(false);
                        setFormData(prev => ({
                          ...prev,
                          customer_name: '',
                          customer_phone: '',
                          customer_email: '',
                          job_location_address: '',
                          job_location_city: '',
                          job_location_state: '',
                          job_location_zip: ''
                        }));
                      }}
                      className="text-sm text-blue-400 hover:text-blue-300 underline"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {(!formData.contact_id || showCustomerDetails) && <div className="space-y-3 lg:space-y-2">
                <input
                  type="text"
                  value={formData.customer_name}
                  onChange={(e) => setFormData(prev => ({ ...prev, customer_name: e.target.value }))}
                  placeholder="Customer Name *"
                  required
                  className="w-full px-3 py-2 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-base text-primary placeholder-gray-500"
                />
                <div className="grid grid-cols-2 gap-2">
                  <div className="relative">
                    <input
                      type="tel"
                      value={formData.customer_phone}
                      onChange={(e) => setFormData(prev => ({ ...prev, customer_phone: e.target.value }))}
                      placeholder="Phone"
                      className={`w-full px-3 py-2 bg-surface border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder:text-muted ${
                        originalContact && !originalContact.phone && formData.customer_phone?.trim()
                          ? 'border-emerald-500'
                          : 'border-strong'
                      }`}
                    />
                    {originalContact && !originalContact.phone && formData.customer_phone?.trim() && (
                      <span className="absolute -top-2 right-2 text-xs bg-emerald-900 text-emerald-300 font-medium px-1.5 py-0.5 rounded-full border border-emerald-600">new</span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type="email"
                      value={formData.customer_email}
                      onChange={(e) => setFormData(prev => ({ ...prev, customer_email: e.target.value }))}
                      placeholder="Email"
                      className={`w-full px-3 py-2 bg-surface border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder:text-muted ${
                        originalContact && !originalContact.email && formData.customer_email?.trim()
                          ? 'border-emerald-500'
                          : 'border-strong'
                      }`}
                    />
                    {originalContact && !originalContact.email && formData.customer_email?.trim() && (
                      <span className="absolute -top-2 right-2 text-xs bg-emerald-900 text-emerald-300 font-medium px-1.5 py-0.5 rounded-full border border-emerald-600">new</span>
                    )}
                  </div>
                </div>
                </div>}
              </>
            )}
          </div>

          {/* Project Selector (Project mode only) */}
          {requestType === 'project' && formData.contact_id && !isEditMode && (
            <div className="space-y-3 lg:space-y-2 border-t border-subtle pt-4">
              <h3 className="font-semibold text-primary flex items-center gap-2">
                <Briefcase className="w-5 h-5" />
                Project
              </h3>
              {loadingProjects ? (
                <div className="text-center py-4 text-muted">
                  <div className="animate-spin inline-block w-6 h-6 border-2 border-emerald-500 border-t-transparent rounded-full"></div>
                  <p className="mt-2">Loading projects...</p>
                </div>
              ) : customerProjects.length === 0 ? (
                <div className="text-center py-4 text-muted border border-dashed border-strong rounded-lg">
                  <p>No projects found for this customer.</p>
                  <p className="text-sm mt-1">Select a different customer or create a project first.</p>
                </div>
              ) : (
                <select
                  value={selectedProjectId}
                  onChange={(e) => {
                    const proj = customerProjects.find(p => p.id === e.target.value);
                    if (proj) selectProject(proj);
                    else setSelectedProjectId(e.target.value);
                  }}
                  className="w-full px-3 py-2.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-primary"
                >
                  <option value="">Select a project *</option>
                  {customerProjects.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.project_number}) — {p.status}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

<details open={!isEditMode && requestType === 'service' && locations.length > 0 && !explicitSiteSelected ? true : undefined} className="border-t border-subtle pt-2"><summary className="min-h-11 lg:min-h-9 cursor-pointer text-sm text-secondary">{formData.contact_id ? 'Change job site or address' : '+ Location (optional)'}</summary>
          {/* Location Section */}
          <div className="space-y-3 lg:space-y-2">
            <h3 className="font-semibold text-primary flex items-center gap-2">
              <MapPin className="w-5 h-5" />
              Job Location
            </h3>
            {formData.contact_id && (
              <div className="space-y-2">
                {/* Reserve one row while sites load so the description stays in place. */}
                <div className="min-h-11">
                  {loadingLocations ? <p className="text-sm text-muted py-3">Loading sites…</p> : locations.length > 0 ? (
                    <select aria-label="Job site" value={!isEditMode && requestType === 'service' && !explicitSiteSelected ? '__choose__' : formData.customer_location_id || ''} disabled={requestType === 'project' && !!selectedProjectId}
                      onChange={event => selectLocation(locations.find(site => site.id === event.target.value) || null)}
                      className="w-full min-w-0 px-3 py-2.5 bg-surface border border-strong rounded-lg text-base text-primary">
                      {formData.customer_location_id && !locations.some(site => site.id === formData.customer_location_id) && <option value={formData.customer_location_id}>Current request site</option>}
                      {!isEditMode && requestType === 'service' && <option value="__choose__" disabled>Select service location (required)</option>}
                      <option value="">Customer address (Default)</option>
                      {locations.map(site => <option key={site.id} value={site.id}>{site.name} — {site.street_address}, {site.city}</option>)}
                    </select>
                  ) : <p className="text-sm font-medium text-secondary py-3">Customer address</p>}
                </div>
                <p className="min-h-10 text-sm text-secondary break-words">{[formData.job_location_address, formData.job_location_city, formData.job_location_state, formData.job_location_zip].filter(Boolean).join(', ') || 'Add a job address to continue.'}</p>
                {locationError && <p role="alert" className="text-sm text-amber-500">{locationError}</p>}
                <button type="button" aria-expanded={showAddressFields} className="min-h-10 text-sm text-blue-500" onClick={() => { locationTouched.current = true; setShowAddressFields(value => !value); }}>
                  {showAddressFields ? 'Hide address fields' : 'Edit job address'}
                </button>
              </div>
            )}
            {(!formData.contact_id || showAddressFields || !formData.job_location_address) && <div className="space-y-3 lg:space-y-2">
            <div className="relative">
              <AddressAutocomplete
                value={formData.job_location_address} mapAddress={{ city: formData.job_location_city, state: formData.job_location_state, zip: formData.job_location_zip }}
                onChange={(address, components) => {
                  locationTouched.current = true;
                  setFormData(prev => ({
                    ...prev,
                    customer_location_id: null,
                    job_location_address: address,
                    job_location_city: components ? components.city || '' : prev.job_location_city,
                    job_location_state: components ? components.state || '' : prev.job_location_state,
                    job_location_zip: components ? components.zip || '' : prev.job_location_zip
                  }));
                }}
                placeholder="Street Address (optional)"
                className={`w-full px-3 py-2 bg-surface border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder:text-muted ${
                  originalContact && !originalContact.street_address && formData.job_location_address?.trim()
                    ? 'border-emerald-500'
                    : 'border-strong'
                }`}
              />
              {originalContact && !originalContact.street_address && formData.job_location_address?.trim() && (
                <span className="absolute -top-2 right-2 text-xs bg-emerald-900 text-emerald-300 font-medium px-1.5 py-0.5 rounded-full border border-emerald-600">new</span>
              )}
            </div>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)] gap-2">
              <input
                type="text"
                value={formData.job_location_city}
                onChange={(e) => setFormData(prev => ({ ...prev, customer_location_id: null, job_location_city: e.target.value }))}
                placeholder="City"
                className="w-full px-3 py-2.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder-gray-500"
              />
              <input
                type="text"
                value={formData.job_location_state}
                onChange={(e) => setFormData(prev => ({ ...prev, customer_location_id: null, job_location_state: e.target.value }))}
                placeholder="State"
                className="w-full px-3 py-2.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder-gray-500"
              />
              <input
                type="text"
                value={formData.job_location_zip}
                onChange={(e) => setFormData(prev => ({ ...prev, customer_location_id: null, job_location_zip: e.target.value }))}
                placeholder="ZIP"
                className="w-full px-3 py-2.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder-gray-500"
              />
            </div>
            </div>}
          </div>

</details>
          {/* Job Description */}
          <div className="space-y-3 lg:space-y-2">
            <h3 className="font-semibold text-primary flex items-center gap-2">
              <FileText className="w-5 h-5" />
              What do they need?
            </h3>
            <textarea
              value={formData.job_description}
              onChange={(e) => setFormData(prev => ({ ...prev, job_description: e.target.value }))}
              placeholder="What needs to be done? *"
              required
              rows={2}
              className="w-full px-3 py-2.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-lg text-primary placeholder-gray-500 resize-none"
            />
          </div>

          {requestType === 'service' && formData.service_approval_required && <div className="space-y-2 border-t border-subtle pt-3">
            <label className="block text-sm text-primary">Service rates and terms<textarea required maxLength={20000} rows={2} value={formData.service_terms} onChange={e=>setFormData(prev=>({...prev,service_terms:e.target.value}))} placeholder="Labor rate, trip charge, minimum charge, and applicable service terms" className="block w-full mt-1 rounded-lg border border-subtle bg-canvas p-3" /></label>
            <p className="text-xs text-muted">Included in the customer email. No payment is collected now.</p>
          </div>}
          <details className="border-t border-subtle pt-3"><summary className="min-h-11 cursor-pointer text-primary">+ Details · notes, photos</summary><div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-secondary mb-2">Message to Scheduling (Internal Only)</label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                placeholder="Example: Customer is out of town until next Friday. Call to schedule after they return."
                rows={3}
                className="w-full px-3 py-2.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-primary placeholder-gray-500 resize-none"
              />
            </div>
          </div>

          {/* Photo Upload (both modes, max 3) */}
          <div className="space-y-3 lg:space-y-2 border-t border-subtle pt-4">
            <h3 className="font-semibold text-primary flex items-center gap-2">
              <Camera className="w-5 h-5" />
              Photos (Optional, up to {MAX_PHOTOS})
            </h3>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotoSelect}
              disabled={photos.length >= MAX_PHOTOS}
              className="hidden"
            />
            {photoPreviews.length > 0 && (
              <div className="grid grid-cols-3 gap-3">
                {photoPreviews.map((preview, i) => (
                  <div key={i} className="relative group">
                    <img src={preview} alt={`Photo ${i + 1}`} className="w-full h-24 object-cover rounded-lg border border-strong" />
                    <button
                      type="button"
                      onClick={() => removePhoto(i)}
                      className="absolute top-1 right-1 bg-red-600/80 hover:bg-red-600 text-primary rounded-full p-1 transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {photos.length < MAX_PHOTOS && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-3 border border-dashed border-strong rounded-lg text-muted hover:border-blue-500 hover:text-blue-400 transition-colors flex items-center justify-center gap-2"
              >
                <Paperclip className="w-5 h-5" />
                {photos.length === 0 ? 'Attach Photos' : `Add More (${photos.length}/${MAX_PHOTOS})`}
              </button>
            )}
            {photos.length >= MAX_PHOTOS && (
              <p className="text-xs text-muted text-center">Maximum {MAX_PHOTOS} photos reached.</p>
            )}
          </div>

</details>
          </div>
          <div className="min-w-0 space-y-2 lg:space-y-1 lg:border-l lg:border-subtle lg:pl-6">
            <h3 className="font-semibold text-primary">Request Details</h3>
          <div className="grid grid-cols-3 gap-2">
            <select aria-label="Request type" value={requestType} disabled className="min-w-0 min-h-11 rounded-lg bg-surface border border-strong text-base text-primary px-2"><option value="service">Service</option>{isEditMode&&<option value="project">Project</option>}</select>
            <select aria-label="Priority" value={formData.priority} onChange={e => setFormData(prev => ({...prev, priority: e.target.value as 'normal' | 'urgent'}))} className="min-w-0 min-h-11 rounded-lg bg-surface border border-strong text-base text-primary px-2"><option value="normal">Normal</option><option value="urgent">Urgent</option></select>
            <select aria-label="Billing type" value={formData.billable_type} onChange={e => setFormData(prev => ({...prev, billable_type: e.target.value as 'billable' | 'warranty'}))} className="min-w-0 min-h-11 rounded-lg bg-surface border border-strong text-base text-primary px-2"><option value="billable">Billable</option><option value="warranty">Warranty</option></select>
          </div>
          {formData.billable_type === 'warranty' && <div className="grid grid-cols-2 gap-1.5">
            <label className="sr-only" htmlFor="request-warranty-type">Warranty for</label>
            <select id="request-warranty-type" value={formData.warranty_type} onChange={e => setFormData(prev => ({...prev, warranty_type: e.target.value, warranty_reference: ''}))} className="min-w-0 w-full min-h-11 bg-surface border border-strong rounded-lg text-base text-primary px-2"><option value="project">Project</option><option value="previous_service">Previous Service</option><option value="equipment">Equipment</option><option value="other">Other</option></select>
            <datalist id="service-request-warranty-references">{warrantyReferences.map(value => <option key={value} value={value} />)}</datalist>
            <input list="service-request-warranty-references" aria-label="Warranty reference" placeholder="Reference" value={formData.warranty_reference} onChange={e => setFormData(prev => ({...prev, warranty_reference: e.target.value}))} className="min-w-0 w-full px-2 py-2 bg-surface border border-strong rounded-lg text-base text-primary" />
            <textarea rows={1} aria-label="Warranty reason" placeholder="Why is this warranty?" value={formData.warranty_notes} onChange={e => setFormData(prev => ({...prev, warranty_notes: e.target.value}))} className="col-span-2 w-full p-2 bg-surface border border-strong rounded-lg text-base text-primary" />
          </div>}
<div className="space-y-2">
          {/* Billable By (Service mode only) */}
          {requestType === 'service' && (
            <div className="space-y-1">
              <label htmlFor="request-billable-by" className="block text-sm font-medium text-secondary">Billable By</label>
              <select
                id="request-billable-by"
                value={formData.billable_by}
                onChange={(e) => setFormData(prev => ({ ...prev, billable_by: e.target.value as any }))}
                className="w-full px-3 py-2.5 lg:py-1.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-primary"
              >
                <option value="admin">Admin</option>
                <option value="dispatch">Dispatch</option>
                <option value="assigned_sales_rep">Assigned Sales Rep (Me)</option>
                <option value="other_sales_rep">Other Sales Rep</option>
              </select>

              {formData.billable_by === 'other_sales_rep' && (
                <select
                  value={formData.billable_by_user_id || ''}
                  onChange={(e) => setFormData(prev => ({ ...prev, billable_by_user_id: e.target.value || null }))}
                  className="w-full px-3 py-2.5 lg:py-1.5 bg-surface border border-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-primary"
                >
                  <option value="">Select Sales Rep</option>
                  {salesReps.map(rep => (
                    <option key={rep.id} value={rep.id}>{rep.full_name}</option>
                  ))}
                </select>
              )}
            </div>
          )}

</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:gap-1 min-w-0">
            <label className="block min-w-0 space-y-1 lg:space-y-0.5 sm:col-span-2">
              <span className="text-sm font-medium text-secondary">Customer Contact</span>
              <select aria-label="Customer contact responsibility" value={formData.customer_contact_instruction} onChange={e => setFormData(prev => ({ ...prev, customer_contact_instruction: e.target.value }))} className="w-full min-w-0 h-11 lg:h-9 px-2 bg-surface border border-strong rounded-lg text-base text-primary">
                <option value="dispatch">Dispatch contacts customer</option>
                <option value="already_contacted">Customer already contacted</option>
                <option value="requester">I will contact customer</option>
              </select>
            </label>
            <div className="relative min-w-0 space-y-1 lg:space-y-0.5 sm:col-span-2" onKeyDown={e => { if (e.key === 'Escape' && technicianPickerOpen) { e.stopPropagation(); setTechnicianPickerOpen(false); } }}>
              <label id="service-tech-label" className="block text-sm font-medium text-secondary">Preferred technicians (optional)</label>
              <button type="button" aria-labelledby="service-tech-label service-tech-summary" aria-expanded={technicianPickerOpen} aria-controls="service-tech-options" onClick={() => { setTechnicianPickerOpen(open => !open); setTechnicianSearch(''); }} className="flex w-full min-h-11 lg:min-h-9 items-center justify-between gap-2 rounded-lg border border-strong bg-surface px-3 text-left text-primary">
                <span id="service-tech-summary" className="min-w-0 break-words py-1">{formData.requested_tech_ids.length ? formData.requested_tech_ids.map(id => technicians.find(t => t.id === id)?.full_name || 'Technician').join(', ') : 'Any available technician'}</span>
                <span aria-hidden="true">⌄</span>
              </button>
              {technicianPickerOpen && <div id="service-tech-options" className="rounded-lg border border-strong bg-canvas p-2 space-y-2">
                <input id="service-tech-search" aria-label="Search technicians" type="search" value={technicianSearch} onChange={e => setTechnicianSearch(e.target.value)} placeholder="Search technicians" className="w-full min-h-11 px-3 bg-surface border border-strong rounded-lg text-base text-primary" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1" role="group" aria-label="Preferred technician choices">
                  <button type="button" aria-pressed={formData.requested_tech_ids.length === 0} onClick={() => { setFormData(prev => ({ ...prev, requested_tech_ids: [] })); }} className="sm:col-span-2 block w-full text-left rounded-md px-2 py-2 text-sm text-primary">Any available technician</button>
                  {technicianStatus === 'loading' && <p role="status" className="p-2 text-sm text-muted">Loading technicians…</p>}
                  {technicianStatus === 'error' && <div role="alert" className="p-2 text-sm">Unable to load technicians. <button type="button" onClick={() => setTechnicianRetry(n => n + 1)} className="underline">Retry</button></div>}
                  {technicianStatus === 'ready' && !technicians.some(t => (t.full_name || '').toLowerCase().includes(technicianSearch.trim().toLowerCase())) && <p role="status" className="p-2 text-sm text-muted">{technicians.length ? 'No matching technicians' : 'No eligible technicians found'}</p>}
                  {technicians.filter(t => (t.full_name || '').toLowerCase().includes(technicianSearch.trim().toLowerCase())).map(tech => <label key={tech.id} className="flex items-center gap-2 rounded-md px-2 py-2 text-sm text-primary cursor-pointer"><input type="checkbox" checked={formData.requested_tech_ids.includes(tech.id)} onChange={e => { const checked = e.target.checked; setFormData(prev => ({ ...prev, requested_tech_ids: checked ? [...new Set([...prev.requested_tech_ids, tech.id])] : prev.requested_tech_ids.filter(id => id !== tech.id) })); }} />{tech.full_name}</label>)}
                  {formData.requested_tech_ids.filter(id => !technicians.some(t => t.id === id)).map(id => <label key={id} className="flex items-center gap-2 px-2 py-2 text-sm"><input type="checkbox" checked onChange={() => setFormData(prev => ({ ...prev, requested_tech_ids: prev.requested_tech_ids.filter(value => value !== id) }))} />Previously selected technician</label>)}
                </div>
              </div>}
            </div>
            <fieldset className="min-w-0">
              <legend className="text-sm font-medium text-secondary mb-1">Scheduling</legend>
              <div className="flex gap-2">
                {[false, true].map(specific => <label key={String(specific)} className={`flex flex-1 items-center gap-2 min-h-11 lg:min-h-9 px-3 rounded-lg border cursor-pointer text-sm text-primary ${specificDate === specific ? 'border-blue-500 bg-blue-500/10' : 'border-strong bg-surface'}`}>
                  <input type="radio" name="request-scheduling" checked={specificDate === specific} onChange={() => {
                    setSpecificDate(specific);
                    if (!specific) setFormData(prev => ({ ...prev, earliest_date: '', requested_date: '', requested_time: '' }));
                  }} />
                  {specific ? 'Specific date' : 'ASAP'}
                </label>)}
              </div>
            </fieldset>
            <label className="block min-w-0 space-y-1 lg:space-y-0.5">
              <span className="text-sm font-medium text-secondary">Estimated Duration</span>
              <select aria-label="Estimated duration" value={formData.estimated_duration} onChange={e => setFormData(prev => ({ ...prev, estimated_duration: e.target.value }))} className="w-full min-w-0 h-11 lg:h-9 px-2 bg-surface border border-strong rounded-lg text-base text-primary">
                <option value="">Not sure</option>
                <option value="30min">30 minutes</option><option value="1hr">1 hour</option><option value="2hrs">2 hours</option><option value="half_day">Half day</option><option value="full_day">Full day</option>
              </select>
            </label>
            {specificDate && <div className="grid grid-cols-2 gap-3 sm:col-span-2 min-w-0">
              <label className="block min-w-0 space-y-1 lg:space-y-0.5">
                <span className="text-sm font-medium text-secondary">Earliest date</span>
                <input type="date" aria-label="Earliest date" min={todayDate} value={formData.earliest_date} onChange={e => setFormData(prev => ({ ...prev, earliest_date: e.target.value }))} className="block w-full min-w-0 max-w-full h-11 lg:h-9 px-2 bg-surface border border-strong rounded-lg text-base text-primary" />
              </label>
              <label className="block min-w-0 space-y-1 lg:space-y-0.5">
                <span className="text-sm font-medium text-secondary">Need by</span>
                <input type="date" aria-label="Need by" min={formData.earliest_date && formData.earliest_date > todayDate ? formData.earliest_date : todayDate} value={formData.requested_date} onChange={e => setFormData(prev => ({ ...prev, requested_date: e.target.value }))} className="block w-full min-w-0 max-w-full h-11 lg:h-9 px-2 bg-surface border border-strong rounded-lg text-base text-primary" />
              </label>
            </div>}
            {specificDate && <p className="sm:col-span-2 text-xs text-muted">Requested dates are not guaranteed. Our scheduling team will confirm availability before scheduling the work order.</p>}
          </div>
          </div>
        </div>
          {/* Action Buttons */}
          <div className="shrink-0 flex flex-col gap-2 sm:flex-row sm:items-center bg-canvas border-t border-subtle px-3 py-2 sm:px-4">
            {requestType === 'service' && <label className="flex min-h-8 items-center gap-2 text-xs text-muted sm:flex-1 cursor-pointer">
              <input type="checkbox" checked={formData.service_approval_required} disabled={!!editingRequest?.service_approval_required} onChange={e=>setFormData(prev=>({...prev,service_approval_required:e.target.checked}))} className="shrink-0" />
              Require customer approval &amp; payment method before scheduling
            </label>}
            <div className="flex gap-2 sm:w-72 lg:w-96 sm:shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={loading || uploadingPhotos}
              className="flex-1 px-4 py-2.5 border border-subtle rounded-lg text-secondary font-medium hover:bg-surface transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isValid || loading || uploadingPhotos || loadingLocations || (!isEditMode && requestType === 'service' && !!formData.contact_id && (!!locationError || (locations.length > 0 && !explicitSiteSelected)))}
              className={`flex-1 px-4 py-2.5 rounded-lg font-medium transition-all flex items-center justify-center gap-2 disabled:opacity-50 ${
                isEditMode
                  ? 'bg-gradient-to-r from-amber-600 to-orange-700 text-primary hover:opacity-90'
                  : 'bg-gradient-to-r from-blue-600 to-cyan-700 text-primary hover:opacity-90'
              }`}
            >
              {loading || uploadingPhotos ? (
                'Creating...'
              ) : isEditMode ? (
                <>
                  <RotateCcw className="w-4 h-4" />
                  Resubmit for Review
                </>
              ) : (
                'Send to Service'
              )}
            </button>
            </div>
          </div>
        </form>
    </QuickActionModal>

      {/* Save to Contact prompt modal */}
      {showSaveToContactPrompt && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[70] p-4">
          <div className="bg-canvas border border-subtle rounded-xl shadow-2xl w-full max-w-md">
            <div className="p-6">
              <div className="flex items-start gap-4 mb-5">
                <div className="w-12 h-12 rounded-full bg-blue-900/50 flex items-center justify-center flex-shrink-0">
                  <Save className="w-6 h-6 text-blue-400" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-primary">Save to Contact Record?</h3>
                  <p className="text-sm text-muted mt-1">
                    You added information that was missing from this customer's contact record. Would you like to save it?
                  </p>
                </div>
              </div>

              <div className="bg-surface rounded-lg p-4 mb-5 space-y-2">
                {pendingContactUpdates.phone && (
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span className="text-secondary"><span className="font-medium text-primary">Phone:</span> {pendingContactUpdates.phone}</span>
                  </div>
                )}
                {pendingContactUpdates.email && (
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span className="text-secondary"><span className="font-medium text-primary">Email:</span> {pendingContactUpdates.email}</span>
                  </div>
                )}
                {pendingContactUpdates.street_address && (
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                    <span className="text-secondary"><span className="font-medium text-primary">Address:</span> {[pendingContactUpdates.street_address, pendingContactUpdates.city, pendingContactUpdates.state, pendingContactUpdates.zip_code].filter(Boolean).join(', ')}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    setShowSaveToContactPrompt(false);
                    await submitForm();
                  }}
                  className="flex-1 px-4 py-2.5 border border-subtle rounded-lg text-secondary font-medium hover:bg-surface transition-colors"
                >
                  Skip, don't save
                </button>
                <button
                  type="button"
                  disabled={savingToContact}
                  onClick={async () => {
                    await saveUpdatesToContact();
                    setShowSaveToContactPrompt(false);
                    await submitForm();
                  }}
                  className="flex-1 px-4 py-2.5 bg-blue-600 text-primary rounded-lg font-medium hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  {savingToContact ? 'Saving...' : 'Yes, save to contact'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

