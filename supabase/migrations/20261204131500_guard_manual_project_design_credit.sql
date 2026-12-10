-- Preserve existing earnings; resolve nested revision ancestry for future approvals.
CREATE OR REPLACE FUNCTION private.accrue_approved_proposal_design() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE plan record; settings public.company_commission_settings%ROWTYPE; person public.employee_commission_config%ROWTYPE;
 root_id uuid; basis numeric; rate numeric; earned numeric;
BEGIN
 IF NEW.status IS DISTINCT FROM 'approved' OR OLD.status='approved' OR NEW.designer_id IS NULL OR NEW.sales_order_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO plan FROM private.read_compensation_policy(NEW.organization_id);
 IF NOT FOUND OR NOT plan.sales OR plan.revision=0 THEN RETURN NEW; END IF;
 -- Resolve the entire revision ancestry, rejecting cycles and cross-tenant links.
 WITH RECURSIVE ancestry AS (
   SELECT p.id,p.parent_proposal_id,ARRAY[p.id] AS visited
   FROM public.proposals p WHERE p.id=NEW.id AND p.organization_id=NEW.organization_id
   UNION ALL
   SELECT p.id,p.parent_proposal_id,a.visited||p.id
   FROM ancestry a JOIN public.proposals p ON p.id=a.parent_proposal_id
   WHERE p.organization_id=NEW.organization_id AND NOT p.id=ANY(a.visited)
 )
 SELECT id INTO root_id FROM ancestry WHERE parent_proposal_id IS NULL;
 IF root_id IS NULL THEN RETURN NEW; END IF;
 -- Historical intermediate roots are immutable evidence; the unique root index handles concurrent new awards.
 IF EXISTS (
   WITH RECURSIVE family AS (
     SELECT root_id AS id
     UNION
     SELECT p.id FROM public.proposals p JOIN family f ON p.parent_proposal_id=f.id
     WHERE p.organization_id=NEW.organization_id
   )
   SELECT 1 FROM public.commission_records c JOIN family f ON f.id=c.design_proposal_root_id
   WHERE c.organization_id=NEW.organization_id AND c.role_type='design'
 ) THEN RETURN NEW; END IF;
 -- A project-linked manual award for the same designer is evidence of prior credit.
 -- Do not infer ownership of completely unlinked historical records.
 IF EXISTS (
   SELECT 1 FROM public.commission_records c
   JOIN public.projects p ON p.id=c.project_id AND p.organization_id=c.organization_id
   WHERE c.organization_id=NEW.organization_id AND p.sales_order_id=NEW.sales_order_id
     AND c.employee_id=NEW.designer_id AND c.role_type='design'
     AND c.design_proposal_root_id IS NULL AND c.amount_earned>0
     AND c.approval_status IS DISTINCT FROM 'rejected'
 ) THEN RETURN NEW; END IF;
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
