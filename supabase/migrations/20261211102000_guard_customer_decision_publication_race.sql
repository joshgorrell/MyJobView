-- Preserve the existing decision workflow and close the offline/edit race.
CREATE OR REPLACE FUNCTION public.submit_customer_proposal_decision(p_proposal_id uuid,p_expected_version integer,p_request_id uuid,p_action text,p_details jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.proposals; c public.contacts; receipt private.proposal_customer_decisions;
 outcome jsonb; snapshot jsonb; rep uuid; thread uuid; feedback uuid; method text; allowed text[];
BEGIN
 IF NOT private.verified_proposal_customer(p_proposal_id) THEN RAISE EXCEPTION 'Customer proposal authorization required' USING ERRCODE='42501';END IF;
 IF p_request_id IS NULL OR p_expected_version IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','decline','request_changes') OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR octet_length(p_details::text)>20000 THEN RAISE EXCEPTION 'Invalid decision request';END IF;
 SELECT * INTO p FROM public.proposals WHERE id=p_proposal_id FOR UPDATE;
 IF NOT FOUND OR p_expected_version IS DISTINCT FROM coalesce(p.current_portal_version,0) THEN RAISE EXCEPTION 'Proposal revised; reload the current proposal';END IF;
 -- The prior access check can precede a concurrent revision. Authorize the
 -- locked row again before looking up a receipt or performing a decision.
 IF p.is_portal_visible IS NOT TRUE OR NOT private.verified_proposal_customer(p.id) THEN
   RAISE EXCEPTION 'Proposal is no longer available for this decision' USING ERRCODE='42501';
 END IF;
 SELECT * INTO receipt FROM private.proposal_customer_decisions WHERE proposal_id=p.id AND request_id=p_request_id;
 IF FOUND THEN
  IF receipt.viewer_id IS DISTINCT FROM auth.uid() OR receipt.action IS DISTINCT FROM p_action OR receipt.details IS DISTINCT FROM p_details THEN RAISE EXCEPTION 'Request identifier already used for another decision';END IF;
  RETURN receipt.result;
 END IF;
 IF p.status NOT IN ('sent','viewed','portal') OR NOT p.is_active_revision OR p.sent_at IS NULL OR p.expires_at IS NULL OR p.expires_at<=now() THEN RAISE EXCEPTION 'Proposal is no longer available for this decision';END IF;
 SELECT * INTO c FROM public.contacts WHERE id=p.contact_id AND organization_id=p.organization_id;
 SELECT id INTO rep FROM public.profiles WHERE id=c.assigned_to AND organization_id=p.organization_id AND is_active AND role NOT IN ('portal_user','customer');
 IF rep IS NULL THEN RAISE EXCEPTION 'Your customer record needs an assigned representative. Please contact the office.';END IF;
 snapshot:=jsonb_build_object('proposal',to_jsonb(p),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.sort_order,i.id) FROM public.proposal_line_items i WHERE i.proposal_id=p.id AND i.organization_id=p.organization_id),'rooms',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.sort_order,r.id) FROM public.proposal_rooms r WHERE r.proposal_id=p.id AND r.organization_id=p.organization_id),'settings',(SELECT jsonb_agg(to_jsonb(s)) FROM public.proposal_settings s WHERE s.proposal_id=p.id AND s.organization_id=p.organization_id),'display',public.get_proposal_display_template(p.id,NULL)->'template');
 IF p_action='approve' THEN
  method:=p_details->>'method';
  SELECT coalesce(p.acceptance_methods,s.acceptance_methods,ARRAY['payment']) INTO allowed FROM (SELECT 1) dummy LEFT JOIN public.proposal_settings s ON s.proposal_id=p.id AND s.organization_id=p.organization_id;
  IF method IS NULL OR method NOT IN ('payment','purchase_order') OR NOT method=ANY(allowed) THEN RAISE EXCEPTION 'Acceptance method not allowed';END IF;
  IF method='purchase_order' AND nullif(trim(p_details->>'po_number'),'') IS NULL THEN RAISE EXCEPTION 'Purchase Order number is required';END IF;
  IF nullif(p_details->>'po_document_url','') IS NOT NULL AND p_details->>'po_document_url' !~ '^https://[^[:space:]]+$' THEN RAISE EXCEPTION 'Purchase order document must use HTTPS';END IF;
  IF length(coalesce(p_details->>'po_number',''))>200 OR length(coalesce(p_details->>'po_document_url',''))>2000 THEN RAISE EXCEPTION 'Invalid purchase order details';END IF;
  UPDATE public.proposals SET status='approved',approved_by=auth.uid(),approved_at=now(),approval_completed_at=now(),accepted_via_method=method,
   purchase_order_number=CASE WHEN method='purchase_order' THEN trim(p_details->>'po_number') ELSE purchase_order_number END,
   po_document_url=CASE WHEN method='purchase_order' THEN nullif(p_details->>'po_document_url','') ELSE po_document_url END WHERE id=p.id RETURNING * INTO p;
  IF p.sales_order_id IS NULL THEN RAISE EXCEPTION 'Approval did not create its sales order';END IF;
  outcome:=jsonb_build_object('status','approved','sales_order_id',p.sales_order_id,'deposit_invoice_id',p.deposit_invoice_id);
  INSERT INTO public.proposal_activity(organization_id,proposal_id,activity_type,viewer_user_id,portal_version_number,metadata) VALUES(p.organization_id,p.id,'accepted',auth.uid(),p.current_portal_version,jsonb_build_object('method',method,'request_id',p_request_id));
 ELSIF p_action='decline' THEN
  IF p_details->'promise_acknowledged' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Review Our Promise before declining';END IF;
  feedback:=private.apply_proposal_decline(p.id,p_details->>'reason',p_details->>'notes','customer_portal');
  outcome:=jsonb_build_object('status','declined','feedback_id',feedback);
 ELSE
  IF nullif(trim(p_details->>'message'),'') IS NULL OR length(p_details->>'message')>4000 THEN RAISE EXCEPTION 'Change request must contain 1 to 4000 characters';END IF;
  thread:=private.customer_proposal_thread(p.id);
  INSERT INTO public.messages(organization_id,thread_id,author_id,author_name,author_type,body,is_internal,is_read,portal_version_number) VALUES(p.organization_id,thread,c.id,coalesce(c.full_name,c.contact_name,'Customer'),'customer',trim(p_details->>'message'),false,false,p.current_portal_version);
  UPDATE public.proposals SET customer_change_requested_at=now(),customer_change_requested_version=p.current_portal_version WHERE id=p.id;
  INSERT INTO public.proposal_activity(organization_id,proposal_id,activity_type,viewer_user_id,portal_version_number,metadata) VALUES(p.organization_id,p.id,'decision_step',auth.uid(),p.current_portal_version,jsonb_build_object('step','change_request_submitted','thread_id',thread,'source','customer_portal'));
  outcome:=jsonb_build_object('status',p.status,'thread_id',thread);
 END IF;
 INSERT INTO private.proposal_customer_decisions(proposal_id,request_id,viewer_id,portal_version,action,details,result,evidence) VALUES(p.id,p_request_id,auth.uid(),p_expected_version,p_action,p_details,outcome,snapshot);
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION public.submit_customer_proposal_decision(uuid,integer,uuid,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.submit_customer_proposal_decision(uuid,integer,uuid,text,jsonb) TO authenticated;

NOTIFY pgrst,'reload schema';
