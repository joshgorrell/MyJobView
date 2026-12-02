-- Read the saved message template in the same snapshot as the account result.
CREATE FUNCTION public.billing_reminder_message_dry_run(p_organization_id uuid, p_invoice_ids uuid[])
RETURNS TABLE (contact_id uuid, invoice_ids uuid[], amount_due numeric, stage_offset integer,
  as_of date, outcome text, template_subject text, template_body text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT result.*, template.item->>'subject', template.item->>'body'
  FROM public.billing_reminder_account_dry_run(p_organization_id, p_invoice_ids) result
  JOIN public.billing_reminder_drafts draft ON draft.organization_id = p_organization_id
  CROSS JOIN LATERAL jsonb_array_elements(draft.templates) template(item)
  WHERE (template.item->>'offset')::integer = result.stage_offset;
$$;

REVOKE ALL ON FUNCTION public.billing_reminder_message_dry_run(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_reminder_message_dry_run(uuid, uuid[]) TO authenticated;
