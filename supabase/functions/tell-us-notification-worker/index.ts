import {finalReviewSnapshot} from "../_shared/tell-us-final-review.ts";
import { deliverTellUsOutcome } from "../_shared/tell-us-outcome-email.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendSystemEmail } from "../_shared/system-email.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!key || !url) return new Response(null, { status: 503 });
  if (req.headers.get("Authorization") !== `Bearer ${key}`) return new Response(null, { status: 403 });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  // Explicit project-owned sender; never fall back to another tenant's settings.
  const sender = Deno.env.get("TELL_US_FROM_EMAIL");
  if (!sender || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(sender) || /@resend\.dev$/i.test(sender)) {
    return new Response(null, { status: 503 });
  }
  const { data: rows, error } = await db.rpc("tell_us_claim_notifications", { p_limit: 5 });
  if (error) return new Response(null, { status: 503 });
  let sent = 0, failed = 0, uncertain = 0, deferred = 0;
  for (const row of rows ?? []) {
    let delivered = false;
    try {
      // Only completed investigations may generate an outcome email.
      if (row.event_key !== "outcome" || row.recipient !== "MJV@ksav.com") throw new Error("Unsupported event");
      const { data: report, error: readError } = await db.from("tell_us_submissions")
        .select("id,feedback_type,created_at,message,outcome_text,attachments").eq("id", row.submission_id).single();
      if (readError || !report || !report.outcome_text) throw new Error("Report unavailable");
      // Plain-text report and outcome delivered only to the global admin mailbox.
      let outcome = row.delivery_outcome;
      if (!outcome) {
        const snapshot = await finalReviewSnapshot(Deno.env.get("TELL_US_GITHUB_READ_TOKEN"),report.id);
        if (snapshot.startsWith("Final review snapshot:") && (snapshot.endsWith("CI pending.") || snapshot.endsWith("CI not started or no checks reported."))) {
          const wait = await db.rpc("tell_us_defer_review_delivery",{p_id:row.id,p_token:row.lease_token});
          if(wait.error)throw Error("Review deferral unavailable");
          if(wait.data===true){deferred++;continue;}
        }
        const frozen = await db.rpc("tell_us_freeze_delivery",{p_id:row.id,p_token:row.lease_token,p_outcome:report.outcome_text+(snapshot?"\n"+snapshot:"")});
        if(frozen.error||!frozen.data)throw Error("Delivery snapshot unavailable");
        outcome=frozen.data;
      }
      delivered = await deliverTellUsOutcome(row, {...report,outcome_text:outcome}, sender, sendSystemEmail);
    } catch {
      // Do not log provider bodies or report content.
    }
    const { data: finished, error: finishError } = await db.rpc("tell_us_finish_notification", {
      p_id: row.id, p_token: row.lease_token, p_sent: delivered,
    });
    if (finishError || !finished) uncertain++;
    else if (delivered) sent++;
    else failed++;
  }
  return Response.json({ sent, failed, uncertain, deferred }, { status: uncertain ? 503 : 200 });
});
