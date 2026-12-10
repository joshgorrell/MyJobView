import { supabase } from './supabase';
import {
  fetchSalesKpis as readSalesKpis,
  fetchAllRepGoalProgress as readAllRepGoalProgress,
  fetchTvDashboardData as readTvDashboardData,
  type KpiScope,
  type DateRangeKey,
} from '../../supabase/functions/_shared/tv-sales-kpis';

export type {
  DateRangeKey, KpiScope, SalesKpis, RepGoalProgress, TvDashboardData,
} from '../../supabase/functions/_shared/tv-sales-kpis';

export const fetchSalesKpis = (scope: KpiScope, range?: DateRangeKey) => readSalesKpis(supabase, scope, range);
export const fetchAllRepGoalProgress = (orgId: string) => readAllRepGoalProgress(supabase, orgId);
export const fetchTvDashboardData = (orgId: string) => readTvDashboardData(supabase, orgId);
export const fetchCompanyKpis = (orgId: string) => fetchSalesKpis({ type: 'company', orgId });
