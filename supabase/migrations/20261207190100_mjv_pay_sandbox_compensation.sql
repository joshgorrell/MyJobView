-- Payment-driven compensation uses actual collections, while invoices retain
-- their normal customer-facing balance and status during testing.

CREATE OR REPLACE FUNCTION private.reconcile_unlocked_invoice_commissions(p_invoice_id uuid,p_organization_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE collected numeric;
BEGIN
  SELECT greatest(CASE WHEN ledger.has_sandbox THEN ledger.actual_principal
    ELSE coalesce(i.amount_paid,0) END,0)
  INTO collected
  FROM public.invoices i
  CROSS JOIN LATERAL (
    SELECT coalesce(bool_or(p.provider_environment='sandbox'),false) AS has_sandbox,
      coalesce(sum(p.amount-coalesce(p.convenience_fee_amount,0))
        FILTER (WHERE p.provider_environment IS DISTINCT FROM 'sandbox'),0) AS actual_principal
    FROM public.payments p
    WHERE p.invoice_id=i.id AND p.organization_id=i.organization_id
  ) ledger
  WHERE i.id=p_invoice_id AND i.organization_id=p_organization_id;
  UPDATE public.commission_records c SET
    basis_amount=b.basis,
    total_potential_commission=round(b.basis*c.commission_rate/100,2),
    amount_collected=collected,
    amount_earned=CASE WHEN i.total>0 THEN round(round(b.basis*c.commission_rate/100,2) * least(collected/i.total,1),2) ELSE 0 END,
    status=CASE WHEN i.total<=0 OR collected<=0 THEN 'pending' WHEN collected>=i.total THEN 'ready_to_pay' ELSE 'accruing' END,
    updated_at=now()
  FROM public.invoices i
  CROSS JOIN LATERAL (
    SELECT CASE WHEN i.total<=0 THEN 0 ELSE public.commissionable_invoice_amount(i) END AS basis
  ) b
  WHERE i.id=p_invoice_id AND i.organization_id=p_organization_id
    AND c.invoice_id=i.id AND c.organization_id=i.organization_id
    AND c.compensation_program_revision>0 AND c.basis_type='gross'
    AND c.status IN ('pending','accruing','ready_to_pay')
    AND coalesce(c.amount_paid,0)=0 AND c.approval_status='pending_approval';
  UPDATE public.commission_records c SET
    amount_collected=collected,
    amount_earned=c.total_potential_commission * least(collected/i.total,1),
    status=CASE WHEN collected<=0 THEN 'pending' WHEN collected>=i.total THEN 'ready_to_pay' ELSE 'accruing' END,
    updated_at=now()
  FROM public.invoices i
  WHERE i.id=p_invoice_id AND i.organization_id=p_organization_id
    AND c.invoice_id=i.id AND c.organization_id=i.organization_id AND i.total>0
    AND (coalesce(c.compensation_program_revision,0)=0 OR c.basis_type<>'gross')
    AND c.status IN ('pending','accruing','ready_to_pay')
    AND coalesce(c.amount_paid,0)=0 AND c.approval_status='pending_approval';
END;
$$;

CREATE OR REPLACE FUNCTION private.reconcile_employee_invoice_rewards(p_invoice uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices;src record;pay record;account private.employee_payment_reward_accounts;
 available numeric;principal numeric;allocated numeric;ratio numeric;net_before numeric;net_after numeric;desired integer;delta integer;
BEGIN
 SELECT * INTO inv FROM public.invoices WHERE id=p_invoice FOR UPDATE;
 FOR src IN SELECT DISTINCT organization_id,user_id FROM private.employee_payment_reward_sources WHERE invoice_id=p_invoice ORDER BY organization_id,user_id LOOP
  INSERT INTO private.employee_payment_reward_accounts(organization_id,user_id) VALUES(src.organization_id,src.user_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM private.employee_payment_reward_accounts WHERE organization_id=src.organization_id AND user_id=src.user_id FOR UPDATE;
 END LOOP;
 UPDATE private.employee_payment_reward_sources SET net_collected=0 WHERE invoice_id=p_invoice;
 available:=greatest(coalesce(inv.total,0),0);
 IF inv.id IS NOT NULL AND inv.total>0 AND inv.status NOT IN ('draft','void','voided','cancelled') THEN
  ratio:=greatest(0,least(inv.total,inv.total-coalesce(inv.tax_amount,0)))/inv.total;
  FOR pay IN SELECT * FROM public.payments WHERE invoice_id=p_invoice AND provider_environment IS DISTINCT FROM 'sandbox' ORDER BY created_at,id LOOP
   principal:=greatest(0,pay.amount-coalesce(pay.convenience_fee_amount,0));
   allocated:=least(available,principal);available:=greatest(0,available-principal);
   net_before:=round((inv.total-available-allocated)*ratio,2);net_after:=round((inv.total-available)*ratio,2);
   UPDATE private.employee_payment_reward_sources SET net_collected=net_after-net_before
   WHERE payment_id=pay.id AND organization_id=inv.organization_id AND pay.organization_id=inv.organization_id;
  END LOOP;
 END IF;
 FOR src IN SELECT DISTINCT organization_id,user_id FROM private.employee_payment_reward_sources WHERE invoice_id=p_invoice ORDER BY organization_id,user_id LOOP
  SELECT * INTO STRICT account FROM private.employee_payment_reward_accounts WHERE organization_id=src.organization_id AND user_id=src.user_id;
  SELECT floor(coalesce(sum(net_collected*rate),0))::integer INTO desired FROM private.employee_payment_reward_sources
   WHERE organization_id=src.organization_id AND user_id=src.user_id;
  delta:=desired-account.posted_points;
  IF delta<>0 THEN
   PERFORM private.post_reward_points(src.organization_id,src.user_id,delta,'invoice_payment',p_invoice,
    'Invoice payment points (sales tax and payment fees excluded)','invoice-action:'||src.user_id||':'||(account.revision+1));
   UPDATE private.employee_payment_reward_accounts SET posted_points=desired,revision=revision+1 WHERE organization_id=src.organization_id AND user_id=src.user_id;
  END IF;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION private.employee_reward_payment_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv public.invoices;cfg public.employee_action_reward_settings;rep uuid;
BEGIN
 IF TG_OP='INSERT' AND NEW.provider_environment IS DISTINCT FROM 'sandbox' THEN
  SELECT * INTO inv FROM public.invoices WHERE id=NEW.invoice_id;
  SELECT * INTO cfg FROM public.employee_action_reward_settings WHERE organization_id=inv.organization_id;
  SELECT assigned_to INTO rep FROM public.contacts WHERE id=inv.contact_id AND organization_id=inv.organization_id;
  IF cfg.enabled AND cfg.invoice_points_per_dollar>0 AND NEW.organization_id=inv.organization_id
   AND EXISTS(SELECT 1 FROM public.profiles WHERE id=rep AND organization_id=inv.organization_id AND is_active AND role NOT IN ('portal_user','customer')) THEN
   INSERT INTO private.employee_payment_reward_sources(payment_id,organization_id,invoice_id,user_id,rate)
    VALUES(NEW.id,inv.organization_id,inv.id,rep,cfg.invoice_points_per_dollar) ON CONFLICT DO NOTHING;
  END IF;
 END IF;
 IF TG_OP='UPDATE' AND OLD.invoice_id IS DISTINCT FROM NEW.invoice_id THEN PERFORM private.reconcile_employee_invoice_rewards(OLD.invoice_id); END IF;
 PERFORM private.reconcile_employee_invoice_rewards(CASE WHEN TG_OP='DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END);
 RETURN coalesce(NEW,OLD);
END $$;
