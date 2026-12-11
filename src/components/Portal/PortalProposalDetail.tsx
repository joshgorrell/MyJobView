import { proposalPresentation } from '../../lib/proposalPresentation';
import { isProposalExpired, proposalValidityDate } from '../../../supabase/functions/_shared/proposalValidity';
import { resolveProposalPresentation, proposalModifierRows, type ProposalPresentationStyle } from '../../../supabase/functions/_shared/proposalPresentation';
import { proposalLineAmounts } from '../../../supabase/functions/_shared/proposalLineAmounts';
import { proposalCustomerName } from '../../../supabase/functions/_shared/proposalCustomerName';
import { ProposalPromise } from './ProposalPromise';
import { notify, requestConfirmation } from '../../lib/feedback';
import { useState, useEffect, useRef, Fragment } from 'react';
import { ArrowLeft, CheckCircle, XCircle, MessageSquare, Download, AlertCircle, Clock, DollarSign, Package, FileText, Layers, Video, Play, ChevronUp, CreditCard, Printer, RotateCcw } from 'lucide-react';
import { useProposalEngagement } from '../../hooks/useProposalEngagement';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency } from '../../lib/utils';
import { downloadProposalPdf, loadProposalDocument } from '../../lib/proposalDocument';
import { ProposalApprovalModal } from './ProposalApprovalModal';
import { ProposalQA } from '../Proposals/ProposalQA';
import { ProposalReactivationRequest } from './ProposalReactivationRequest';
import { buildPortalInvoicePrintHTML, openInvoicePrint, type PrintableCompanyInfo } from '../../lib/portalInvoicePrint';

