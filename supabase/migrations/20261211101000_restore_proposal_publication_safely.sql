-- Restore the recorded offer into a draft without deleting or re-keying
-- operational records. Older records are evidence only, not complete offers.
-- Structural changes require manual reconstruction; never cascade-delete.
CREATE FUNCTION private.restore_publication_fields(p_table regclass,p_id uuid,p_data jsonb,p_fields text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE assignments text; changed integer;
BEGIN
 SELECT string_agg(format('%I = r.%I',a.attname,a.attname),', ' ORDER BY a.attnum)
 INTO assignments FROM pg_catalog.pg_attribute a
 WHERE a.attrelid=p_table AND a.attnum>0 AND NOT a.attisdropped
   AND a.attgenerated='' AND a.attname=ANY(p_fields) AND p_data ? a.attname;
 IF assignments IS NULL THEN RETURN; END IF;
 EXECUTE format('UPDATE %s t SET %s FROM jsonb_populate_record(NULL::%s,$1) r WHERE t.id=$2',
   p_table,assignments,p_table) USING p_data,p_id;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Restore target changed; no changes saved' USING ERRCODE='23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION private.restore_publication_fields(regclass,uuid,jsonb,text[]) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.restore_portal_version(portal_version_id_param uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.proposal_portal_versions; p public.proposals; s jsonb; r jsonb; current_ids uuid[]; archived_ids uuid[];
BEGIN
 SELECT * INTO v FROM public.proposal_portal_versions WHERE id=portal_version_id_param;
 IF NOT FOUND OR NOT public.can_read_proposal_portal_history(v.proposal_id,v.organization_id) THEN
   RAISE EXCEPTION 'Proposal history access denied' USING ERRCODE='42501';
 END IF;
 SELECT * INTO p FROM public.proposals WHERE id=v.proposal_id AND organization_id=v.organization_id FOR UPDATE;
 IF NOT FOUND OR p.is_active_revision IS NOT TRUE OR p.status NOT IN ('designing','sent','viewed','portal','expired') THEN
   RAISE EXCEPTION 'Decided or inactive proposals cannot be restored' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM public.sales_orders WHERE proposal_id=p.id) THEN
   RAISE EXCEPTION 'A proposal linked to a sales order cannot be restored' USING ERRCODE='23514';
 END IF;
 IF v.capture_format<>'publication_presentation_v1' THEN
   RAISE EXCEPTION 'Historical snapshot is incomplete and cannot safely be restored' USING ERRCODE='23514';
 END IF;
 s:=v.snapshot_data;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['contact_id','customer_id','bill_to_contact_id','jobsite_id']) k
    WHERE to_jsonb(p)->k IS DISTINCT FROM s->'proposal'->k) THEN
   RAISE EXCEPTION 'Customer or site has changed; restore requires manual review' USING ERRCODE='23514';
 END IF;
 -- Verify the exact existing record identities before changing anything.
 SELECT array_agg(id ORDER BY id) INTO current_ids FROM public.proposal_rooms WHERE proposal_id=p.id AND organization_id=p.organization_id;
 SELECT array_agg((x->'room'->>'id')::uuid ORDER BY (x->'room'->>'id')::uuid) INTO archived_ids FROM jsonb_array_elements(s->'rooms') x;
 IF current_ids IS DISTINCT FROM archived_ids THEN RAISE EXCEPTION 'Rooms have changed; restore requires manual review' USING ERRCODE='23514'; END IF;
 SELECT array_agg(id ORDER BY id) INTO current_ids FROM public.proposal_line_items WHERE proposal_id=p.id AND organization_id=p.organization_id;
 SELECT array_agg((x->>'id')::uuid ORDER BY (x->>'id')::uuid) INTO archived_ids FROM jsonb_array_elements(s->'items') x;
 IF current_ids IS DISTINCT FROM archived_ids THEN RAISE EXCEPTION 'Items have changed; restore requires manual review' USING ERRCODE='23514'; END IF;
 SELECT array_agg(id ORDER BY id) INTO current_ids FROM public.proposal_settings WHERE proposal_id=p.id AND organization_id=p.organization_id;
 SELECT array_agg((x->>'id')::uuid ORDER BY (x->>'id')::uuid) INTO archived_ids FROM jsonb_array_elements(s->'settings') x;
 IF current_ids IS DISTINCT FROM archived_ids THEN RAISE EXCEPTION 'Settings have changed; restore requires manual review' USING ERRCODE='23514'; END IF;
 -- Preserve item identities, catalog relationships and operational associations.
 IF EXISTS(SELECT 1 FROM public.proposal_line_items i JOIN jsonb_array_elements(s->'items') x ON i.id=(x->>'id')::uuid
    WHERE i.proposal_id=p.id AND (to_jsonb(i)->'product_id' IS DISTINCT FROM x->'product_id'
      OR to_jsonb(i)->'room_id' IS DISTINCT FROM x->'room_id'
      OR to_jsonb(i)->'parent_line_item_id' IS DISTINCT FROM x->'parent_line_item_id'
      OR to_jsonb(i)->'is_customer_supplied' IS DISTINCT FROM x->'is_customer_supplied')) THEN
   RAISE EXCEPTION 'Item relationships have changed; restore requires manual review' USING ERRCODE='23514';
 END IF;
 -- Historical phase captures do not include IDs. Do not overwrite a different
 -- payment schedule or create/delete phases on the strength of phase order.
 IF (SELECT coalesce(jsonb_agg(jsonb_build_object('phase_order',b.phase_order,'title',b.title,
    'amount_type',b.amount_type,'amount',b.amount,'notes',b.notes) ORDER BY b.phase_order,b.id),'[]'::jsonb)
    FROM public.proposal_billing_phases b WHERE b.proposal_id=p.id)
    IS DISTINCT FROM s->'presentation'->'billing_phases' THEN
   RAISE EXCEPTION 'Payment schedule has changed; restore requires manual review' USING ERRCODE='23514';
 END IF;
 UPDATE public.proposals SET status='designing',is_portal_visible=false,is_locked=false,locked_at=NULL,locked_by=NULL,sent_at=NULL WHERE id=p.id;
 PERFORM private.restore_publication_fields('public.proposals'::regclass,p.id,s->'proposal',ARRAY[
   'title','customer_notes','scope_of_work','discount_amount','discount_percent','tax_rate',
   'deposit_percent','deposit_amount','require_deposit','acceptance_methods','payment_terms','report_template_id',
   'report_display_overrides','include_promise_page']);
 FOR r IN SELECT x->'room' FROM jsonb_array_elements(s->'rooms') x LOOP
   PERFORM private.restore_publication_fields('public.proposal_rooms'::regclass,(r->>'id')::uuid,r,ARRAY['name','description','sort_order','scope_of_work','image_url']);
 END LOOP;
 FOR r IN SELECT x FROM jsonb_array_elements(s->'settings') x LOOP
   PERFORM private.restore_publication_fields('public.proposal_settings'::regclass,(r->>'id')::uuid,r,ARRAY[
    'scope_of_work','contract_id','class_display_mode','deposit_type','deposit_amount','deposit_percent','require_deposit','acceptance_methods',
    'progress_invoice_terms','balance_payment_terms','cover_page_image_url','payment_terms_type','payment_schedule','project_management_percent',
    'system_design_percent','credit_card_fee_percent','misc_parts_percent','discount_percent','project_design_percent','show_classes_in_pdf',
    'class_summary_page','progress_billing_type','payment_methods_allowed','selected_areas']);
 END LOOP;
 FOR r IN SELECT x FROM jsonb_array_elements(s->'items') x LOOP
   PERFORM private.restore_publication_fields('public.proposal_line_items'::regclass,(r->>'id')::uuid,r,ARRAY[
    'description','quantity','unit_price','line_total','labor_hours','labor_rate','labor_total','sort_order','taxable',
    'item_type','is_hidden','class_id','is_customer_supplied','show_task_notes','show_programming_notes']);
 END LOOP;
 PERFORM public.calculate_proposal_totals(p.id);
 IF (SELECT total FROM public.proposals WHERE id=p.id) IS DISTINCT FROM v.total THEN
   RAISE EXCEPTION 'Current pricing rules do not reproduce the recorded investment; no changes saved' USING ERRCODE='23514';
 END IF;
 RETURN jsonb_build_object('success',true,'proposal_id',p.id,'restored_version',v.portal_version_number,
   'message','Recorded offer fields restored to Designing. Review current template, contract, catalog and validity before publishing.');
END $$;
REVOKE ALL ON FUNCTION public.restore_portal_version(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.restore_portal_version(uuid) TO authenticated;
NOTIFY pgrst,'reload schema';
