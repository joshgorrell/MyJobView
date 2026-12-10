-- Persist the proposal's room order in one update, with the same RLS as direct room edits.
CREATE OR REPLACE FUNCTION public.reorder_proposal_areas(
  p_proposal_id uuid,
  p_current_order uuid[],
  p_new_order uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_current_order uuid[];
  v_updated integer;
BEGIN
  PERFORM id FROM public.proposal_rooms
  WHERE proposal_id = p_proposal_id
  ORDER BY id FOR UPDATE;

  SELECT array_agg(id ORDER BY sort_order, id) INTO v_current_order
  FROM public.proposal_rooms
  WHERE proposal_id = p_proposal_id;

  IF v_current_order IS NULL OR v_current_order IS DISTINCT FROM p_current_order THEN
    RAISE EXCEPTION 'Proposal areas have changed';
  END IF;

  IF p_new_order IS NULL OR cardinality(p_new_order) <> cardinality(v_current_order)
     OR NOT p_new_order @> v_current_order THEN
    RAISE EXCEPTION 'Area order must contain every area in this proposal';
  END IF;

  UPDATE public.proposal_rooms AS room
  SET sort_order = (position.ordinality - 1)::integer
  FROM unnest(p_new_order) WITH ORDINALITY AS position(id, ordinality)
  WHERE room.proposal_id = p_proposal_id AND room.id = position.id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> cardinality(v_current_order) THEN
    RAISE EXCEPTION 'Could not update every proposal area';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_proposal_areas(uuid, uuid[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reorder_proposal_areas(uuid, uuid[], uuid[]) TO authenticated;