interface ProposalRecording {
  id: string;
  title: string;
  description: string | null;
  recording_scope: 'full_proposal' | 'area';
  room_id: string | null;
  storage_path: string | null;
  video_url: string | null;
  duration_seconds: number | null;
  sort_order: number;
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return '';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function VideoPlayer({ recording, signedUrl, logoUrl }: { recording: ProposalRecording; signedUrl?: string; logoUrl?: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [_playing, setPlaying] = useState(false);

  const videoSrc = recording.storage_path ? signedUrl : recording.video_url || undefined;


  if (!videoSrc) return null;

  return (
    <div className="rounded-xl overflow-hidden border border-blue-200 bg-gradient-to-br from-blue-950 to-gray-900 shadow-lg">
      {/* Header bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 bg-red-500 rounded-full flex items-center justify-center flex-shrink-0">
            <Video className="w-3.5 h-3.5 text-white" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white leading-tight">{recording.title}</p>
            {recording.description && (
              <p className="text-xs text-blue-300 mt-0.5 leading-tight">{recording.description}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {recording.duration_seconds != null && (
            <span className="text-xs text-blue-300 font-mono">{formatDuration(recording.duration_seconds)}</span>
          )}
          <button
            data-engagement-action={expanded ? undefined : "video_opened"}
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-medium rounded-lg transition-colors"
          >
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {expanded ? 'Collapse' : 'Play Video'}
          </button>
        </div>
      </div>

      {/* Video */}
      {expanded && (
        <div className="relative aspect-video bg-black">
          <video
            ref={videoRef}
            src={videoSrc}
            controls
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            autoPlay
            className="w-full h-full"
          />
          {logoUrl && (
            <div className="absolute bottom-12 right-3 pointer-events-none z-10">
              <div className="bg-black/40 backdrop-blur-sm rounded-lg px-2 py-1.5 shadow-lg">
                <img
                  src={logoUrl}
                  alt="Company logo"
                  className="h-7 w-auto max-w-[80px] object-contain opacity-85"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface Proposal {
  contact_id?: string | null;
  contact_name?: string | null;
  id: string;
  proposal_number: string;
  title: string;
  status: string;
  total: number;
  subtotal: number;
  customer_notes?: string | null;
  acceptance_methods?: string[] | null;
  tax_amount: number;
  deposit_amount_due: number;
  deposit_percent: number;
  require_deposit: boolean | null;
  deposit_paid: boolean | null;
  deposit_request_sent: boolean | null;
  deposit_invoice_id: string | null;
  created_at: string;
  valid_until: string | null;
  expires_at: string | null;
  revision_notes: string | null;
  renewal_count: number;
  discount_amount: number;
  project_management_amount: number;
  current_portal_version?: number | null;
  include_promise_page?: boolean | null;
}

interface ProposalRoom {
  id: string;
  name: string;
  sort_order: number;
  description: string | null;
  show_scope: boolean;
}

interface LineItem {
  id: string;
  room_id: string | null;
  class_id?: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  labor_hours: number | null;
  labor_rate: number | null;
  labor_total: number | null;
  is_hidden: boolean;
  parent_item_id: string | null;
  item_type?: string | null;
  is_customer_supplied?: boolean;
  product_id: string | null;
  products: { image_url: string | null; item_color?: string | null; sku?: string | null; manufacturer_model_number?: string | null; manufacturer?: string | null } | null;
}

interface ReportTemplate {
  presentation_style?: ProposalPresentationStyle;
  include_cover_page?: boolean;
  show_line_item_description?: boolean;
  show_deposit_amount?: boolean;
  show_notes?: boolean;
  show_scope_of_work?: boolean;
  show_subtotal?: boolean;
  show_discount?: boolean;
  show_project_management_fee?: boolean;
  show_design_fee?: boolean;
  show_credit_card_fee?: boolean;
  show_custom_modifiers?: boolean;
  show_contract_terms?: boolean;
  show_payment_schedule?: boolean;
  show_quantity: boolean;
  show_unit_price: boolean;
  show_installed_price?: boolean;
  show_item_color?: boolean;
  show_line_item_total: boolean;
  show_manufacturer: boolean;
  show_sku: boolean;
  show_model_number: boolean;
  show_labor_hours: boolean;
  show_labor_rate: boolean;
  show_labor_total: boolean;
  show_area_descriptions: boolean;
  show_area_subtotals: boolean;
  show_tax_breakdown: boolean;
  show_accepted_payment_methods: boolean;
  show_payment_instructions: boolean;
  show_product_images: boolean;
}

interface PortalInvoice {
  id: string;
  invoice_number: string;
  invoice_title: string | null;
  invoice_date: string;
  due_date: string | null;
  status: string;
  subtotal: number;
  tax: number;
  total: number;
  amount_paid: number;
  amount_due: number;
  qbo_invoice_id: string | null;
  invoice_type: string | null;
  billing_name: string | null;
  billing_address_line1: string | null;
  billing_address_line2: string | null;
  billing_city: string | null;
  billing_state: string | null;
  billing_zip: string | null;
}

interface PortalProposalDetailProps {
  proposalId: string;
  onBack: () => void;
  /** Label for the back button (default: "Proposals") */
  backLabel?: string;
  /** When true, skip activity tracking and status updates (internal preview use) */
  previewMode?: boolean;
  /** Override the template used for display (internal preview use) */
  templateOverrideId?: string | null;
  displayOverrides?: Record<string, boolean>;
  includePromiseOverride?: boolean;
  /** When true, suppress expiration checks and validity dates (Sales Order context) */
  hideExpiration?: boolean;
  /** Override the display number shown in the header (e.g. Sales Order number instead of proposal number) */
  overrideDisplayNumber?: string;
  /** When true, hide all price/cost columns (used by live present mode) */
  hideCostsOverride?: boolean;
}

export function PortalProposalDetail({ proposalId, onBack, backLabel, previewMode = false, templateOverrideId, displayOverrides, includePromiseOverride, hideExpiration = false, overrideDisplayNumber, hideCostsOverride = false }: PortalProposalDetailProps) {
  const { profile, isPortalUser } = useAuth();
  const customerAccount = isPortalUser || ['portal_user', 'customer'].includes(profile?.role || '');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [rooms, setRooms] = useState<ProposalRoom[]>([]);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [classMode, setClassMode] = useState('none');
  const [classNames, setClassNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [publicationUnavailable, setPublicationUnavailable] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const declineRequestId = useRef(crypto.randomUUID());
  const changeRequestId = useRef(crypto.randomUUID());
  const [comment, setComment] = useState('');
  const [declineReason, setDeclineReason] = useState('');
  const [declineNotes, setDeclineNotes] = useState('');
  const [declinePromiseAcknowledged, setDeclinePromiseAcknowledged] = useState(false);
  const [repContact, setRepContact] = useState<{ name: string; email: string | null; phone: string | null; phone_kind?: 'office' | 'rep'; office_phone?: string | null; rep_phone?: string | null } | null>(null);
  const [activeDecisionForm, setActiveDecisionForm] = useState<'changes' | 'decline' | null>(null);
  const [showApprovalModal, setShowApprovalModal] = useState(false);
  const [showQA, setShowQA] = useState(false);
  const [customerName, setCustomerName] = useState<string>('');
  const [downloading, setDownloading] = useState(false);
  const [animate, setAnimate] = useState(false);
  const [templateLoadError, setTemplateLoadError] = useState('');
  const [billingPhases, setBillingPhases] = useState<Array<{phase_order:number;title:string;amount_type:string;amount:number;notes?:string}>>([]);
  const [contract, setContract] = useState<{name: string; content: string} | null>(null);
  const [projectScope, setProjectScope] = useState('');
  const [savedTemplate, setTemplate] = useState<ReportTemplate | null>(null);
  const template = previewMode && displayOverrides ? { ...savedTemplate, ...displayOverrides } as ReportTemplate : savedTemplate;
  const [recordings, setRecordings] = useState<ProposalRecording[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [promiseCompanyName, setPromiseCompanyName] = useState('');
  const [orgLogoUrl, setOrgLogoUrl] = useState<string | null>(null);
  const [relatedInvoices, setRelatedInvoices] = useState<PortalInvoice[]>([]);
  const [printingInvoiceId, setPrintingInvoiceId] = useState<string | null>(null);
  const [paymentUnavailableInvoice, setPaymentUnavailableInvoice] = useState<PortalInvoice | null>(null);
  const [qaContext, setQaContext] = useState<{ roomId: string | null; lineItemId: string | null; label: string | null }>({ roomId: null, lineItemId: null, label: null });
  const [_messagesByContext, setMessagesByContext] = useState<Record<string, boolean>>({});
  const [_unreadByContext, setUnreadByContext] = useState<Record<string, number>>({});
  const [showReactivationModal, setShowReactivationModal] = useState(false);
  const [reactivationSent, setReactivationSent] = useState(false);

  const engagementRoot = useProposalEngagement(proposalId, !previewMode && !hideExpiration && !loading && !publicationUnavailable && proposal?.id === proposalId);

  useEffect(() => {
    loadProposalDetails();
    setTimeout(() => setAnimate(true), 100);
  }, [proposalId, templateOverrideId, customerAccount]);

  useEffect(() => {
    if (previewMode || hideExpiration) return;
    let cancelled = false;
    let checking = false;
    const checkPublication = async () => {
      if (checking || cancelled) return;
      checking = true;
      try {
        const { data, error } = await supabase.from('proposals')
          .select('is_portal_visible,is_active_revision,status,current_portal_version')
          .eq('id', proposalId).maybeSingle();
        if (cancelled) return;
        if (error || !data || !data.is_portal_visible || !data.is_active_revision ||
          ['designing', 'ready_to_submit'].includes(data.status) ||
          (proposal?.id === proposalId && Number(data.current_portal_version ?? 0) !== Number(proposal.current_portal_version ?? 0))) {
          setPublicationUnavailable(true);
          setShowApprovalModal(false);
          setShowQA(false);
        }
      } catch {
        if (!cancelled) setPublicationUnavailable(true);
      } finally { checking = false; }
    };
    void checkPublication();
    const interval = window.setInterval(checkPublication, 10000);
    window.addEventListener('focus', checkPublication);
    return () => { cancelled = true; window.clearInterval(interval); window.removeEventListener('focus', checkPublication); };
  }, [proposalId, previewMode, hideExpiration, proposal?.id, proposal?.current_portal_version]);

  useEffect(() => {
    loadUnreadCounts();
  }, [proposalId]);

  async function loadUnreadCounts() {
    try {
      const { data: thread } = await supabase
        .from('message_threads')
        .select('id')
        .eq('proposal_id', proposalId)
        .eq('context_type', 'proposal')
        .maybeSingle();
      if (!thread) return;
      const { data: msgs } = await supabase
        .from('messages')
        .select('context_room_id, context_line_item_id, is_read, author_type, is_internal')
        .eq('thread_id', thread.id)
        .eq('is_internal', false);
      if (!msgs) return;
      const hasMsg: Record<string, boolean> = {};
      const unread: Record<string, number> = {};
      for (const m of msgs) {
        const key = m.context_line_item_id || m.context_room_id || 'general';
        hasMsg[key] = true;
        if (!m.is_read && m.author_type === 'customer') {
          unread[key] = (unread[key] || 0) + 1;
        }
      }
      setMessagesByContext(hasMsg);
      setUnreadByContext(unread);
    } catch {}
  }

  async function downloadProposal() {
    if (previewMode || downloading || !proposal) return;
    setDownloading(true);
    try {
      await downloadProposalPdf(await loadProposalDocument(proposalId, overrideDisplayNumber ?? proposal.proposal_number));
      await trackProposalDownload();
    } catch {
      notify('Unable to prepare the proposal document. Please retry.', { theme: 'blue', tone: 'error' });
    } finally {
      setDownloading(false);
    }
  }

  async function trackProposalDownload() {
    if (previewMode) return;
    try {
      let clientInfo = {
        ip: 'Unknown',
        userAgent: navigator.userAgent,
        deviceType: 'desktop',
        browser: 'Unknown',
        os: 'Unknown'
      };
      try {
        const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/get-client-ip`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });
        if (response.ok) {
          const data = await response.json();
          clientInfo = { ...clientInfo, ...data };
        }
      } catch {}
      const { error } = await supabase.from('proposal_activity').insert({
        proposal_id: proposalId,
        activity_type: 'downloaded',
        user_agent: clientInfo.userAgent,
        ip_address: clientInfo.ip,
        metadata: {
          timestamp: new Date().toISOString(),
          deviceType: clientInfo.deviceType,
          browser: clientInfo.browser,
          os: clientInfo.os
        }
      });
      if (error) console.warn('Proposal download activity could not be recorded', error);
    } catch (error) { console.warn('Proposal download activity failed', error); }
  }

  function groupForDisplay(items: LineItem[]) {
    if (classMode !== 'inline' && classMode !== 'both') return items;
    const groups = new Map<string, LineItem[]>();
    for (const item of items) {
      const key = item.class_id || '';
      const group = groups.get(key) || [];
      group.push(item);
      groups.set(key, group);
    }
    return Array.from(groups.values()).flat();
  }

  function classHeading(item: LineItem, index: number, items: LineItem[]) {
    if (classMode !== 'inline' && classMode !== 'both') return null;
    if (index > 0 && (items[index - 1].class_id || '') === (item.class_id || '')) return null;
    return <tr><th colSpan={6} scope="rowgroup" className="bg-gray-100 px-3 py-2 text-left text-sm font-semibold text-gray-700">{classNames[item.class_id || ''] || 'Uncategorized'}</th></tr>;
  }

  function classSummary() {
    const totals = new Map<string, number>();
    for (const item of lineItems) {
      const key = item.class_id || '';
      totals.set(key, (totals.get(key) || 0) + proposalLineAmounts(item).installed);
    }
    return Array.from(totals.entries());
  }

  async function loadProposalDetails() {
    setTemplateLoadError('');
    setProjectScope('');
    try {
      const [proposalRes, roomsRes, itemsRes] = await Promise.all([
        supabase
          .from('proposals')
          .select(`
            id, contact_id, organization_id, proposal_number, title, status, total, subtotal,
            customer_notes, acceptance_methods, tax_amount, deposit_amount_due, deposit_percent,
            require_deposit, deposit_paid, deposit_request_sent, deposit_invoice_id, created_at,
            valid_until, expires_at, revision_notes, renewal_count, discount_amount,
            project_management_amount, project_design_amount, system_design_amount, credit_card_fee_amount, misc_parts_amount,
            custom_modifier_1_label, custom_modifier_1_amount, custom_modifier_2_label, custom_modifier_2_amount,
            current_portal_version, include_promise_page,
            is_portal_visible, is_active_revision, report_template_id,
            contacts:contacts!proposals_contact_id_fkey(full_name, contact_name, first_name, last_name, company_name)
          `)
          .eq('id', proposalId)
          .maybeSingle(),
        supabase
          .from('proposal_rooms')
          .select('id,name,sort_order,description,show_scope')
          .eq('proposal_id', proposalId)
          .order('sort_order'),
        customerAccount ? supabase.rpc('get_customer_proposal_lines', { p_proposal_id: proposalId }) : supabase
          .from('proposal_line_items')
          .select('id,room_id,class_id,description,quantity,unit_price,line_total,labor_hours,labor_rate,labor_total,is_hidden,parent_item_id,item_type,is_customer_supplied,product_id,products(image_url,item_color,sku,manufacturer_model_number,manufacturer)')
          .eq('proposal_id', proposalId)
          .order('sort_order'),
      ]);

      if (proposalRes.error) throw proposalRes.error;
      if (roomsRes.error) throw roomsRes.error;

      if (proposalRes.data && !previewMode && !hideExpiration &&
          (!proposalRes.data.is_portal_visible || !proposalRes.data.is_active_revision || ['designing', 'ready_to_submit'].includes(proposalRes.data.status))) {
        setPublicationUnavailable(true);
        return;
      }
      if (itemsRes.error) throw itemsRes.error;
      if (proposalRes.data) {
        setProposal(proposalRes.data);
        setRepContact(null);
        void supabase.rpc('get_customer_proposal_representative', { p_proposal_id: proposalId })
          .then(({ data, error }) => { if (!error && data) setRepContact(data); });
        setRooms(roomsRes.data || []);
        setLineItems(itemsRes.data || []);
        setClassMode('none');
        setClassNames({});
        const { data: classSettings, error: classSettingsError } = await supabase.from('proposal_settings').select('class_display_mode,scope_of_work').eq('proposal_id', proposalId).eq('organization_id', proposalRes.data.organization_id).maybeSingle();
        if (classSettingsError) throw classSettingsError;
        setProjectScope(classSettings?.scope_of_work || '');
        const classModeValue = classSettings?.class_display_mode ?? 'none';
        if (classModeValue !== 'none') {
          const { data: classes, error: classesError } = await supabase.from('proposal_classes').select('id,name').eq('organization_id', proposalRes.data.organization_id);
          if (classesError) throw classesError;
          setClassNames(Object.fromEntries((classes || []).map(cls => [cls.id, cls.name])));
        }
        setClassMode(classModeValue);

        setPromiseCompanyName('');
        setOrgLogoUrl(null);
        // Load the proposal organization’s branding
        if (proposalRes.data.organization_id) {
          await supabase
            .from('organizations')
            .select('name, header_logo_url, logo_url')
            .eq('id', proposalRes.data.organization_id)
            .maybeSingle()
            .then(({ data: orgData }) => {
              setPromiseCompanyName(orgData?.name || '');
              setOrgLogoUrl(orgData?.header_logo_url || orgData?.logo_url || null);
            });
        }

        // Resolve only this authorized proposal's template, including a valid order override.
        const effectiveTemplateId = templateOverrideId !== undefined ? templateOverrideId : proposalRes.data.report_template_id;
        {
          const { data: resolved, error: templateError } = await supabase.rpc('get_proposal_display_template', {
            p_proposal_id: proposalId,
            p_template_id: effectiveTemplateId ?? null,
          });
          if (templateError) {
            setTemplateLoadError('The proposal display settings could not be loaded. Please retry.');
            return;
          }
          setContract(resolved?.contract ?? null);
          const templateData = resolved?.template;
          setBillingPhases([]);
          if (resolved?.published_billing_phases != null) {
            setBillingPhases(resolved.published_billing_phases);
          } else if (previewMode && templateData?.show_payment_schedule !== false) {
            const {data: phases, error: phasesError} = await supabase.from('proposal_billing_phases')
              .select('phase_order,title,amount_type,amount,notes').eq('proposal_id',proposalId).order('phase_order');
            if (!phasesError) setBillingPhases(phases || []);
          }
          if (resolved?.published_classes != null) {
            setClassNames(Object.fromEntries(resolved.published_classes.map((cls: {id:string; name:string}) => [cls.id,cls.name])));
          }
          if (resolved?.published_brand != null) {
            const brand = resolved.published_brand;
            setPromiseCompanyName(brand.name || '');
            setOrgLogoUrl(brand.header_logo_url || brand.logo_url || null);
          }
          if (resolved?.published_product_details != null) {
            const frozen = resolved.published_product_details;
            setLineItems(((itemsRes.data || []) as LineItem[]).map(item => ({
              ...item, products: item.product_id ? frozen[item.product_id] ?? null : null,
            })));
          }
          setTemplate({
            show_quantity: true,
            show_unit_price: true,
            show_installed_price: true,
            show_item_color: false,
            show_line_item_total: true,
            show_manufacturer: true,
            show_sku: true,
            show_model_number: true,
            show_labor_hours: true,
            show_labor_rate: true,
            show_labor_total: true,
            show_area_descriptions: true,
            show_area_subtotals: true,
            show_tax_breakdown: true,
            show_accepted_payment_methods: true,
            show_payment_instructions: true,
            show_product_images: true,
            ...templateData,
          });
        }

        setCustomerName(proposalCustomerName(Array.isArray(proposalRes.data.contacts) ? proposalRes.data.contacts[0] : proposalRes.data.contacts));

        // Load visible recordings
        const { data: recordingsData } = await supabase
          .from('proposal_recordings')
          .select('id, title, description, recording_scope, room_id, storage_path, video_url, duration_seconds, sort_order')
          .eq('proposal_id', proposalId)
          .eq('is_portal_visible', true)
          .order('recording_scope', { ascending: false })
          .order('sort_order');

        if (recordingsData && recordingsData.length > 0) {
          setRecordings(recordingsData);
          // Fetch signed URLs for stored videos
          const storedPaths = recordingsData
            .filter((r: ProposalRecording) => r.storage_path)
            .map((r: ProposalRecording) => r.storage_path as string);
          if (storedPaths.length > 0) {
            const urls: Record<string, string> = {};
            await Promise.all(
              storedPaths.map(async (path: string) => {
                const { data } = await supabase.storage
                  .from('proposal-recordings')
                  .createSignedUrl(path, 7200);
                if (data?.signedUrl) urls[path] = data.signedUrl;
              })
            );
            setSignedUrls(urls);
          }
        }

        // Load invoices linked to any sales orders for this proposal
        const { data: salesOrders } = await supabase
          .from('sales_orders')
          .select('id')
          .eq('proposal_id', proposalId);

        const allInvoices: PortalInvoice[] = [];

        // Fetch deposit invoices linked directly to this proposal
        const { data: depositInvoices } = await supabase
          .from('invoices')
          .select(`
            id, invoice_number, invoice_title, invoice_date, due_date, status,
            subtotal, tax, total, amount_paid, amount_due, qbo_invoice_id, invoice_type,
            billing_name, billing_address_line1, billing_address_line2,
            billing_city, billing_state, billing_zip
          `)
          .eq('proposal_id', proposalId)
          .eq('invoice_type', 'deposit')
          .not('status', 'eq', 'void')
          .order('invoice_date');

        if (depositInvoices) allInvoices.push(...depositInvoices);

        // Fetch invoices linked to sales orders for this proposal
        if (salesOrders && salesOrders.length > 0) {
          const soIds = salesOrders.map((so: { id: string }) => so.id);
          const { data: invoicesData } = await supabase
            .from('invoices')
            .select(`
              id, invoice_number, invoice_title, invoice_date, due_date, status,
              subtotal, tax, total, amount_paid, amount_due, qbo_invoice_id, invoice_type,
              billing_name, billing_address_line1, billing_address_line2,
              billing_city, billing_state, billing_zip
            `)
            .in('sales_order_id', soIds)
            .not('status', 'eq', 'void')
            .order('invoice_date');
          if (invoicesData) allInvoices.push(...invoicesData);
        }

        // Deduplicate by invoice ID
        const seen = new Set<string>();
        const deduped = allInvoices.filter(inv => {
          if (seen.has(inv.id)) return false;
          seen.add(inv.id);
          return true;
        });
        setRelatedInvoices(deduped);
      }
    } catch (error) {
      console.error('Error loading proposal details:', error);
    } finally {
      setLoading(false);
    }
  }

  function handleApprove() {
    if (previewMode || !proposal || isProposalExpired(proposal) || !proposal.expires_at) return;
    setShowApprovalModal(true);
  }

  function handleApprovalSuccess() {
    setShowApprovalModal(false);
    loadProposalDetails(); // Reload to show updated status
  }

  function isApprovalDeposit(invoice: PortalInvoice) {
    return invoice.id === proposal?.deposit_invoice_id || invoice.invoice_type === 'deposit';
  }

  async function handleInvoicePayment(invoice: PortalInvoice) {
    if (previewMode || (proposal && isApprovalDeposit(invoice) && isProposalExpired(proposal))) return;
    if (!invoice.qbo_invoice_id) {
      setPaymentUnavailableInvoice(invoice);
      return;
    }
    const { data: settings } = await supabase
      .from('company_settings')
      .select('qbo_realm_id')
      .maybeSingle();
    if (!settings?.qbo_realm_id) {
      setPaymentUnavailableInvoice(invoice);
      return;
    }
    window.open(`https://app.qbo.intuit.com/app/paynow?invoiceId=${invoice.qbo_invoice_id}`, '_blank');
  }

  async function handleInvoicePrint(invoice: PortalInvoice) {
    setPrintingInvoiceId(invoice.id);
    try {
      const [itemsRes, paymentsRes, settingsRes, officeRes] = await Promise.all([
        supabase
          .from('invoice_line_items')
          .select('description, quantity, unit_price, amount, notes, notes_visible_on_invoice')
          .eq('invoice_id', invoice.id)
          .order('sort_order'),
        supabase
          .from('invoice_payments')
          .select('payment_date, payment_method, amount')
          .eq('invoice_id', invoice.id)
          .order('payment_date'),
        supabase
          .from('company_settings')
          .select('company_name, company_logo_url, phone, email')
          .maybeSingle(),
        supabase
          .from('office_addresses')
          .select('address_line1, address_line2, city, state, zip, phone')
          .eq('is_primary', true)
          .maybeSingle(),
      ]);

      const company: PrintableCompanyInfo = {
        company_name: settingsRes.data?.company_name,
        logo_url: settingsRes.data?.company_logo_url,
        phone: officeRes.data?.phone || settingsRes.data?.phone,
        email: settingsRes.data?.email,
        address_line1: officeRes.data?.address_line1,
        address_line2: officeRes.data?.address_line2,
        city: officeRes.data?.city,
        state: officeRes.data?.state,
        zip: officeRes.data?.zip,
      };

      const html = buildPortalInvoicePrintHTML(
        invoice,
        itemsRes.data || [],
        paymentsRes.data || [],
        company,
      );
      openInvoicePrint(html);
    } catch (err) {
      console.error('Error generating invoice print:', err);
    } finally {
      setPrintingInvoiceId(null);
    }
  }

  function recordDecisionStep(step: 'decline_started' | 'decline_to_changes' | 'decline_to_approval' | 'decline_acknowledged' | 'decline_cancelled' | 'change_request_submitted') {
    if (previewMode) return;
    void supabase.rpc('record_proposal_decision_step', { p_proposal_id: proposalId, p_step: step })
      .then(({ error, data }) => { if (error || data !== true) console.warn('Proposal decision breadcrumb was not recorded', error); });
  }

  async function handleDecline() {
    if (previewMode) return;
    if (!proposal) return;
    if (!declinePromiseAcknowledged) {
      notify('Please review Our Promise before declining.', { theme: 'blue', tone: 'warning' });
      return;
    }
    if (!declineReason) {
      notify('Please select a reason for declining this proposal.', { theme: 'blue', tone: 'warning' });
      return;
    }
    if (!(await requestConfirmation('Are you sure you want to decline this proposal?', { theme: 'blue' }))) return;

    setSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('submit_customer_proposal_decision', {
        p_proposal_id: proposalId, p_expected_version: proposal.current_portal_version ?? 0,
        p_request_id: declineRequestId.current, p_action: 'decline',
        p_details: { reason: declineReason, notes: declineNotes.trim(), promise_acknowledged: declinePromiseAcknowledged },
      });
      if (error || data?.status !== 'declined') throw error || new Error('Decline was not recorded');

      notify('Proposal declined. We will be in touch shortly.', { theme: 'blue', tone: 'info' });
      onBack();
    } catch (error) {
      console.error('Error declining proposal:', error);
      notify('Failed to decline proposal. Please try again.', { theme: 'blue', tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitChangeRequest() {
    if (previewMode) return;
    if (!proposal || !comment.trim() || comment === 'open') return;

    setSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('submit_customer_proposal_decision', {
        p_proposal_id: proposalId, p_expected_version: proposal.current_portal_version ?? 0,
        p_request_id: changeRequestId.current, p_action: 'request_changes', p_details: { message: comment.trim() },
      });
      if (error || !data?.thread_id) throw error || new Error('Change request was not recorded');
      changeRequestId.current = crypto.randomUUID();
      setComment('');
      setActiveDecisionForm(null);
      setDeclinePromiseAcknowledged(false);
      setShowQA(true);
      notify('Your change request was sent to the proposal conversation.', { theme: 'blue', tone: 'success' });
    } catch (error) {
      console.error('Error submitting change request:', error);
      notify(error instanceof Error && /representative|route this request/.test(error.message) ? error.message : 'Failed to send feedback. Please try again.', { theme: 'blue', tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  }

  if (publicationUnavailable && !previewMode && !hideExpiration) return (
    <main className="min-h-screen bg-gray-50 flex items-center justify-center px-6">
      <section role="status" className="max-w-md rounded-2xl border border-gray-200 bg-white p-8 text-center">
        <h1 className="text-xl font-bold text-gray-900">Your proposal is currently unavailable.</h1>
        <p className="mt-3 text-gray-600">Your representative may be making revisions. Please check again or contact your representative for the latest proposal.</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-6 rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white">Check again</button>
      </section>
    </main>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600 font-medium">Loading proposal...</p>
        </div>
      </div>
    );
  }

  if (templateLoadError) return <div role="alert" className="p-6 text-center">{templateLoadError}<button type="button" onClick={loadProposalDetails} className="ml-3 underline">Retry</button></div>;

  if (!proposal) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center max-w-md px-6">
          <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-8 h-8 text-gray-400" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 mb-2">Proposal Not Found</h2>
          <p className="text-gray-500 mb-6">This proposal could not be loaded. It may have been removed or you may not have access.</p>
          <button onClick={onBack} className="px-6 py-2.5 bg-blue-600 text-white rounded-xl font-semibold hover:bg-blue-700 transition-colors">
            Back to {backLabel ?? 'Proposals'}
          </button>
        </div>
      </div>
    );
  }

  const draftPreview = previewMode && ['designing', 'ready_to_submit'].includes(proposal.status);
  const expired = !hideExpiration && (previewMode ? proposalPresentation(proposal).expired : isProposalExpired(proposal));
  const validityDate = draftPreview ? null : proposalValidityDate(proposal);
  const canTakeAction = !expired && (previewMode || !!proposal.expires_at) &&
    (['sent', 'viewed', 'portal'].includes(proposal.status) ||
      (previewMode && ['designing', 'ready_to_submit'].includes(proposal.status)));

  const presentation = resolveProposalPresentation(template?.presentation_style);
  return (
    <div data-presentation={presentation.key} ref={engagementRoot} className="min-h-screen bg-gray-50">
      <header style={{backgroundColor: presentation.background}} className="text-white shadow-lg sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-20 gap-4">
            <div className="flex items-center gap-3 min-w-0">
              {!previewMode && <button
                onClick={onBack}
                className="flex items-center gap-1.5 px-3 py-2 text-blue-200 hover:text-white hover:bg-white/10 rounded-lg transition-colors min-h-[44px] flex-shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline text-sm font-medium">{backLabel ?? 'Proposals'}</span>
              </button>}
              {orgLogoUrl && <img
                src={orgLogoUrl}
                alt={promiseCompanyName || 'Company logo'}
                className="h-8 sm:h-10 object-contain flex-shrink-0"
              />}
              <div className="hidden sm:block border-l border-white/20 pl-4 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-white font-semibold text-sm leading-tight truncate">{proposal.title}</p>
                  {proposal.renewal_count > 0 && (
                    <span className="px-2 py-0.5 bg-blue-500/30 text-blue-100 text-xs font-bold rounded">
                      Rev. {proposal.renewal_count}
                    </span>
                  )}
                  {(proposal.current_portal_version ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white/10 text-blue-200 text-xs font-semibold rounded border border-white/20">
                      <Layers className="w-3 h-3" />
                      Version {proposal.current_portal_version}
                    </span>
                  )}
                </div>
                <p className="text-blue-300 text-xs mt-0.5">{overrideDisplayNumber ?? proposal.proposal_number}</p>
              </div>
            </div>
            {!previewMode && <button
              type="button"
              data-engagement-action="download_clicked"
              aria-label="Download PDF"
              disabled={downloading}
              onClick={downloadProposal}
              className="flex items-center gap-2 px-4 py-2 text-blue-200 hover:text-white hover:bg-white/10 rounded-lg transition-colors text-sm font-medium min-h-[44px] flex-shrink-0"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">{downloading ? 'Preparing…' : 'Download PDF'}</span>
            </button>}
          </div>
        </div>
      </header>

      {presentation.compact && <style>{'[data-presentation="commercial_professional"] main td { padding-top: .5rem; padding-bottom: .5rem; }'}</style>}
      <main className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 ${animate ? 'opacity-100' : 'opacity-0'} transition-opacity duration-500`}>
        {!previewMode && !hideExpiration && <p className="mb-4 text-xs text-gray-500">Proposal visits, approximate active viewing time, and selected interactions are shared with your provider to help with follow-up.</p>}
        {presentation.key !== 'classic' && template?.include_cover_page !== false && <section className="mb-6 overflow-hidden rounded-2xl p-6 sm:p-10 text-white" style={{background: presentation.background}}>
          <p className="text-xs uppercase tracking-widest opacity-85">{presentation.eyebrow}</p>
          <div className="my-5 h-1 w-14" style={{background: presentation.accent}} />
          <h1 className="text-3xl sm:text-5xl font-semibold break-words" style={{fontFamily: presentation.headingFont}}>{proposal.title}</h1>
          <p className="mt-4 text-sm opacity-85">{overrideDisplayNumber ?? proposal.proposal_number}</p>
          <p className="mt-8 text-xs uppercase tracking-widest opacity-75">Prepared for</p>
          <p className="mt-1 text-xl font-semibold">{customerName}</p>
          {validityDate && <p className="mt-4 text-sm opacity-85">{expired ? 'Expired on' : 'Valid until'} {validityDate}</p>}
        </section>}
        {(previewMode ? includePromiseOverride ?? proposal.include_promise_page : proposal.include_promise_page) !== false && <ProposalPromise companyName={promiseCompanyName} logoUrl={orgLogoUrl} />}
        {expired && <section className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">
          <h2 className="text-lg font-bold">Proposal Expired</h2>
          {validityDate && <p>Expired on {validityDate}</p>}
          {reactivationSent ? <p role="status">Reactivation request sent.</p> : (
            <button type="button" disabled={previewMode} onClick={() => setShowReactivationModal(true)}
              className="mt-3 inline-flex items-center gap-2 rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">
              <RotateCcw className="h-4 w-4" /> Request Reactivation
            </button>
          )}
        </section>}
        {!previewMode && expired && showReactivationModal && (
          <ProposalReactivationRequest proposalId={proposal.id} proposalNumber={proposal.proposal_number}
            onClose={() => setShowReactivationModal(false)}
            onSuccess={() => { setShowReactivationModal(false); setReactivationSent(true); }} />
        )}
        <div className="grid grid-cols-1 xl:grid-cols-3 items-start gap-6 xl:gap-8">
          {/* Main Content */}
          <div className="xl:col-span-2 min-w-0 space-y-6">
            {template?.show_notes !== false && proposal.customer_notes && <section className="rounded-xl border border-gray-200 bg-white p-4">
              <h2 className="font-semibold text-gray-900">Proposal Notes</h2>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm text-gray-700">{proposal.customer_notes}</p>
            </section>}
            {template?.show_scope_of_work !== false && projectScope.trim() && (
              <section data-engagement-section="scope" className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6">
                <div className="flex items-center gap-2 mb-3">
                  <FileText className="h-5 w-5 text-blue-600" />
                  <h2 className="text-lg font-semibold text-gray-900">Project Scope of Work</h2>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-700">{projectScope}</p>
              </section>
            )}
            {/* Revision Notice */}
            {proposal.revision_notes && proposal.renewal_count > 0 && (
              <div className="bg-gradient-to-r from-blue-50 to-cyan-50 border-l-4 border-blue-500 rounded-xl p-4 sm:p-6 shadow-md">
                <div className="flex items-start gap-4">
                  <div className="bg-blue-500/10 p-2.5 rounded-lg">
                    <AlertCircle className="w-6 h-6 text-blue-600" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-3">
                      <h4 className="font-bold text-blue-900 text-lg">Updated Proposal</h4>
                      <span className="px-3 py-1 bg-blue-200 text-blue-800 rounded-full font-bold text-xs">
                        Revision #{proposal.renewal_count}
                      </span>
                    </div>
                    <p className="text-sm text-blue-800 whitespace-pre-wrap leading-relaxed mb-3">
                      {proposal.revision_notes}
                    </p>
                    <div className="flex items-center gap-2 text-xs text-blue-700 bg-blue-100 px-3 py-2 rounded-lg">
                      <Clock className="w-3.5 h-3.5" />
                      <span className="font-medium">
                        This proposal has been updated
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Full Proposal Video Recordings */}
            {recordings.filter(r => r.recording_scope === 'full_proposal').map(recording => (
              <div data-engagement-section="video" key={recording.id} style={{ animation: animate ? 'slideInUp 0.4s ease-out both' : 'none' }}>
                <div className="flex items-center gap-2 mb-2">
                  <Video className="w-4 h-4 text-blue-500" />
                  <span className="text-sm font-semibold text-gray-700">Proposal Walkthrough Video</span>
                  <span className="text-xs text-gray-400">— recorded by your sales rep</span>
                </div>
                <VideoPlayer
                  recording={recording}
                  signedUrl={recording.storage_path ? signedUrls[recording.storage_path] : undefined}
                  logoUrl={orgLogoUrl}
                />
              </div>
            ))}

            {/* Room Cards */}
            {rooms.map((room, roomIndex) => {
              const roomItems = lineItems.filter(item => item.room_id === room.id && !item.is_hidden);
              const roomSubtotal = roomItems.reduce((sum, item) => sum + proposalLineAmounts(item).installed, 0);
              const showImages = template?.show_product_images !== false && roomItems.some(item => item.products?.image_url);

              return (
                <div
                  key={room.id}
                  data-engagement-section={`room:${room.id}`}
                  className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden hover:shadow-md transition-shadow duration-300"
                  style={{
                    animation: animate ? `slideInUp 0.5s ease-out ${roomIndex * 0.1}s both` : 'none'
                  }}
                >
                  {/* Room Header */}
                  <div className="bg-gradient-to-r from-gray-800 to-gray-900 px-4 sm:px-6 py-3 sm:py-4">
                    <div className="flex items-center gap-3">
                      <div className="bg-blue-500/20 p-2 rounded-lg">
                        <Package className="w-5 h-5 text-blue-400" />
                      </div>
                      <h3 className="text-lg sm:text-xl font-bold text-white flex-1">{room.name}</h3>
                    </div>
                  </div>

                  {/* Per-area presentation video */}
                  {(() => {
                    const roomRecordings = recordings.filter(r => r.recording_scope === 'area' && r.room_id === room.id);
                    if (roomRecordings.length === 0) return null;
                    return (
                      <div className="px-6 pt-4 space-y-2">
                        {roomRecordings.map(recording => (
                          <VideoPlayer
                            key={recording.id}
                            recording={recording}
                            signedUrl={recording.storage_path ? signedUrls[recording.storage_path] : undefined}
                            logoUrl={orgLogoUrl}
                          />
                        ))}
                      </div>
                    );
                  })()}

                  {room.description && room.show_scope && template?.show_area_descriptions && (
                    <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3">
                      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                        <div className="flex items-start gap-2 mb-2">
                          <FileText className="w-4 h-4 text-blue-600 mt-0.5" />
                          <p className="text-sm font-bold text-blue-900">Scope of Work</p>
                        </div>
                        <p className="text-sm text-blue-800 whitespace-pre-wrap leading-relaxed ml-6">
                          {room.description}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Items Table */}
                  <div className="px-4 sm:px-6 pb-4 sm:pb-6">
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b-2 border-gray-200">
                            {showImages && <th className="py-3 w-16"></th>}
                            <th className="text-left py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Item</th>
                            {template?.show_quantity && (
                              <th className="text-center py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Qty</th>
                            )}
                            {template?.show_unit_price && !hideCostsOverride && (
                              <th className="text-right py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Price</th>
                            )}
                            {template?.show_installed_price !== false && !hideCostsOverride && (
                              <th className="text-right py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Installed</th>
                            )}
                            {template?.show_line_item_total && !hideCostsOverride && (
                              <th className="text-right py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Total</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {groupForDisplay(roomItems).map((item, index, grouped) => (
                            <Fragment key={item.id}>{classHeading(item, index, grouped)}
                            <tr className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                              {showImages && (
                                <td className="py-3 pr-3 w-16">
                                  {item.products?.image_url ? (
                                    <img
                                      src={item.products.image_url}
                                      alt=""
                                      className="w-12 h-12 object-cover rounded-lg border border-gray-200 shadow-sm"
                                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                    />
                                  ) : (
                                    <div className="w-12 h-12 rounded-lg border border-gray-200 bg-gray-50" />
                                  )}
                                </td>
                              )}
                              <td className="py-4">
                                <div className="min-w-0 space-y-1 break-words">
                                  <p className="text-sm font-semibold text-gray-900">{template?.show_line_item_description === false ? 'Item' : item.description}</p>
                                  {template?.show_manufacturer && item.products?.manufacturer && <p className="mt-1 text-xs text-gray-500">{item.products.manufacturer}</p>}
                                  {template?.show_model_number && item.products?.manufacturer_model_number && <p className="mt-1 text-xs text-gray-500">Model: {item.products.manufacturer_model_number}</p>}
                                  {template?.show_sku && item.products?.sku && <p className="mt-1 text-xs text-gray-500">SKU: {item.products.sku}</p>}
                                </div>
                                {template?.show_item_color && item.products?.item_color && <p className="mt-1 text-xs text-gray-500">Color: {item.products.item_color}</p>}
                                {!hideCostsOverride && (template?.show_labor_total || template?.show_labor_hours || template?.show_labor_rate) && proposalLineAmounts(item).labor > 0 &&
                                  <p className="mt-1 text-xs text-gray-600">Labor: {[template?.show_labor_hours && item.labor_hours != null ? item.labor_hours+' hr' : '', template?.show_labor_rate && item.labor_rate != null ? formatCurrency(item.labor_rate)+'/hr' : '', template?.show_labor_total ? formatCurrency(proposalLineAmounts(item).labor) : ''].filter(Boolean).join(' · ')}</p>}
                              </td>
                              {template?.show_quantity && (
                                <td className="text-center py-4 text-sm text-gray-700 font-medium">{item.quantity}</td>
                              )}
                              {template?.show_unit_price && !hideCostsOverride && (
                                <td className="text-right py-4 text-sm text-gray-700">
                                  {formatCurrency(item.unit_price)}
                                </td>
                              )}
                              {template?.show_installed_price !== false && !hideCostsOverride && (
                                <td className="text-right py-4 text-sm font-bold text-gray-900">{formatCurrency(proposalLineAmounts(item).installed )}</td>
                              )}
                              {template?.show_line_item_total && !hideCostsOverride && (
                                <td className="text-right py-4 text-sm font-bold text-gray-900">
                                  {formatCurrency(item.line_total)}
                                </td>
                              )}
                            </tr></Fragment>
                          ))}
                        </tbody>
                        {template?.show_area_subtotals && !hideCostsOverride && (
                          <tfoot className="bg-gray-50">
                            <tr>
                              <td colSpan={
                                (showImages ? 1 : 0) +
                                1 +
                                (template?.show_quantity ? 1 : 0) +
                                (template?.show_unit_price && !hideCostsOverride ? 1 : 0) +
                                (template?.show_line_item_total && !hideCostsOverride ? 1 : 0) +
                                (template?.show_installed_price !== false && !hideCostsOverride ? 1 : 0) } className="py-4 px-2"><div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1"><span className="font-bold text-gray-900 text-sm uppercase tracking-wide">Room Subtotal:</span><span className="font-bold text-blue-600 text-lg">{formatCurrency(roomSubtotal)}</span></div></td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Unassigned Items (items without a room/area) */}
            {(() => {
              const unassignedItems = lineItems.filter(item => !item.room_id && !item.is_hidden);
              if (unassignedItems.length === 0) return null;
              const hasRooms = rooms.length > 0;
              const unassignedSubtotal = unassignedItems.reduce((sum, item) => sum + proposalLineAmounts(item).installed, 0);
              const showImages = template?.show_product_images !== false && unassignedItems.some(item => item.products?.image_url);
              return (
                <div data-engagement-section="scope" className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden hover:shadow-md transition-shadow duration-300">
                  {hasRooms && (
                    <div className="bg-gradient-to-r from-amber-700 to-amber-800 px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="bg-amber-500/20 p-2 rounded-lg">
                          <Package className="w-5 h-5 text-amber-300" />
                        </div>
                        <h3 className="text-lg sm:text-xl font-bold text-white">Unassigned Items</h3>
                      </div>
                    </div>
                  )}
                  <div className="px-4 sm:px-6 pb-4 sm:pb-6">
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b-2 border-gray-200">
                            {showImages && <th className="py-3 w-16"></th>}
                            <th className="text-left py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Item</th>
                            {template?.show_quantity && (
                              <th className="text-center py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Qty</th>
                            )}
                            {template?.show_unit_price && !hideCostsOverride && (
                              <th className="text-right py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Price</th>
                            )}
                            {template?.show_installed_price !== false && !hideCostsOverride && (
                              <th className="text-right py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Installed</th>
                            )}
                            {template?.show_line_item_total && !hideCostsOverride && (
                              <th className="text-right py-3 text-xs font-bold text-gray-600 uppercase tracking-wider">Total</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {groupForDisplay(unassignedItems).map((item, index, grouped) => (
                            <Fragment key={item.id}>{classHeading(item, index, grouped)}
                            <tr className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                              {showImages && (
                                <td className="py-3 pr-3 w-16">
                                  {item.products?.image_url ? (
                                    <img
                                      src={item.products.image_url}
                                      alt=""
                                      className="w-12 h-12 object-cover rounded-lg border border-gray-200 shadow-sm"
                                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                    />
                                  ) : (
                                    <div className="w-12 h-12 rounded-lg border border-gray-200 bg-gray-50" />
                                  )}
                                </td>
                              )}
                              <td className="py-4">
                                <p className="text-sm font-semibold text-gray-900">{template?.show_line_item_description === false ? 'Item' : item.description}</p>
                                {template?.show_manufacturer && item.products?.manufacturer && <p className="mt-1 text-xs text-gray-500">{item.products.manufacturer}</p>}
                                {template?.show_model_number && item.products?.manufacturer_model_number && <p className="mt-1 text-xs text-gray-500">Model: {item.products.manufacturer_model_number}</p>}
                                {template?.show_sku && item.products?.sku && <p className="mt-1 text-xs text-gray-500">SKU: {item.products.sku}</p>}
                                {template?.show_item_color && item.products?.item_color && <p className="mt-1 text-xs text-gray-500">Color: {item.products.item_color}</p>}
                                {!hideCostsOverride && (template?.show_labor_total || template?.show_labor_hours || template?.show_labor_rate) && proposalLineAmounts(item).labor > 0 &&
                                  <p className="mt-1 text-xs text-gray-600">Labor: {[template?.show_labor_hours && item.labor_hours != null ? item.labor_hours+' hr' : '', template?.show_labor_rate && item.labor_rate != null ? formatCurrency(item.labor_rate)+'/hr' : '', template?.show_labor_total ? formatCurrency(proposalLineAmounts(item).labor) : ''].filter(Boolean).join(' · ')}</p>}
                              </td>
                              {template?.show_quantity && (
                                <td className="text-center py-4 text-sm text-gray-700 font-medium">{item.quantity}</td>
                              )}
                              {template?.show_unit_price && !hideCostsOverride && (
                                <td className="text-right py-4 text-sm text-gray-700">
                                  {formatCurrency(item.unit_price)}
                                </td>
                              )}
                              {template?.show_installed_price !== false && !hideCostsOverride && (
                                <td className="text-right py-4 text-sm font-bold text-gray-900">{formatCurrency(proposalLineAmounts(item).installed)}</td>
                              )}
                              {template?.show_line_item_total && !hideCostsOverride && (
                                <td className="text-right py-4 text-sm font-bold text-gray-900">
                                  {formatCurrency(item.line_total)}
                                </td>
                              )}
                            </tr></Fragment>
                          ))}
                        </tbody>
                        {template?.show_area_subtotals && !hideCostsOverride && hasRooms && (
                          <tfoot className="bg-gray-50">
                            <tr>
                              <td colSpan={
                                (showImages ? 1 : 0) +
                                1 +
                                (template?.show_quantity ? 1 : 0) +
                                (template?.show_unit_price && !hideCostsOverride ? 1 : 0) +
                                (template?.show_installed_price !== false && !hideCostsOverride ? 1 : 0) +
                                (template?.show_line_item_total && !hideCostsOverride ? 1 : 0) } className="py-4 px-2"><div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1"><span className="font-bold text-gray-900 text-sm uppercase tracking-wide">Subtotal:</span><span className="font-bold text-blue-600 text-lg">{formatCurrency(unassignedSubtotal)}</span></div></td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                </div>
              );
            })()}

          </div>

          {/* Sidebar */}
          <div className="min-w-0 space-y-6">
            {/* Proposal Summary Card */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-4 sm:p-6">
              <div className="flex items-center gap-3 mb-6">
                <div className="bg-blue-100 p-2.5 rounded-xl">
                  <DollarSign className="w-6 h-6 text-blue-600" />
                </div>
                <h3 className="text-lg font-bold text-gray-900">Proposal Summary</h3>
              </div>

              {(classMode === 'summary' || classMode === 'both') && !hideCostsOverride && (
                <section className="mb-6" aria-label="Class Summary" data-engagement-section="class-summary">
                  <h4 className="mb-3 font-semibold text-gray-900">Class Summary</h4>
                  {classSummary().map(([key, total]) => <div key={key} className="flex justify-between gap-3 border-b border-gray-100 py-2 text-sm text-gray-700"><span>{classNames[key] || 'Uncategorized'}</span><span className="font-medium">{formatCurrency(total)}</span></div>)}
                </section>
              )}
              {/* Total Amount */}
              {!hideCostsOverride && (
              <div data-engagement-section="pricing" className="mb-6">
                <div className="mb-3 space-y-2 text-sm text-gray-700">
                  {template?.show_subtotal !== false && <div className="flex justify-between gap-3"><span>Subtotal</span><span>{formatCurrency(proposal.subtotal || 0)}</span></div>}
                  {proposalModifierRows(proposal, {}, { showDiscount: template?.show_discount, showManagementFee: template?.show_project_management_fee,
                    showDesignFee: template?.show_design_fee, showCardFee: template?.show_credit_card_fee, showCustomModifiers: template?.show_custom_modifiers })
                    .map((row, index) => <div key={index} className="flex justify-between gap-3"><span>{row.label}</span><span>{row.amount < 0 ? '−' : ''}{formatCurrency(Math.abs(row.amount))}</span></div>)}
                  {template?.show_tax_breakdown && <div className="flex justify-between gap-3"><span>Sales tax</span><span>{formatCurrency(proposal.tax_amount || 0)}</span></div>}
                </div>
                <div className="bg-blue-50 rounded-xl p-5 border border-blue-200">
                  <div className="text-center">
                    <div className="text-xs font-bold text-gray-600 uppercase tracking-wide mb-2">Total Investment</div>
                    <div className="text-2xl sm:text-3xl lg:text-4xl font-bold text-blue-600">
                      ${(proposal.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                </div>
              </div>
              )}

              {template?.show_payment_schedule !== false && !hideCostsOverride && billingPhases.length > 0 && <section className="mb-6" aria-label="Payment schedule" data-engagement-section="payment-schedule">
                <h4 className="mb-3 font-semibold text-gray-900">Payment Schedule</h4>
                {billingPhases.map((phase,index) => <div key={index} className="border-b border-gray-100 py-2 text-sm text-gray-700">
                  <div className="flex justify-between gap-3"><span>{phase.title || 'Payment '+(index+1)}</span><span className="font-medium">{phase.amount_type === 'percentage' ? phase.amount+'% · ' : ''}{formatCurrency(phase.amount_type === 'percentage' ? (proposal.total || 0)*phase.amount/100 : phase.amount)}</span></div>
                  {phase.notes && <p className="mt-1 break-words text-xs text-gray-600">{phase.notes}</p>}
                </div>)}
              </section>}


              {!hideExpiration && !expired && validityDate && (
                <div className="mb-6 flex items-center gap-2 text-xs text-gray-500 bg-gray-50 px-3 py-2 rounded-lg">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Valid until: {validityDate}</span>
                </div>
              )}

              {repContact && <section aria-label="Your representative" className="mb-6 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
                <p className="font-semibold text-gray-900 break-words">Your representative: {repContact.name}</p>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  {(repContact.office_phone || (repContact.phone_kind === 'office' ? repContact.phone : null)) && <a className="min-w-0 whitespace-nowrap text-blue-700 underline" href={`tel:${(repContact.office_phone || repContact.phone || '').replace(/[^+0-9]/g, '')}`}>Call the Office</a>}
                  {(repContact.rep_phone || (repContact.phone_kind === 'rep' ? repContact.phone : null)) && <a className="min-w-0 whitespace-nowrap text-blue-700 underline" href={`tel:${(repContact.rep_phone || repContact.phone || '').replace(/[^+0-9]/g, '')}`}>Call my Rep</a>}
                  {repContact.email && <a className="min-w-0 whitespace-nowrap text-blue-700 underline" href={`mailto:${repContact.email}`}>Email my Rep</a>}
                </div>
              </section>}

              {template?.show_accepted_payment_methods !== false && proposal.acceptance_methods?.includes('purchase_order') && (
                <p className="mb-4 text-sm text-gray-700">Purchase orders accepted{proposal.acceptance_methods.includes('payment') ? ' alongside payment' : ''}.</p>
              )}
              {contract?.content && template?.show_contract_terms !== false && <details className="mb-4 rounded-lg border border-gray-200 p-3 text-sm text-gray-700">
                <summary className="cursor-pointer font-semibold">{contract.name || 'Terms & Conditions'}</summary>
                <p className="mt-2 whitespace-pre-wrap break-words">{contract.content}</p>
              </details>}

              {/* Action Buttons */}
              <div data-engagement-section="actions" className="space-y-3">
                <button
                  data-engagement-action="question_clicked"
                  onClick={() => setShowQA(true)}
                  disabled={previewMode}
                  title={previewMode ? "Customer actions are disabled in preview" : undefined}
                  className="w-full px-4 py-3.5 border-2 border-blue-500 text-blue-600 rounded-xl hover:bg-blue-50 flex items-center justify-center gap-2 font-bold transition-all duration-200 hover:scale-105"
                >
                  <MessageSquare className="w-5 h-5" />
                  Ask Questions / Comment
                </button>

                {canTakeAction && (
                  <>
                    <button
                      data-engagement-action="approval_clicked"
                      onClick={handleApprove}
                      disabled={previewMode || submitting}
                      className="w-full px-4 py-3.5 bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2 font-bold transition-colors shadow-sm"
                    >
                      <CheckCircle className="w-5 h-5" />
                      Approve Proposal
                    </button>

                    <button
                      data-engagement-action="change_request_clicked"
                      onClick={() => { setActiveDecisionForm(activeDecisionForm === 'changes' ? null : 'changes'); setDeclineReason(''); setDeclineNotes(''); setComment(''); }}
                      aria-expanded={activeDecisionForm === 'changes'}
                      aria-controls="proposal-change-request-form"
                      disabled={previewMode}
                      title={previewMode ? "Customer actions are disabled in preview" : undefined}
                      className="w-full px-4 py-3.5 border-2 border-gray-300 text-gray-700 rounded-xl hover:bg-gray-50 flex items-center justify-center gap-2 font-bold transition-all duration-200"
                    >
                      <MessageSquare className="w-5 h-5" />
                      Request Changes
                    </button>

                    <button
                      data-engagement-action="decline_clicked"
                      onClick={() => { setActiveDecisionForm(activeDecisionForm === 'decline' ? null : 'decline'); setDeclinePromiseAcknowledged(false); setDeclineReason(''); setDeclineNotes(''); setComment(''); recordDecisionStep(activeDecisionForm === 'decline' ? 'decline_cancelled' : 'decline_started'); }}
                      aria-expanded={activeDecisionForm === 'decline'}
                      aria-controls="proposal-decline-form"
                      disabled={previewMode}
                      title={previewMode ? "Customer actions are disabled in preview" : undefined}
                      className="w-full px-4 py-3.5 border-2 border-red-200 text-red-600 rounded-xl hover:bg-red-50 flex items-center justify-center gap-2 font-medium transition-all duration-200"
                    >
                      <XCircle className="w-5 h-5" />
                      Decline Proposal
                    </button>
                  </>
                )}

                {/* Status Badges */}
                {proposal.status === 'approved' && (
                  <div className="p-4 bg-gradient-to-br from-green-50 to-emerald-50 border-2 border-green-200 rounded-xl flex items-start gap-3">
                    <div className="bg-green-500/20 p-2 rounded-lg">
                      <CheckCircle className="w-5 h-5 text-green-600" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-green-900">Approved</p>
                      <p className="text-xs text-green-700 mt-1">
                        This proposal has been approved and a project has been created.
                      </p>
                    </div>
                  </div>
                )}

                {proposal.status === 'declined' && (
                  <div className="p-4 bg-gradient-to-br from-red-50 to-orange-50 border-2 border-red-200 rounded-xl flex items-start gap-3">
                    <div className="bg-red-500/20 p-2 rounded-lg">
                      <XCircle className="w-5 h-5 text-red-600" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-red-900">Declined</p>
                      <p className="text-xs text-red-700 mt-1">
                        This proposal has been declined. We will be in touch shortly.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Request Changes / Comments Section */}
            {activeDecisionForm === 'changes' && (
              <div id="proposal-change-request-form" role="region" aria-label="Request proposal changes" className="bg-white rounded-2xl shadow-sm border border-gray-200 p-4 sm:p-6">
                <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <MessageSquare className="w-4 h-4" />
                  Request Changes / Questions
                </h3>
                <textarea
                  value={comment === 'open' ? '' : comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Please let us know what changes you'd like or any questions you have..."
                  rows={4}
                  className="w-full px-4 py-3 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                />
                <button
                  onClick={handleSubmitChangeRequest}
                  disabled={previewMode || submitting || !comment.trim() || comment === 'open'}
                  className="w-full mt-3 px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl disabled:opacity-50 font-bold transition-colors"
                >
                  {submitting ? 'Sending...' : 'Submit Feedback'}
                </button>
              </div>
            )}

            {/* Decline Section */}
            {activeDecisionForm === 'decline' && (
              <div id="proposal-decline-form" role="region" aria-label="Decline proposal" className="bg-white rounded-2xl shadow-sm border-2 border-red-200 p-4 sm:p-6">
                <h3 className="text-sm font-bold text-red-800 mb-1 flex items-center gap-2">
                  <XCircle className="w-4 h-4" />
                  Decline This Proposal
                </h3>
                {!declinePromiseAcknowledged && (
                  <div data-engagement-section="promise" className="rounded-xl border border-blue-200 bg-blue-50 p-4 mb-4 space-y-3">
                    <p className="text-sm font-bold text-blue-950">The Best Price. Guaranteed.</p>
                    <p className="text-sm text-blue-900">We want your proposal to be the perfect fit. Changes are easy, and we guarantee the best price against any competitor for the same scope of work. If you've received a better quote, give us the opportunity to match or beat it. Would you like us to make an adjustment?</p>
                    <button type="button" data-engagement-action="decline_to_changes_clicked" onClick={() => { setActiveDecisionForm('changes'); setDeclinePromiseAcknowledged(false); setDeclineReason(''); setDeclineNotes(''); recordDecisionStep('decline_to_changes'); }} className="w-full rounded-lg bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700">I'd Like to Request Changes</button>
                    <button type="button" data-engagement-action="decline_to_approval_clicked" onClick={() => { setActiveDecisionForm(null); setDeclinePromiseAcknowledged(false); setDeclineReason(''); setDeclineNotes(''); recordDecisionStep('decline_to_approval'); handleApprove(); }} disabled={previewMode || submitting} className="w-full rounded-lg border border-blue-300 bg-white px-4 py-3 text-sm font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50">Actually, I'd Like to Approve</button>
                    {(repContact?.email || repContact?.phone) && <div className="flex flex-wrap justify-center gap-3 text-sm">
                      {repContact.phone && <a href={`tel:${repContact.phone.replace(/[^+0-9]/g, '')}`} data-engagement-action="decline_rep_call_clicked" className="font-semibold text-blue-800 underline underline-offset-2">{repContact.phone_kind === 'office' ? 'Call the office' : `Call ${repContact.name}`}</a>}
                      {repContact.email && <a href={`mailto:${repContact.email}?subject=${encodeURIComponent('Question about proposal ' + proposal.proposal_number)}`} data-engagement-action="decline_rep_email_clicked" className="font-semibold text-blue-800 underline underline-offset-2">Email {repContact.name}</a>}
                    </div>}
                    <button type="button" data-engagement-action="decline_continue_clicked" onClick={() => { setDeclinePromiseAcknowledged(true); recordDecisionStep('decline_acknowledged'); }} className="w-full rounded-lg border border-blue-300 bg-white px-4 py-3 text-sm font-medium text-blue-900 hover:bg-blue-100">I Understand, but I Still Want to Decline</button>
                  </div>
                )}
                {declinePromiseAcknowledged && <p className="text-xs text-gray-500 mb-4">Please let us know why so we can improve our service.</p>}
                {declinePromiseAcknowledged && <>
                <div className="mb-3">
                  <label className="block text-xs font-medium text-gray-700 mb-1">Reason <span className="text-red-500">*</span></label>
                  <select
                    value={declineReason === 'open' ? '' : declineReason}
                    onChange={(e) => setDeclineReason(e.target.value)}
                    className="w-full px-3 py-2.5 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-red-400 focus:border-transparent text-sm"
                  >
                    <option value="">Select a reason...</option>
                    <option value="price_too_high">Price is too high</option>
                    <option value="went_with_competitor">Going with another company</option>
                    <option value="project_cancelled">Project cancelled / no longer needed</option>
                    <option value="timing">Not the right time</option>
                    <option value="scope_change">Scope changed / not what I expected</option>
                    <option value="changed_mind">I changed my mind</option>
                    <option value="dont_want_rep">I do not want to work with this representative</option>
                    <option value="dont_want_company">I do not want to work with this company</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="mb-4">
                  <label className="block text-xs font-medium text-gray-700 mb-1">Additional comments <span className="text-gray-400">(optional)</span></label>
                  <textarea
                    value={declineNotes}
                    onChange={(e) => setDeclineNotes(e.target.value)}
                    placeholder="Any additional details..."
                    rows={3}
                    className="w-full px-3 py-2.5 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-red-400 focus:border-transparent text-sm resize-none"
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => { setActiveDecisionForm(null); setDeclinePromiseAcknowledged(false); setDeclineReason(''); setDeclineNotes(''); setComment(''); }}
                    className="flex-1 px-4 py-2.5 border border-gray-300 text-gray-600 rounded-xl hover:bg-gray-50 font-medium text-sm transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleDecline}
                    disabled={previewMode || submitting || !declinePromiseAcknowledged || !declineReason || declineReason === 'open'}
                    className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl disabled:opacity-50 font-bold text-sm transition-colors"
                  >
                    {submitting ? 'Submitting...' : 'Confirm Decline'}
                  </button>
                </div>
                </>}
              </div>
            )}

            {!expired && proposal.deposit_amount_due > 0 && (template?.show_deposit_amount !== false || ['approved', 'accepted', 'approved_pending_action'].includes(proposal.status)) && (() => {
              const depositInvoice = relatedInvoices.find(inv => inv.id === proposal.deposit_invoice_id) ||
                relatedInvoices.find(inv => inv.invoice_type === 'deposit' as any) ||
                relatedInvoices.find(inv => inv.invoice_number?.toLowerCase().includes('deposit'));
              const isDepositPaid = proposal.deposit_paid || depositInvoice?.status === 'paid';
              const isDepositInvoiceReady = ['approved', 'accepted', 'approved_pending_action'].includes(proposal.status) && depositInvoice && depositInvoice.status === 'submitted' && depositInvoice.qbo_invoice_id;
              const isAwaitingInvoice = !depositInvoice && (proposal.status === 'approved' || proposal.status === 'approved_pending_action') && !isDepositPaid;

              return (
                <div className="bg-gradient-to-br from-gray-50 to-gray-100 border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-md">
                  <h3 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-2">
                    <DollarSign className="w-4 h-4" />
                    Deposit
                  </h3>

                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm text-gray-600">Amount</span>
                    <span className="text-lg font-bold text-gray-900">
                      ${(proposal.deposit_amount_due || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>

                  {isDepositPaid ? (
                    <div className="p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2">
                      <CheckCircle className="w-4 h-4 text-green-600 flex-shrink-0" />
                      <p className="text-sm font-medium text-green-800">Deposit Paid</p>
                    </div>
                  ) : isDepositInvoiceReady ? (
                    <>
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 mb-3">
                        <Clock className="w-4 h-4 text-amber-600 flex-shrink-0" />
                        <p className="text-sm font-medium text-amber-800">Deposit Invoice Ready</p>
                      </div>
                      <button
                        data-engagement-action="payment_clicked"
                        onClick={() => depositInvoice && handleInvoicePayment(depositInvoice)}
                        disabled={previewMode}
                        title={previewMode ? "Customer actions are disabled in preview" : undefined}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-sm transition-colors"
                      >
                        <CreditCard className="w-4 h-4" />
                        Pay Deposit Now
                      </button>
                    </>
                  ) : isAwaitingInvoice ? (
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg flex items-start gap-2">
                      <Clock className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
                      <p className="text-sm text-blue-800">
                        Your sales representative will send you a deposit invoice shortly. You can pay it from the Invoices tab once it arrives.
                      </p>
                    </div>
                  ) : (
                    <p className="text-sm text-gray-700">
                      A deposit of <span className="font-bold">${(proposal.deposit_amount_due || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> ({proposal.deposit_percent}%) is required upon approval.
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Related Invoices Panel */}
            {relatedInvoices.length > 0 && (
              <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-4 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="bg-blue-100 p-2 rounded-xl">
                    <FileText className="w-5 h-5 text-blue-600" />
                  </div>
                  <h3 className="text-base font-bold text-gray-900">
                    Invoice{relatedInvoices.length !== 1 ? 's' : ''}
                  </h3>
                  <span className="ml-auto text-xs font-semibold px-2 py-0.5 bg-blue-100 text-blue-700 rounded-full">
                    {relatedInvoices.length}
                  </span>
                </div>

                <div className="space-y-3">
                  {relatedInvoices.map((inv) => {
                    const isPaid = inv.status === 'paid';
                    const isOverdue = inv.status === 'overdue';
                    const statusColors: Record<string, string> = {
                      sent: 'bg-blue-100 text-blue-700',
                      submitted: 'bg-blue-100 text-blue-700',
                      partial: 'bg-amber-100 text-amber-700',
                      paid: 'bg-green-100 text-green-700',
                      overdue: 'bg-red-100 text-red-700',
                      draft: 'bg-gray-100 text-gray-600',
                    };
                    const badgeClass = statusColors[inv.status] || 'bg-gray-100 text-gray-600';

                    return (
                      <div
                        key={inv.id}
                        className={`rounded-xl border p-4 ${isOverdue ? 'border-red-200 bg-red-50/30' : 'border-gray-200 bg-gray-50/50'}`}
                      >
                        <div className="flex items-start justify-between gap-2 mb-3">
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-gray-900 leading-tight">
                              #{inv.invoice_number}
                            </p>
                            {inv.invoice_title && (
                              <p className="text-xs text-gray-500 mt-0.5 truncate">{inv.invoice_title}</p>
                            )}
                            <p className="text-xs text-gray-400 mt-0.5">
                              {new Date(inv.invoice_date).toLocaleDateString()}
                              {inv.due_date && ` · Due ${new Date(inv.due_date).toLocaleDateString()}`}
                            </p>
                          </div>
                          <span className={`flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full capitalize ${badgeClass}`}>
                            {inv.status}
                          </span>
                        </div>

                        <div className="flex items-center justify-between mb-3">
                          <div>
                            <p className="text-xs text-gray-500">
                              {isPaid ? 'Total Paid' : 'Amount Due'}
                            </p>
                            <p className={`text-lg font-bold ${isPaid ? 'text-green-600' : isOverdue ? 'text-red-600' : 'text-gray-900'}`}>
                              ${(isPaid ? inv.total : inv.amount_due).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                            </p>
                          </div>
                          {!isPaid && inv.amount_paid > 0 && (
                            <div className="text-right">
                              <p className="text-xs text-gray-500">Paid</p>
                              <p className="text-sm font-semibold text-green-600">
                                ${inv.amount_paid.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="flex gap-2">
                          {!isPaid && !(expired && isApprovalDeposit(inv)) && (
                            <button
                              data-engagement-action="payment_clicked"
                              onClick={() => handleInvoicePayment(inv)}
                              disabled={previewMode}
                              title={previewMode ? "Customer actions are disabled in preview" : undefined}
                              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg transition-colors"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              Pay Now
                            </button>
                          )}
                          <button
                            onClick={() => handleInvoicePrint(inv)}
                            disabled={previewMode || printingInvoiceId === inv.id}
                            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 border border-gray-300 text-gray-700 hover:bg-gray-100 text-xs font-semibold rounded-lg transition-colors disabled:opacity-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            {printingInvoiceId === inv.id ? 'Preparing...' : 'Print'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="mt-4 text-xs text-gray-400 text-center leading-relaxed">
                  Pay online via QuickBooks or print to mail a check.
                </p>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Approval Modal */}
      {!previewMode && showApprovalModal && proposal && (
        <ProposalApprovalModal
          proposalId={proposalId}
          proposalNumber={proposal.proposal_number}
          onClose={() => setShowApprovalModal(false)}
          onSuccess={handleApprovalSuccess}
        />
      )}

      {/* Q&A Chat */}
      {!previewMode && showQA && (
        <ProposalQA
          proposalId={proposalId}
          isPortal={true}
          customerName={customerName}
          onClose={() => { setShowQA(false); setQaContext({ roomId: null, lineItemId: null, label: null }); }}
          contextRoomId={qaContext.roomId}
          contextLineItemId={qaContext.lineItemId}
          contextLabel={qaContext.label}
          onMessagesChanged={loadUnreadCounts}
        />
      )}

      {/* Payment unavailable modal */}
      {paymentUnavailableInvoice && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="bg-amber-100 p-2.5 rounded-xl">
                <AlertCircle className="w-5 h-5 text-amber-600" />
              </div>
              <h3 className="text-base font-bold text-gray-900">Online Payment Unavailable</h3>
            </div>
            <p className="text-sm text-gray-600 mb-4 leading-relaxed">
              Invoice <span className="font-semibold">#{paymentUnavailableInvoice.invoice_number}</span> is not yet set up for online payment. Please contact us to pay by phone or mail a check.
            </p>
            <p className="text-sm text-gray-500 mb-5 leading-relaxed">
              You can also <button onClick={() => { handleInvoicePrint(paymentUnavailableInvoice); setPaymentUnavailableInvoice(null); }} className="text-blue-600 underline font-medium">print this invoice</button> for remittance by mail.
            </p>
            <button
              onClick={() => setPaymentUnavailableInvoice(null)}
              className="w-full px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-semibold text-sm transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <style>{`
        @keyframes slideInUp {
          from {
            opacity: 0;
            transform: translateY(20px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}
