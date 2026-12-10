export interface Profile {
  contact_id?: string | null;
  is_technician?: boolean;
  is_sales_rep?: boolean;
  id: string;
  employment_type?: 'hourly' | 'job_time' | 'salary' | null;
  requires_daily_clock?: boolean;
  points_earned?: number;
  email: string;
  full_name: string;
  first_name?: string;
  last_name?: string;
  username: string;
  role: 'admin' | 'finance' | 'manager' | 'service_manager' | 'sales' | 'tech';
  role_id?: string | null;
  additional_role_ids?: string[];
  employment_classification?: 'employee' | 'non_employee' | 'unreviewed' | null;
  is_active: boolean;
  avatar_url: string | null;
  email_leads: boolean;
  notify_on_mention?: boolean;
  notify_on_lead_assigned?: boolean;
  notify_on_fishbowl?: boolean;
  notify_on_escalated?: boolean;
  notify_on_lead_status?: boolean;
  notify_on_product_requests?: boolean;
  organization_id?: string | null;
  primary_office_id?: string | null;
  default_proposal_report_template_id?: string | null;
  can_see_all_review_requests?: boolean;
  default_office_id?: string | null;
  can_view_team_pulse?: boolean;
  can_access_recur?: boolean;
  can_send_portal_invites?: boolean;
  can_send_lost_opportunity_reviews?: boolean;
  can_view_lost_opportunity_submissions?: boolean;
  notify_lost_opportunity_submissions?: boolean;
  can_view_prospects?: boolean;
  can_edit_contacts?: boolean;
  can_edit_products?: boolean;
  can_manage_monitoring_services?: boolean;
  can_edit_contact_assignments?: boolean;
  can_delete_invoices?: boolean;
  can_create_purchase_orders?: boolean;
  can_create_work_orders?: boolean;
  can_create_proposals?: boolean;
  last_seen_fishbowl_at: string | null;
  last_seen_punchlist_at: string | null;
  default_calendar_view: string | null;
  ui_theme?: 'light' | 'dark' | 'classic' | 'mjv' | 'newspaper' | 'system';
  created_at: string;
  updated_at: string;
}

