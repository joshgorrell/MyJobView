-- Package line snapshots are optional for existing legacy packages.
ALTER TABLE public.product_package_items
  ADD COLUMN IF NOT EXISTS package_unit_price numeric,
  ADD COLUMN IF NOT EXISTS package_labor_phase_id uuid,
  ADD COLUMN IF NOT EXISTS package_labor_hours numeric,
  ADD COLUMN IF NOT EXISTS package_labor_rate numeric;
