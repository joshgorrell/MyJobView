-- NULL means Cable Tracker is disabled. Existing catalog rows remain unchanged.
alter table public.products add column if not exists cable_prefix text;
alter table public.products add constraint products_cable_prefix_format check (cable_prefix is null or cable_prefix ~ '^[A-Z][A-Z0-9]{0,11}$');
