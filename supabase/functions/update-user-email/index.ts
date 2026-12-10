import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 200,
      headers: corsHeaders,
    });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      throw new Error("No authorization header");
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser(token);

    if (userError || !user) {
      throw new Error("Unauthorized");
    }

    const { data: profile, error: profileLookupError } = await supabaseClient
      .from("profiles")
      .select("role, organization_id, is_active, is_global_admin")
      .eq("id", user.id)
      .single();

    if (profileLookupError || profile?.role !== "admin" || profile.is_active !== true || !profile.organization_id) {
      throw new Error("Only admins can update user emails");
    }

    const { userId, newEmail: inputEmail } = await req.json();
    const newEmail = typeof inputEmail === "string" ? inputEmail.trim().toLowerCase() : "";

    if (!userId || !newEmail) {
      throw new Error("userId and newEmail are required");
    }

    // Service-role operations bypass RLS. Authorize the target before any privileged write.
    const { data: target, error: targetError } = await supabaseClient
      .from("profiles")
      .select("id, organization_id, is_global_admin, role")
      .eq("id", userId)
      .eq("organization_id", profile.organization_id)
      .single();
    if (targetError || !target || target.organization_id !== profile.organization_id ||
        (target.is_global_admin && (!profile.is_global_admin || userId !== user.id))) {
      throw new Error("User is unavailable or protected");
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(newEmail)) {
      throw new Error("Invalid email format");
    }

    // Get current user data to preserve other metadata
    const { data: currentUser, error: currentUserError } = await supabaseClient.auth.admin.getUserById(userId);

    if (currentUserError || !currentUser?.user) throw new Error("Authentication account is unavailable");
    // Update user email in auth.users and metadata
    const { error: updateError } = await supabaseClient.auth.admin.updateUserById(
      userId,
      { 
        email: newEmail,
        user_metadata: {
          ...currentUser?.user?.user_metadata,
          email: newEmail
        }
      }
    );

    if (updateError) {
      throw updateError;
    }

    // Update email in profiles table
    const { error: profileError } = await supabaseClient
      .from("profiles")
      .update({ email: newEmail })
      .eq("id", userId)
      .eq("organization_id", profile.organization_id)
      .select("id").single();

    if (profileError) {
      const { error: rollbackError } = await supabaseClient.auth.admin.updateUserById(userId, {
        email: currentUser.user.email,
        user_metadata: currentUser.user.user_metadata,
      });
      if (rollbackError) throw new Error("Email reconciliation required; contact platform support.");
      throw profileError;
    }

    return new Response(
      JSON.stringify({ success: true, message: "Email updated successfully" }),
      {
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      }
    );
  } catch (error) {
    console.error("Error updating email:", error);
    return new Response(
      JSON.stringify({ error: error.message || "Failed to update email" }),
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
