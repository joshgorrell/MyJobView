import { assessTellUs } from "../_shared/tell-us-assessment.ts";
import { redactTellUsReport } from "../_shared/tell-us-redaction.ts";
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
      // Explicit platform opt-in is required for sending minimized free-form text.
      if (Deno.env.get("TELL_US_REPORT_AI_ALLOWED") !== "true") {
        outcome = "AI report processing not authorized. Admin review required.";
      } else {
        const assessment = await assessTellUs(aiKey, redactTellUsReport(report.message));
        outcome = "Initial AI assessment (not a verified code investigation):\n" +
          assessment.category + "\n" + redactTellUsReport(assessment.summary) +
          "\nRecommended action: " + redactTellUsReport(assessment.nextAction);
      }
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
