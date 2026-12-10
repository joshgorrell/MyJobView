-- Downgrade only the canonical linked contact, never a guessed email/phone match.
CREATE OR REPLACE FUNCTION public.convert_lead_to_prospect(
  p_lead_id uuid,
  p_competitor_id uuid DEFAULT NULL,
  p_relationship_type text DEFAULT NULL,
  p_relationship_strength text DEFAULT NULL,
  p_follow_up_date timestamptz DEFAULT NULL,
  p_follow_up_type text DEFAULT 'call',
  p_follow_up_notes text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lead record;
  v_contact_id uuid;
  v_linked_contact_id uuid;
  v_user_id uuid;
  v_can_view_prospects boolean;
  v_organization_id uuid;
  v_office_id uuid;
  v_lead_converted_points integer := 25;
  v_contact_name text;
BEGIN
  -- Get current user ID
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'message', 'User not authenticated'
    );
  END IF;

  -- Check if user has prospect permission
  SELECT can_view_prospects, organization_id, office_id
  INTO v_can_view_prospects, v_organization_id, v_office_id
  FROM profiles
  WHERE id = v_user_id AND is_active AND role <> 'portal_user';

  IF v_organization_id IS NULL OR NOT COALESCE(v_can_view_prospects, false) THEN
    RETURN json_build_object(
      'success', false,
      'message', 'You do not have permission to manage prospects'
    );
  END IF;

  -- Get the lead data
  SELECT * INTO v_lead FROM leads
  WHERE id = p_lead_id AND organization_id = v_organization_id
    AND (public.flow_has_module_access('leads')
      OR (status = 'unclaimed' AND is_fishbowl AND public.flow_has_module_access('fishbowl')))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'message', 'Lead not found'
    );
  END IF;

  IF p_competitor_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM competitors WHERE id = p_competitor_id AND organization_id = v_organization_id
  ) THEN
    RETURN json_build_object('success', false, 'message', 'Competitor not found');
  END IF;

  v_contact_name := COALESCE(NULLIF(btrim(v_lead.contact_name), ''), NULLIF(btrim(v_lead.company_name), ''), 'Unnamed Prospect');
  v_linked_contact_id := COALESCE(v_lead.contact_id, v_lead.converted_from_contact_id);

  IF v_linked_contact_id IS NOT NULL THEN
    PERFORM 1 FROM contacts
    WHERE id = v_linked_contact_id AND organization_id = v_organization_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'message', 'The linked contact is unavailable');
    END IF;
    v_contact_id := v_linked_contact_id;
    UPDATE contacts
    SET contact_type = 'prospect', is_prospect = true, temperature = NULL, updated_at = now()
    WHERE id = v_contact_id AND organization_id = v_organization_id;
  ELSE
    v_office_id := COALESCE(v_lead.office_id, v_office_id, (
      SELECT id FROM company_offices WHERE organization_id = v_organization_id ORDER BY display_order, id LIMIT 1
    ));
    IF v_office_id IS NULL THEN
      RETURN json_build_object('success', false, 'message', 'Set up a dealer office before creating the prospect');
    END IF;
    INSERT INTO contacts (
      organization_id, contact_name, username, company_name, email, phone, notes,
      contact_type, is_prospect, temperature, assigned_to, office_id, created_by
    ) VALUES (
      v_organization_id, v_contact_name, 'prospect_' || replace(p_lead_id::text, '-', ''),
      v_lead.company_name, v_lead.email, v_lead.phone, v_lead.opportunity_description,
      'prospect', true, NULL, v_lead.assigned_to, v_office_id, v_user_id
    )
    RETURNING id INTO v_contact_id;
  END IF;

  -- Create connection record documenting the conversion
  INSERT INTO connections (
    organization_id,
    user_id,
    contact_id,
    connection_type,
    connection_date,
    notes,
    follow_up_needed,
    reminder_date,
    follow_up_description,
    lead_created,
    lead_id
  ) VALUES (
    v_organization_id,
    v_user_id,
    v_contact_id,
    CASE WHEN p_follow_up_date IS NOT NULL THEN COALESCE(p_follow_up_type, 'call') ELSE 'other' END,
    now(),
    'Downgraded from lead to prospect for future follow-up',
    p_follow_up_date IS NOT NULL,
    p_follow_up_date,
    CASE WHEN p_follow_up_date IS NOT NULL THEN COALESCE(p_follow_up_notes, 'Follow-up from lead-to-prospect downgrade') END,
    false,
    p_lead_id
  );

  -- Update any tasks linked to the lead to also reference the contact
  UPDATE tasks
  SET contact_id = v_contact_id
  WHERE lead_id = p_lead_id AND organization_id = v_organization_id AND contact_id IS NULL;

  -- Create competitor relationship if specified
  IF p_competitor_id IS NOT NULL THEN
    INSERT INTO prospect_competitor_relationships (
      prospect_id,
      competitor_id,
      relationship_type,
      relationship_strength,
      notes,
      created_by
    ) VALUES (
      v_contact_id,
      p_competitor_id,
      COALESCE(p_relationship_type, 'evaluating'),
      COALESCE(p_relationship_strength, 'moderate'),
      'Added during lead-to-prospect downgrade',
      v_user_id
    )
    ON CONFLICT (prospect_id, competitor_id)
    DO UPDATE SET
      relationship_type = COALESCE(p_relationship_type, prospect_competitor_relationships.relationship_type),
      relationship_strength = COALESCE(p_relationship_strength, prospect_competitor_relationships.relationship_strength),
      updated_at = now();
  END IF;

  -- Award points to the user for converting the lead
  PERFORM award_points(
    v_user_id,
    v_lead_converted_points,
    'Downgraded lead to prospect: ' || v_contact_name
  );

  -- Create feed event for the conversion
  INSERT INTO feed_events (
    event_type,
    user_id,
    lead_id,
    title,
    description
  ) VALUES (
    'lead_converted',
    v_user_id,
    p_lead_id,
    'Lead Downgraded to Prospect',
    v_contact_name || ' was downgraded to a prospect for future follow-up'
  );

  -- Delete the lead (CASCADE will clean up lead_messages and lead_tags)
  DELETE FROM leads WHERE id = p_lead_id AND organization_id = v_organization_id;

  -- Return success with contact ID and follow-up info
  RETURN json_build_object(
    'success', true,
    'contact_id', v_contact_id,
    'message', 'Lead successfully downgraded to prospect',
    'was_merged', false,
    'follow_up_scheduled', (p_follow_up_date IS NOT NULL)
  );

EXCEPTION
  WHEN OTHERS THEN
    -- Log error and return failure
    RAISE LOG 'Error converting lead to prospect: %', SQLERRM;
    RETURN json_build_object(
      'success', false,
      'message', 'Could not convert the lead. Please try again.'
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.convert_lead_to_prospect(uuid, uuid, text, text, timestamptz, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_lead_to_prospect(uuid, uuid, text, text, timestamptz, text, text) TO authenticated;
