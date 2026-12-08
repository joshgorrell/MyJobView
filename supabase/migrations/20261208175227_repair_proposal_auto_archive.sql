-- Use each dealer's archive settings and record only proposals updated by this run.
CREATE OR REPLACE FUNCTION public.auto_archive_declined_proposals()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  archived_ids uuid[];
  total_count integer;
BEGIN
  WITH eligible_dealers AS (
    SELECT id, now() - pg_catalog.make_interval(
      days => coalesce(auto_archive_declined_after_days, 90)
    ) AS cutoff_date
    FROM public.organizations
    WHERE coalesce(auto_archive_declined_proposals_enabled, true)
  ),
  archived AS (
    UPDATE public.proposals AS proposal
    SET status = 'archived', archived_at = now(),
        auto_archived = true, updated_at = now()
    FROM eligible_dealers AS dealer
    WHERE proposal.organization_id = dealer.id
      AND proposal.status = 'declined'
      AND proposal.updated_at < dealer.cutoff_date
    RETURNING proposal.id, proposal.organization_id
  ),
  logged AS (
    INSERT INTO public.proposal_archive_log (
      organization_id, executed_at, proposals_archived, proposal_ids, success
    )
    SELECT dealer.id, now(), count(archived.id)::integer,
           coalesce(array_agg(archived.id) FILTER (WHERE archived.id IS NOT NULL), '{}'::uuid[]),
           true
    FROM eligible_dealers AS dealer
    LEFT JOIN archived ON archived.organization_id = dealer.id
    GROUP BY dealer.id
  )
  SELECT coalesce(array_agg(id), '{}'::uuid[]), count(*)::integer
  INTO archived_ids, total_count
  FROM archived;

  RETURN jsonb_build_object(
    'success', true, 'archived_count', total_count, 'proposal_ids', archived_ids
  );
END;
$function$;
