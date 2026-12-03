-- Prospective awards only; one design award per proposal family.
ALTER TABLE public.commission_records ADD COLUMN design_proposal_root_id uuid REFERENCES public.proposals(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX commission_design_proposal_once ON public.commission_records(organization_id,design_proposal_root_id) WHERE design_proposal_root_id IS NOT NULL;
CREATE FUNCTION private.accrue_approved_proposal_design() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plan record; settings public.company_commission_settings%ROWTYPE; person public.employee_commission_config%ROWTYPE;
 root_id uuid; basis numeric; rate numeric; earned numeric;
BEGIN
 IF NEW.status IS DISTINCT FROM 'approved' OR OLD.status='approved' OR NEW.designer_id IS NULL OR NEW.sales_order_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO plan FROM private.read_compensation_policy(NEW.organization_id);
 IF NOT FOUND OR NOT plan.sales OR plan.revision=0 THEN RETURN NEW; END IF;
 root_id:=coalesce(NEW.parent_proposal_id,NEW.id);
 IF NOT EXISTS(SELECT 1 FROM public.proposals p WHERE p.id=root_id AND p.organization_id=NEW.organization_id) THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=NEW.designer_id AND p.organization_id=NEW.organization_id AND p.is_active AND p.contact_id IS NULL) THEN RETURN NEW; END IF;
 SELECT * INTO person FROM public.employee_commission_config c WHERE c.employee_id=NEW.designer_id AND c.organization_id=NEW.organization_id;
 IF FOUND AND (NOT coalesce(person.eligible_for_commissions,false) OR person.design_credit_mode='manual') THEN RETURN NEW; END IF;
 SELECT * INTO settings FROM public.company_commission_settings c WHERE c.organization_id=NEW.organization_id ORDER BY c.updated_at DESC NULLS LAST,c.id LIMIT 1;
 IF NOT FOUND OR settings.commission_basis<>'gross' THEN RETURN NEW; END IF;
 rate:=coalesce(person.custom_design_rate,settings.default_design_rate);
 basis:=NEW.total-coalesce(NEW.tax_amount,0)-coalesce(NEW.credit_card_fee_amount,0);
 IF basis IS NULL OR basis<=0 OR rate IS NULL OR rate<=0 OR rate>100 THEN RETURN NEW; END IF;
 earned:=round(basis*rate/100,2);
 IF earned<=0 THEN RETURN NEW; END IF;
 INSERT INTO public.commission_records(organization_id,employee_id,role_type,basis_type,basis_amount,commission_rate,total_potential_commission,amount_collected,amount_earned,amount_paid,status,approval_status,compensation_program_revision,design_proposal_root_id)
 VALUES(NEW.organization_id,NEW.designer_id,'design','gross',basis,rate,earned,0,earned,0,'ready_to_pay','pending_approval',plan.revision,root_id)
 ON CONFLICT(organization_id,design_proposal_root_id) WHERE design_proposal_root_id IS NOT NULL DO NOTHING;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.accrue_approved_proposal_design() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER accrue_approved_proposal_design AFTER UPDATE OF status ON public.proposals FOR EACH ROW EXECUTE FUNCTION private.accrue_approved_proposal_design();
