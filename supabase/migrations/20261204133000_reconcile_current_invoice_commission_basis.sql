-- Recalculate only unlocked current-program gross invoice awards at their original rate.
CREATE OR REPLACE FUNCTION private.reconcile_unlocked_invoice_commissions(p_invoice_id uuid,p_organization_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  UPDATE public.commission_records c SET
    basis_amount=v.basis,
    total_potential_commission=v.potential,
    amount_collected=greatest(coalesce(i.amount_paid,0),0),
    amount_earned=CASE WHEN i.total>0 THEN round(v.potential * least(greatest(coalesce(i.amount_paid,0),0)/i.total,1),2) ELSE 0 END,
    status=CASE WHEN i.total<=0 OR coalesce(i.amount_paid,0)<=0 THEN 'pending' WHEN i.amount_paid>=i.total THEN 'ready_to_pay' ELSE 'accruing' END,
    updated_at=now()
  FROM public.invoices i
  CROSS JOIN LATERAL (
    SELECT CASE WHEN i.total<=0 THEN 0 ELSE public.commissionable_invoice_amount(i) END AS basis
  ) b
  CROSS JOIN LATERAL (SELECT b.basis,round(b.basis*c.commission_rate/100,2) AS potential) v
  WHERE i.id=p_invoice_id AND i.organization_id=p_organization_id
    AND c.invoice_id=i.id AND c.organization_id=i.organization_id
    AND c.compensation_program_revision>0 AND c.basis_type='gross'
    AND c.status IN ('pending','accruing','ready_to_pay')
    AND coalesce(c.amount_paid,0)=0 AND c.approval_status='pending_approval';
  UPDATE public.commission_records c SET
    amount_collected=greatest(coalesce(i.amount_paid,0),0),
    amount_earned=c.total_potential_commission * least(greatest(coalesce(i.amount_paid,0),0)/i.total,1),
    status=CASE WHEN coalesce(i.amount_paid,0)<=0 THEN 'pending' WHEN i.amount_paid>=i.total THEN 'ready_to_pay' ELSE 'accruing' END,
    updated_at=now()
  FROM public.invoices i
  WHERE i.id=p_invoice_id AND i.organization_id=p_organization_id
    AND c.invoice_id=i.id AND c.organization_id=i.organization_id AND i.total>0
    AND (coalesce(c.compensation_program_revision,0)=0 OR c.basis_type<>'gross')
    AND c.status IN ('pending','accruing','ready_to_pay')
    AND coalesce(c.amount_paid,0)=0 AND c.approval_status='pending_approval';
END;
$$;
REVOKE ALL ON FUNCTION private.reconcile_unlocked_invoice_commissions(uuid,uuid) FROM PUBLIC,anon,authenticated;
