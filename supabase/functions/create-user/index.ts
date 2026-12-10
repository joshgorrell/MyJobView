import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    );

    const authHeader = req.headers.get('Authorization')!;
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    if (!token) throw new Error('Authentication is required');
    const { data: requester, error: authError } = await supabaseClient.auth.getUser(token);
    if (authError || !requester.user) throw new Error('Authentication is required');
    const { data: requesterProfile } = await supabaseClient.from('profiles')
      .select('role, organization_id, is_active').eq('id', requester.user.id).single();
    if (requesterProfile?.role !== 'admin' || requesterProfile.is_active !== true || !requesterProfile.organization_id) {
      throw new Error('Only an organization admin can create users');
    }

    const {
      email,
      password,
      password_setup_by_email,
      full_name,
      first_name,
      last_name,
      username,
      role,
      role_id,
      additional_role_ids = [],
      email_leads,
      is_sales_rep,
      is_technician,
      can_view_prospects,
      can_create_proposals,
      can_create_work_orders,
      can_create_purchase_orders,
      can_view_all_tasks,
      can_view_all_messages,
      can_view_all_pipeline,
      can_edit_contact_assignments,
      can_edit_products,
      can_manage_monitoring_services,
      can_see_all_review_requests,
      can_send_lost_opportunity_reviews,
      can_view_lost_opportunity_submissions,
      notify_lost_opportunity_submissions,
      can_edit_contacts,
      has_calendar_access,
      proposal_visibility_scope,
      discussion_visibility_scope,
      employment_type,
      standard_start_time,
      standard_end_time,
      travel_bonus_enabled,
      travel_bonus_rate,
      travel_bonus_method,
      office_ids
    } = await req.json();

    const usesSetupLink = password_setup_by_email === true;
    if (!email || (!usesSetupLink && !password) || !full_name) {
      throw new Error(usesSetupLink ? "Email and full name are required" : "Email, password, and full name are required");
    }
    if (office_ids != null && (!Array.isArray(office_ids) ||
      office_ids.some(id => typeof id !== 'string') || new Set(office_ids).size !== office_ids.length)) {
      throw new Error('Choose distinct offices from your organization');
    }
    if (office_ids?.length) {
      const { data: offices, error: officeError } = await supabaseClient.from('company_offices')
        .select('id').eq('organization_id', requesterProfile.organization_id).in('id', office_ids);
      if (officeError || offices?.length !== office_ids.length) {
        throw new Error('Choose offices from your organization');
      }
    }

    // Validate the role before creating an Auth account; IDs must belong to the
    // requesting administrator's organization and match the selected role key.
    const noRole = role === 'no_role' && !role_id;
    if (!noRole) {
      const { data: selectedRole, error: roleError } = await supabaseClient.from('roles')
        .select('id, role_key').eq('organization_id', requesterProfile.organization_id)
        .eq('is_active', true).eq('id', role_id).single();
      if (roleError || !selectedRole || selectedRole.role_key !== role) {
        throw new Error('Select an active role from your organization');
      }
    }

    if (!Array.isArray(additional_role_ids) ||
      additional_role_ids.some(id => typeof id !== 'string' || id === role_id) ||
      new Set(additional_role_ids).size !== additional_role_ids.length) {
      throw new Error('Choose distinct roles from your organization');
    }
    if (noRole && additional_role_ids.length) throw new Error("Select a primary role before adding additional roles");
    if (additional_role_ids.length) {
      const { data: additionalRoles, error: additionalRoleError } = await supabaseClient.from('roles')
        .select('id').eq('organization_id', requesterProfile.organization_id)
        .eq('is_active', true).neq('role_key', 'admin').in('id', additional_role_ids);
      if (additionalRoleError || additionalRoles?.length !== additional_role_ids.length) {
        throw new Error('Choose active additional roles from your organization');
      }
    }

    console.log("Creating user with email:", email);

    const { data: newUser, error: createError } = await supabaseClient.auth.admin.createUser({
      email,
      password: usesSetupLink ? `${crypto.randomUUID()}Aa1!` : password,
      email_confirm: true,
      user_metadata: {
        full_name,
        email,
        role: role,
        organization_id: requesterProfile.organization_id,
      },
    });

    if (createError) {
      console.error("Auth user creation error:", createError);
      throw new Error(`Failed to create auth user: ${createError.message}`);
    }

    if (!newUser.user) {
      throw new Error("User creation failed - no user returned");
    }

    console.log("Auth user created with ID:", newUser.user.id);

    await new Promise(resolve => setTimeout(resolve, 1000));

    const { data: existingProfile, error: checkError } = await supabaseClient
      .from("profiles")
      .select("id, username")
      .eq("id", newUser.user.id)
      .maybeSingle();

    console.log("Profile check result:", existingProfile);

    if (checkError) {
      console.error("Profile check error:", checkError);
      await supabaseClient.auth.admin.deleteUser(newUser.user.id);
      throw new Error(`Profile check failed: ${checkError.message}`);
    }

    if (!existingProfile) {
      console.error("Profile not created by trigger for user:", newUser.user.id);
      await supabaseClient.auth.admin.deleteUser(newUser.user.id);
      throw new Error("Profile was not created by database trigger - check trigger configuration");
    }

    console.log("Profile exists, proceeding with update");

    const finalEmploymentType = employment_type || 'hourly';
    const requiresClock = finalEmploymentType === 'hourly' || finalEmploymentType === 'job_time' || finalEmploymentType === 'salary';
    const finalUsername = username || existingProfile.username;

    const updateData = {
      full_name,
      first_name: first_name || null,
      last_name: last_name || null,
      username: finalUsername,
      role: role || 'sales',
      role_id: role_id || null,
      ...(additional_role_ids.length ? { additional_role_ids } : {}),
      is_active: true,
      email_leads: email_leads || false,
      is_sales_rep: is_sales_rep === true,
      is_technician: is_technician === true,
      can_view_prospects: can_view_prospects ?? false,
      can_create_proposals: can_create_proposals ?? ['admin', 'manager', 'sales'].includes(role),
      can_create_work_orders: can_create_work_orders ?? ['admin', 'manager'].includes(role),
      can_create_purchase_orders: can_create_purchase_orders ?? ['admin', 'manager', 'finance'].includes(role || 'sales'),
      can_view_all_tasks: can_view_all_tasks ?? ['admin', 'manager', 'service_manager'].includes(role),
      can_view_all_messages: can_view_all_messages ?? false,
      can_view_all_pipeline: can_view_all_pipeline ?? ['admin', 'manager'].includes(role),
      can_edit_contact_assignments: can_edit_contact_assignments ?? false,
      can_edit_products: can_edit_products ?? ['admin', 'manager', 'finance'].includes(role),
      can_manage_monitoring_services: can_manage_monitoring_services ?? (role === 'admin'),
      can_see_all_review_requests: can_see_all_review_requests ?? false,
      can_send_lost_opportunity_reviews: can_send_lost_opportunity_reviews ?? ['sales','sales_v2','sales_manager','admin','manager'].includes(role || 'sales'),
      can_view_lost_opportunity_submissions: can_view_lost_opportunity_submissions ?? (role === 'admin'),
      notify_lost_opportunity_submissions: notify_lost_opportunity_submissions ?? false,
      can_edit_contacts: can_edit_contacts ?? !noRole,
      has_calendar_access: has_calendar_access ?? !noRole,
      proposal_visibility_scope: proposal_visibility_scope || (['admin', 'manager'].includes(role) ? 'company' : 'own'),
      discussion_visibility_scope: discussion_visibility_scope || 'all',
      employment_type: finalEmploymentType,
      requires_daily_clock: requiresClock,
      standard_start_time: (finalEmploymentType !== 'job_time' && finalEmploymentType !== 'salary_no_clock') ? standard_start_time : null,
      standard_end_time: (finalEmploymentType !== 'job_time' && finalEmploymentType !== 'salary_no_clock') ? standard_end_time : null,
      travel_bonus_enabled: travel_bonus_enabled || false,
      travel_bonus_rate: travel_bonus_enabled ? travel_bonus_rate : null,
      travel_bonus_method: travel_bonus_enabled ? travel_bonus_method : null,
    };

    console.log("Updating profile with:", updateData);

    const { error: updateError } = await supabaseClient
      .from("profiles")
      .update(updateData)
      .eq("id", newUser.user.id);

    if (updateError) {
      console.error("Profile update error:", updateError);
      await supabaseClient.auth.admin.deleteUser(newUser.user.id);
      
      const errorParts = [];
      if (updateError.message) errorParts.push(updateError.message);
      if (updateError.code) errorParts.push(`[Code: ${updateError.code}]`);
      if (updateError.details) errorParts.push(`[Details: ${updateError.details}]`);
      if (updateError.hint) errorParts.push(`[Hint: ${updateError.hint}]`);
      
      const detailedError = errorParts.length > 0 ? errorParts.join(' ') : 'Unknown database error';
      throw new Error(`Profile update failed: ${detailedError}`);
    }

    console.log("Profile updated successfully");

    if (office_ids && office_ids.length > 0) {
      const officeInserts = office_ids.map((office_id: string) => ({
        user_id: newUser.user.id,
        office_id,
      }));

      const { error: officeError } = await supabaseClient
        .from("user_offices")
        .insert(officeInserts);

      if (officeError) {
        console.error("Office assignment error:", officeError);
        {
          const { error: cleanupError } = await supabaseClient.auth.admin.deleteUser(newUser.user.id);
          if (cleanupError) throw new Error('The account exists. Open the user in the directory to finish office setup.');
          throw new Error('Office assignment failed. The account was not created.');
        }
      }
    }

    if (!noRole) try {
      const { error: starredError } = await supabaseClient.rpc('populate_default_starred_modules', {
        p_user_id: newUser.user.id,
        p_role: role || 'sales'
      });

      if (starredError) {
        console.error("Starred modules error:", starredError);
      }
    } catch (starredErr) {
      console.error("Starred modules exception:", starredErr);
    }

    // Welcome sending is an explicit next step in UserCreatedConfirmation.
    // Do not silently send a second welcome or swallow provider failures here.

    return new Response(
      JSON.stringify({ 
        success: true,
        password_setup_by_email: usesSetupLink,
        message: "User created successfully",
        user: {
          id: newUser.user.id,
          email: newUser.user.email,
        }
      }),
      {
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  } catch (error) {
    console.error("=== CREATE USER ERROR ===");
    console.error("Error:", error);
    console.error("Error message:", error.message);
    console.error("Error stack:", error.stack);
    
    return new Response(
      JSON.stringify({ 
        error: error.message || "Failed to create user"
      }),
      {
        status: 400,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  }
});

