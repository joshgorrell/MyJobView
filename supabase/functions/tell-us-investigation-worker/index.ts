import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, {status:405});
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!key || !url) return new Response(null, {status:503});
  if (req.headers.get("Authorization") !== "Bearer " + key) return new Response(null, {status:403});
  const db = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const expired = await db.rpc("tell_us_expire_investigations");
  if (expired.error) return new Response(null,{status:503});
  const claim = await db.rpc("tell_us_claim_investigation");
  if (claim.error) return new Response(null,{status:503});
  const report = claim.data?.[0];
  if (!report) return Response.json({processed:0});
  let outcome = "AI investigation unavailable. Admin review required.";
  // Explicit platform credential only; never select an arbitrary dealer's key.
  const aiKey = Deno.env.get("TELL_US_OPENAI_API_KEY");
  if (Deno.env.get("TELL_US_AI_ENABLED") === "true" && aiKey) {
    try {
      // Conservative initial assessment: omit identity, URLs and attachments.
      // Free-form reports require a verified redaction pipeline before model access.
      // Until then, fail closed rather than transmit potentially sensitive text.
      outcome = "AI assessment deferred: report redaction has not been verified. Admin review required.";
    } catch {
      outcome = "AI assessment failed. Admin review required.";
    }
  } else {
    outcome = "AI disabled or platform credential unavailable. Admin review required.";
  }
  const finish = await db.rpc("tell_us_finish_investigation",{
    p_id:report.id,p_token:report.investigation_token,p_outcome:outcome
  });
  if (finish.error || !finish.data) return new Response(null,{status:503});
  return Response.json({processed:1});
});
