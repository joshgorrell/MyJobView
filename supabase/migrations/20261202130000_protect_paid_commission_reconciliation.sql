-- Shared reconciliation for unpaid, unapproved records only.
-- Approved/paid differences require a separate adjustment workflow.
CREATE OR REPLACE FUNCTION private.reconcile_unlocked_invoice_commissions(p_invoice_id uuid,p_organization_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  UPDATE public.commission_records c SET
    amount_collected=greatest(coalesce(i.amount_paid,0),0),
    amount_earned=c.total_potential_commission * least(greatest(coalesce(i.amount_paid,0),0)/i.total,1),
    status=CASE WHEN coalesce(i.amount_paid,0)<=0 THEN 'pending' WHEN i.amount_paid>=i.total THEN 'ready_to_pay' ELSE 'accruing' END,
    updated_at=now()
  FROM public.invoices i
  WHERE i.id=p_invoice_id AND i.organization_id=p_organization_id
    AND c.invoice_id=i.id AND c.organization_id=i.organization_id
    AND i.total>0 AND c.status IN ('pending','accruing','ready_to_pay')
    AND coalesce(c.amount_paid,0)=0
    AND c.approval_status='pending_approval';
END;
$$;
REVOKE ALL ON FUNCTION private.reconcile_unlocked_invoice_commissions(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.security_invoice_commission_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM private.reconcile_unlocked_invoice_commissions(NEW.id,NEW.organization_id);
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.update_commission_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='DELETE' OR TG_OP='UPDATE' THEN
    PERFORM private.reconcile_unlocked_invoice_commissions(OLD.invoice_id,OLD.organization_id);
  END IF;
  IF TG_OP='INSERT' OR TG_OP='UPDATE' THEN
    PERFORM private.reconcile_unlocked_invoice_commissions(NEW.invoice_id,NEW.organization_id);
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.update_commission_on_payment() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.security_invoice_commission_update() FROM PUBLIC,anon,authenticated;