export interface Lead {
  contact_id?: string | null;
  converted_from_contact_id?: string | null;
  priority?: string | null;
  id: string;
  company_name: string | null;
  contact_name: string;
  username: string;
  email: string | null;
  phone: string | null;
  opportunity_description: string | null;
  status: 'unclaimed' | 'claimed' | 'escalated' | 'closed_won' | 'closed_lost' | 'in_progress';
  assigned_to: string | null;
  created_by: string | null;
  office_id: string | null;
  is_fishbowl: boolean;
  lead_source?: 'manual' | 'kiosk' | 'website' | 'referral' | 'import' | 'other' | 'email_forward';
  claimed_at: string | null;
  escalated_at: string | null;
  qbo_customer_id: string | null;
  time_to_claim_seconds: number | null;
  unclaimed_duration_seconds: number | null;
  is_incomplete?: boolean;
  last_contact_date?: string | null;
  reminder_date?: string | null;
  converted_at?: string | null;
  raw_email_content?: string | null;
  raw_email_subject?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Contact {
  business_contact_id?: string | null;
  id: string;
  /**
   * contact_type encodes both entity shape AND sales status:
   * - 'lead'     : showed interest, inbound inquiry, requesting a quote
   * - 'prospect' : being pursued, cold outreach, no interest expressed yet
   * - 'person'   : a customer (individual)
   * - 'business' : a customer (company)
   *
   * is_prospect is a derived field kept in sync by DB trigger:
   *   is_prospect = (contact_type = 'prospect')
   * Do NOT set is_prospect directly — change contact_type instead.
   */
  contact_type: 'person' | 'business' | 'lead' | 'prospect';
  company_name: string | null;
  contact_name: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  title: string | null;
  username: string;
  email: string | null;
  phone: string | null;
  business_phone: string | null;
  street_address: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  country: string | null;
  notes: string | null;
  qbo_customer_id: string | null;
  business_card_photo_url: string | null;
  business_card_photo: string | null;
  is_tax_exempt: boolean | null;
  is_prospect: boolean;
  temperature: 'hot' | 'warm' | 'cold' | 'on_fire' | null;
  portal_access_enabled: boolean;
  tax_rate: number | null;
  tax_jurisdiction_id: string | null;
  default_payment_terms: string | null;
  assigned_to: string | null;
  last_contact_date: string | null;
  office_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type ContactSalesStatus = 'prospect' | 'lead' | 'customer';

export function getContactSalesStatus(contact: Pick<Contact, 'contact_type'>): ContactSalesStatus {
  if (contact.contact_type === 'lead') return 'lead';
  if (contact.contact_type === 'prospect') return 'prospect';
  return 'customer';
}

export interface ContactTag {
  id: string;
  contact_id: string;
  tag: string;
  created_at: string;
}

export interface LeadTag {
  id: string;
  lead_id: string;
  tag: string;
  created_at: string;
}

export interface LeadMessage {
  id: string;
  lead_id: string;
  user_id: string | null;
  message: string;
  mentions: string[];
  created_at: string;
  profiles?: Profile;
}

export interface Notification {
  id: string;
  user_id: string;
  type: 'lead_assigned' | 'fishbowl_lead' | 'escalated' | 'mention' | 'lead_claimed' | 'lead_updated';
  lead_id: string | null;
  message_id: string | null;
  title: string;
  body: string | null;
  is_read: boolean;
  created_at: string;
  leads?: Lead;
}

export interface FeedEvent {
  id: string;
  event_type: 'lead_created' | 'lead_assigned' | 'lead_claimed' | 'message_posted' | 'lead_escalated' | 'lead_updated' | 'lead_closed';
  lead_id: string | null;
  message_id: string | null;
  user_id: string | null;
  metadata: Record<string, any>;
  created_at: string;
  leads?: Lead;
  lead_messages?: LeadMessage;
  profiles?: Profile;
}

export interface LeadWithDetails extends Lead {
  profiles?: Profile;
  assigned_profile?: Profile;
  lead_tags?: LeadTag[];
  message_count?: number;
}

export interface BusinessCard {
  organization_id?: string | null;
  banner_url?: string | null;
  id: string;
  user_id: string | null;
  slug: string;
  full_name: string;
  title: string;
  email: string;
  phone: string;
  photo_url: string | null;
  bio: string | null;
  linkedin_url: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ContactCapture {
  id: string;
  business_card_id: string;
  contact_phone: string;
  contact_name: string | null;
  captured_by: string | null;
  sms_sent: boolean;
  sms_sent_at: string | null;
  sms_delivered: boolean;
  created_at: string;
}

export interface Task {
  id: string;
  is_support_request?: boolean;
  lead_id: string | null;
  contact_id: string | null;
  project_id?: string | null;
  work_order_id?: string | null;
  proposal_id?: string | null;
  reminder_date?: string | null;
  google_calendar_event_id?: string | null;
  assigned_to?: string | null;
  assigned_department_id?: string | null;
  user_id: string;
  title: string;
  description: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  profiles?: Profile;
  contacts?: Contact;
}

export interface CompanySettings {
  id: string;
  company_name: string;
  google_maps_api_key?: string | null;
  lost_review_followup_enabled?: boolean;
  lost_review_followup_days?: number;
  company_email?: string | null;
  company_logo_url: string | null;
  print_accent_color?: string | null;
  business_card_banner_url?: string | null;
  business_card_use_shared_banner?: boolean;
  website: string | null;
  portal_url?: string | null;
  from_email?: string | null;
  from_name?: string | null;
  reply_to_email?: string | null;
  welcome_support_email?: string | null;
  job_module_enabled?: boolean;
  job_module_settings?: {
    commission_defaults?: {
      basis: 'gross' | 'profit';
      rates: {
        sales: number;
        project_manager: number;
        designer: number;
        installer: number;
      };
    };
    tax_rate?: number;
    deposit_default_percent?: number;
    invoice_terms?: string;
    stripe_account_id?: string;
  };
  created_at: string;
  updated_at: string;
}

export interface CompanyOffice {
  dispatch_opens_at?: string | null;
  dispatch_closes_at?: string | null;
  google_review_url?: string | null;
  id: string;
  office_name: string;
  phone: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  latitude?: number | null;
  longitude?: number | null;
  is_headquarters?: boolean;
  display_order: number;
  created_at: string;
  updated_at: string;
}

export interface DiscussionPost {
  id: string;
  user_id: string;
  lead_id: string | null;
  parent_id: string | null;
  content: string;
  post_type: 'task' | 'question' | 'general';
  mentions: string[];
  hashtags: string[];
  created_at: string;
  updated_at: string;
  profiles?: Profile;
  leads?: Lead;
  like_count?: number;
  user_has_liked?: boolean;
  replies?: DiscussionPost[];
  reply_count?: number;
}

export interface QuickBooksSettings {
  last_synced_at?: string | null;
  security_monitoring_item_id?: string | null;
  service_labor_item_id?: string | null;
  service_parts_item_id?: string | null;
  payments_enabled?: boolean;
  id: string;
  access_token: string | null;
  refresh_token: string | null;
  realm_id: string | null;
  token_expires_at: string | null;
  is_connected: boolean;
  environment: string | null;
  company_name: string | null;
  auto_import_customers: boolean;
  auto_import_complete_data: boolean;
  auto_sync_enabled: boolean;
  last_customer_sync_at: string | null;
  last_invoice_sync_at: string | null;
  last_payment_sync_at: string | null;
  last_reconciliation_at: string | null;
  last_fetch_count: number | null;
  last_fetch_completed_at: string | null;
  last_webhook_at: string | null;
  sync_health: string | null;
  invoice_sync_status: string | null;
  payment_sync_status: string | null;
  customer_sync_status: string | null;
  last_error: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface FeatureSuggestion {
  id: string;
  user_id: string;
  title: string;
  description: string;
  status: 'pending' | 'in_review' | 'completed' | 'declined';
  admin_notes: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  profiles?: Profile;
}

export interface UserOffice {
  id: string;
  user_id: string;
  office_id: string;
  created_at: string;
  company_offices?: CompanyOffice;
}

export interface LaborPhase {
  id: string;
  name: string;
  description?: string | null;
  default_rate?: number | null;
  sort_order?: number;
}

export interface Product {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  category: string | null;
  sku: string | null;
  item_type: 'labor' | 'material' | 'both' | null;
  is_taxable: boolean | null;
  unit_price: number;
  our_price?: number;
  cost: number | null;
  unit: string;
  item_name?: string | null;
  manufacturer_id?: string | null;
  manufacturer_model_number?: string | null;
  default_qty?: number | null;
  class_id?: string | null;
  subcategory?: string | null;
  manufacturers?: { name: string } | null;
  sales_description?: string | null;
  purchase_description?: string | null;
  default_install_task?: string | null;
  default_programming_hours?: number | null;
  default_programming_notes?: string | null;
  image_url?: string | null;
  product_link?: string | null;
  default_labor_hours?: number | null;
  additional_labor_phases?: { phase_id: string; hours: number }[];
  labor_phase_id?: string | null;
  portal_io_product_id: string | null;
  portal_io_data: Record<string, any> | null;
  is_active: boolean;
  is_discontinued?: boolean;
  created_at: string;
  updated_at: string;
}

export interface Proposal {
  id: string;
  company_id: string;
  contact_id: string;
  lead_id: string | null;
  proposal_number: string;
  title: string;
  status: 'designing' | 'ready_to_submit' | 'sent' | 'viewed' | 'portal' | 'approved' | 'approved_pending_action' | 'declined' | 'cancelled' | 'expired' | 'archived';
  valid_until: string | null;
  notes: string | null;
  customer_notes: string | null;
  archived_at?: string | null;
  archived_by?: string | null;
  auto_archived?: boolean;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  total: number;
  deposit_percent: number;
  deposit_amount: number;
  deposit_amount_due?: number | null;
  approval_completed_at?: string | null;
  require_deposit?: boolean;
  deposit_paid?: boolean;
  discount_amount?: number;
  project_management_amount?: number;
  project_design_amount?: number;
  system_design_amount?: number;
  credit_card_fee_amount?: number;
  misc_parts_amount?: number;
  custom_modifier_1_amount?: number;
  custom_modifier_2_amount?: number;
  created_by: string;
  sent_at: string | null;
  viewed_at: string | null;
  approved_at: string | null;
  declined_at: string | null;
  decline_reason?: string | null;
  decline_notes?: string | null;
  declined_by?: 'customer' | 'rep' | 'company' | null;
  created_at: string;
  updated_at: string;
  expires_at?: string | null;
  last_renewed_at?: string | null;
  renewal_count?: number;
  is_revision?: boolean;
  parent_proposal_id?: string | null;
  revision_name?: string | null;
  is_active_revision?: boolean;
  is_portal_visible?: boolean;
  revision_number?: number;
  revision_count?: number;
  is_locked?: boolean;
  locked_at?: string | null;
  locked_by?: string | null;
  template_id?: string | null;
  last_emailed_at?: string | null;
  last_emailed_by?: string | null;
  bill_to_contact_id?: string | null;
  bill_to_send_to?: 'customer' | 'bill_to' | 'both';
  bill_to_contact?: Contact;
  contacts?: Contact;
  profiles?: Profile;
  leads?: Lead;
  report_template_id?: string | null;
}

export interface ProposalRoom {
  organization_id?: string | null;
  id: string;
  proposal_id: string;
  name: string;
  description: string | null;
  sort_order: number;
  show_scope: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProposalLineItem {
  id: string;
  proposal_id: string;
  room_id: string | null;
  product_id: string | null;
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  cost: number | null;
  line_total: number;
  sort_order: number;
  is_custom: boolean;
  created_at: string;
  updated_at: string;
  products?: Product;
  labor_hours?: number | null;
  labor_rate?: number | null;
  labor_total?: number | null;
  item_type?: string | null;
  task_notes?: string | null;
  parent_item_id?: string | null;
  display_mode?: 'itemized' | 'bundle' | 'collapsed';
  accessories?: ProposalLineItem[];
  programming_labor_hours?: number | null;
  programming_notes?: string | null;
  show_programming_notes?: boolean;
  show_task_notes?: boolean;
  is_hidden?: boolean;
  labor_phase_id?: string | null;
  labor_phases?: LaborPhase | null;
  class_id?: string | null;
  is_taxable?: boolean;
  task_completed?: boolean;
  is_customer_supplied?: boolean;
}

export interface ProposalWithDetails extends Proposal {
  rooms: (ProposalRoom & {
    line_items: ProposalLineItem[];
  })[];
}

export interface DiscontinuedItem {
  line_item_id: string;
  product_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  cost: number;
  line_total: number;
  product_name: string;
}

export interface PricingChangedItem {
  line_item_id: string;
  product_id: string;
  description: string;
  quantity: number;
  old_unit_price: number;
  new_unit_price: number;
  old_cost: number;
  new_cost: number;
  old_line_total: number;
  new_line_total: number;
  price_difference: number;
  line_difference: number;
  product_name: string;
}

export interface UnchangedItem {
  line_item_id: string;
  product_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  cost: number;
  line_total: number;
  product_name: string;
}

export interface ProposalPricingAnalysis {
  discontinued_items: DiscontinuedItem[];
  pricing_changed_items: PricingChangedItem[];
  pricing_unchanged_items: UnchangedItem[];
  summary: {
    old_total: number;
    new_total: number;
    difference: number;
    has_discontinued: boolean;
    has_pricing_changes: boolean;
  };
}

export interface PricingUpdateOptions {
  update_pricing: boolean;
  convert_discontinued_to_custom: boolean;
  new_status: 'designing' | 'sent';
  expires_at?: string;
  is_portal_visible?: boolean;
}

export type AgreementType = 'monitoring' | 'maintenance' | 'equipment_warranty';

export type SystemType =
  | 'security'
  | 'surveillance'
  | 'access_control'
  | 'audio_video'
  | 'automation'
  | 'networking'
  | 'lighting_control'
  | 'other';

export const AGREEMENT_TYPE_LABELS: Record<AgreementType, string> = {
  monitoring: 'Monitoring Agreement',
  maintenance: 'Maintenance Agreement',
  equipment_warranty: 'Equipment Extended Warranty',
};

export const AGREEMENT_TYPE_COLORS: Record<AgreementType, string> = {
  monitoring: 'blue',
  maintenance: 'green',
  equipment_warranty: 'amber',
};

export const SYSTEM_TYPE_LABELS: Record<SystemType, string> = {
  security: 'Security',
  surveillance: 'Surveillance',
  access_control: 'Access Control',
  audio_video: 'Audio / Video',
  automation: 'Automation',
  networking: 'Networking',
  lighting_control: 'Lighting Control',
  other: 'Other',
};

export const SERVICE_SCHEDULE_LABELS: Record<string, string> = {
  quarterly: 'Quarterly',
  semi_annual: 'Semi-Annual',
  annual: 'Annual',
};

export const EQUIPMENT_WARRANTY_MAX_AGE_MONTHS = 15;

export interface CustomerPurchasedEquipment {
  product_id: string;
  product_name: string;
  manufacturer: string | null;
  model_number: string | null;
  sku: string | null;
  category: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  proposal_id: string;
  sales_order_id: string | null;
  project_id: string | null;
  purchase_date: string | null;
  age_months: number | null;
}

export type BillingPreference = 'monthly' | 'annual';

export const BILLING_PREFERENCE_LABELS: Record<BillingPreference, string> = {
  monthly: 'Monthly Billing',
  annual: 'Annual Billing',
};

export type AnnualDiscountType = 'percentage' | 'flat' | 'none';

export type BillingProrationRule = 'full_period' | 'prorate_partial' | 'next_cycle';

export interface CustomerBillingPreference {
  id: string;
  contact_id: string;
  billing_preference: BillingPreference;
  effective_date: string;
  override_flag: boolean;
  override_reason: string | null;
  last_updated_by: string | null;
  last_updated_at: string;
}

export interface BillingConfigSettings {
  annual_billing_enabled: boolean;
  default_billing_preference: BillingPreference;
  annual_discount_type: AnnualDiscountType;
  annual_discount_percentage: number;
  annual_discount_flat_amount: number;
  customer_can_change_billing_preference: boolean;
  staff_can_override_billing_preference: boolean;
  billing_proration_rule: BillingProrationRule;
  billing_change_effective_date: 'immediate' | 'next_cycle';
  default_auto_renew: boolean;
  grace_period_days: number;
}

export function calculateAnnualDiscount(
  annualSubtotal: number,
  discountType: AnnualDiscountType,
  discountPercentage: number,
  discountFlatAmount: number
): number {
  if (discountType === 'percentage') {
    return Math.round(annualSubtotal * (discountPercentage / 100) * 100) / 100;
  } else if (discountType === 'flat') {
    return Math.min(discountFlatAmount, annualSubtotal);
  }
  return 0;
}

