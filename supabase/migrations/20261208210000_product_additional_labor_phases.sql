-- Keep the existing primary phase and store additional defaults on the same
-- product row, so editing the product and its defaults is one atomic write.
ALTER TABLE public.products
  ADD COLUMN additional_labor_phases jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT products_additional_labor_phases_array
    CHECK (jsonb_typeof(additional_labor_phases) = 'array');

CREATE FUNCTION public.validate_product_additional_labor_phases()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.additional_labor_phases = '[]'::jsonb THEN
    RETURN NEW;
  END IF;
  IF NEW.labor_phase_id IS NULL OR EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(NEW.additional_labor_phases) AS entry(phase_id uuid, hours numeric)
    LEFT JOIN public.labor_phases phase
      ON phase.id = entry.phase_id AND phase.organization_id = NEW.organization_id
    WHERE phase.id IS NULL OR entry.phase_id = NEW.labor_phase_id
       OR entry.hours IS NULL OR entry.hours <= 0 OR entry.hours > 9999
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(NEW.additional_labor_phases) AS entry(phase_id uuid)
    GROUP BY entry.phase_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Select distinct labor phases from this organization and enter positive hours.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_product_additional_labor_phases
BEFORE INSERT OR UPDATE OF additional_labor_phases, labor_phase_id, organization_id
ON public.products
FOR EACH ROW EXECUTE FUNCTION public.validate_product_additional_labor_phases();
