-- Existing package lines apply labor to each unit of material.
ALTER TABLE public.product_package_items
  ADD COLUMN IF NOT EXISTS package_labor_per_line boolean NOT NULL DEFAULT false;
