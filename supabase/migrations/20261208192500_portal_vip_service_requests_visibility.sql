alter table public.company_settings add column portal_vip_service_requests_enabled boolean;

comment on column public.company_settings.portal_vip_service_requests_enabled is
  'Separately controls the VIP Service Requests portal section. NULL inherits portal_tasks_enabled until saved by a dealer admin.';
