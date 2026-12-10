import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchAllRepGoalProgress, fetchTvDashboardData, type RepGoalProgress, type TvDashboardData,
} from './tv-sales-kpis.ts';

interface RecentSale {
  id: string;
  repId: string | null;
  creator: string | null;
  bookedAt: string;
  customerName?: string | null;
  orderName?: string | null;
  amount?: number | null;
}

export interface SalesTvSnapshot {
  officeName?: string;
  aging?: {
    toSubmissionDays: number | null;
    activeDays: number | null;
    toApprovalDays: number | null;
  };
  dealerName: string;
  dealerLogo: string;
  data: Pick<TvDashboardData, 'monthlyRevenue' | 'ytdTotal' | 'pipelineValue' | 'proposalsOut' | 'salesOrderCount'>;
  reps: RepGoalProgress[];
  recentSales: RecentSale[];
}

export async function loadSalesTvSnapshot(client: SupabaseClient, orgId: string, timeZone?: string): Promise<SalesTvSnapshot> {
  const [organization, data, reps, recent, proposals] = await Promise.all([
    client.from('organizations').select('name, logo_url').eq('id', orgId).maybeSingle(),
    fetchTvDashboardData(client, orgId, timeZone),
    fetchAllRepGoalProgress(client, orgId, timeZone),
    client.from('sales_orders')
      .select('id, sales_rep_id, created_by_name, booked_at, contract_total, contact:contacts(full_name,company_name), proposal:proposals!sales_orders_proposal_id_fkey(title)')
      .eq('organization_id', orgId)
      .not('status', 'in', '("cancelled","voided")')
      .not('booked_at', 'is', null)
      .order('booked_at', { ascending: false })
      .order('id')
      .limit(7),
    client.rpc('tv_proposal_metrics', { p_organization_id: orgId, p_office_id: null }),
  ]);
  if (organization.error) throw organization.error;
  if (recent.error) throw recent.error;
  if (proposals.error) throw proposals.error;
  const { monthlyRevenue, ytdTotal, salesOrderCount } = data;
  const { pipelineValue, proposalsOut, aging } = proposals.data;
  return {
    dealerName: organization.data?.name || '',
    dealerLogo: organization.data?.logo_url || '',
    data: { monthlyRevenue, ytdTotal, pipelineValue, proposalsOut, salesOrderCount },
    aging,
    reps,
    recentSales: (recent.data || []).map(row => ({
      id: row.id, repId: row.sales_rep_id, creator: row.created_by_name, bookedAt: row.booked_at,
      customerName: (Array.isArray(row.contact) ? row.contact[0] : row.contact)?.company_name || (Array.isArray(row.contact) ? row.contact[0] : row.contact)?.full_name || null,
      orderName: (Array.isArray(row.proposal) ? row.proposal[0] : row.proposal)?.title || null,
      amount: row.contract_total,
    })),
  };
}
