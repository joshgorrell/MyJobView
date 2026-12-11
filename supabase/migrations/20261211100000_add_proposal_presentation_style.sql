-- Preserve all existing templates; style does not change any pricing settings.
ALTER TABLE public.proposal_report_templates
 ADD COLUMN IF NOT EXISTS presentation_style text NOT NULL DEFAULT 'classic';
ALTER TABLE public.proposal_report_templates
 ADD CONSTRAINT proposal_report_templates_presentation_style_check
 CHECK (presentation_style IN ('classic','residential_signature','commercial_professional'));
NOTIFY pgrst, 'reload schema';
