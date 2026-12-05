-- Validate draft selections against the same tenant catalog used for delivery candidates.
CREATE OR REPLACE FUNCTION public.validate_feedback_template_compatibility()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(NEW.steps) AS step(value)
    WHERE NOT public.feedback_template_compatible(NEW.timeline_key, step.value->>'template_key')
  ) THEN
    RAISE EXCEPTION 'Choose a dedicated template for this feedback timeline' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(NEW.steps) AS step(value)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.email_templates AS template
      WHERE template.organization_id = NEW.organization_id
        AND template.template_type::text = step.value->>'template_key'
        AND template.is_active IS TRUE
    )
  ) THEN
    RAISE EXCEPTION 'Choose an active template for this dealer' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER validate_feedback_template_compatibility
  BEFORE INSERT OR UPDATE ON public.feedback_timeline_drafts
  FOR EACH ROW EXECUTE FUNCTION public.validate_feedback_template_compatibility();
