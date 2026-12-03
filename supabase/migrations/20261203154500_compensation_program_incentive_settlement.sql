-- Records completed external payroll; never initiates a transfer.
CREATE TABLE private.fixed_incentive_settlements (
 calculation_id uuid PRIMARY KEY REFERENCES private.fixed_incentive_evidence(calculation_id) ON DELETE RESTRICT,
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 payroll_reference text NOT NULL CHECK(length(trim(payroll_reference)) BETWEEN 1 AND 200),
 recorded_by uuid NOT NULL REFERENCES public.profiles(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.fixed_incentive_settlements FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.record_fixed_incentive_payroll(p_calculation uuid,p_reference text,p_expected_cents bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); org uuid; award public.test_tune_bonus_calculations%ROWTYPE; cents bigint;
BEGIN
 SELECT organization_id INTO org FROM public.profiles WHERE id=actor AND is_active AND contact_id IS NULL AND role IN ('admin','finance') FOR SHARE;
 IF org IS NULL THEN RAISE EXCEPTION 'Payroll reviewer required' USING ERRCODE='42501'; END IF;
 IF p_reference IS NULL OR length(trim(p_reference)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Payroll reference required' USING ERRCODE='22023'; END IF;
 SELECT b.* INTO award FROM public.test_tune_bonus_calculations b JOIN private.fixed_incentive_evidence e ON e.calculation_id=b.id AND e.organization_id=b.organization_id
 WHERE b.id=p_calculation AND b.organization_id=org AND b.bonus_tier='fixed' AND e.approved_at IS NOT NULL FOR UPDATE OF b;
 IF NOT FOUND THEN RAISE EXCEPTION 'Approved award not found' USING ERRCODE='42501'; END IF;
 IF award.status<>'approved' THEN RAISE EXCEPTION 'Award is not awaiting payroll' USING ERRCODE='23514'; END IF;
 SELECT sum(amount_cents) INTO cents FROM private.fixed_incentive_allocations WHERE calculation_id=award.id;
 IF cents IS NULL OR cents<=0 OR cents IS DISTINCT FROM p_expected_cents OR cents<>award.total_bonus_amount*100 THEN RAISE EXCEPTION 'Payroll amount mismatch' USING ERRCODE='23514'; END IF;
 INSERT INTO private.fixed_incentive_settlements(calculation_id,organization_id,amount_cents,payroll_reference,recorded_by)
 VALUES(award.id,org,cents,trim(p_reference),actor);
 UPDATE public.test_tune_bonus_calculations SET status='paid' WHERE id=award.id AND organization_id=org;
END;
$$;
REVOKE ALL ON FUNCTION public.record_fixed_incentive_payroll(uuid,text,bigint) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_fixed_incentive_payroll(uuid,text,bigint) TO authenticated;
CREATE FUNCTION private.require_fixed_payroll_record() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.bonus_tier='fixed' AND NEW.status='paid' AND OLD.status IS DISTINCT FROM NEW.status AND NOT EXISTS(
 SELECT 1 FROM private.fixed_incentive_settlements s WHERE s.calculation_id=OLD.id AND s.organization_id=OLD.organization_id
 ) THEN RAISE EXCEPTION 'Confirmed payroll record required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.require_fixed_payroll_record() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER require_fixed_payroll_record BEFORE UPDATE ON public.test_tune_bonus_calculations FOR EACH ROW EXECUTE FUNCTION private.require_fixed_payroll_record();
