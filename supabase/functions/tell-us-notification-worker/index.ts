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
  let sent = 0, failed = 0, uncertain = 0;
  for (const row of rows ?? []) {
    let delivered = false;
    try {
      // Only completed investigations may generate an outcome email.
      if (row.event_key !== "outcome" || row.recipient !== "MJV@ksav.com") throw new Error("Unsupported event");
      const { data: report, error: readError } = await db.from("tell_us_submissions")
        .select("id,feedback_type,created_at,message,outcome_text,attachments").eq("id", row.submission_id).single();
      if (readError || !report || !report.outcome_text) throw new Error("Report unavailable");
      // Plain-text report and outcome delivered only to the global admin mailbox.
      const response = await sendSystemEmail({
        headers: { "Idempotency-Key": `tell-us-${row.id}` },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          from: `MyJobView <${sender}>`,
          to: ["MJV@ksav.com"],
          attachments: (report.attachments ?? []).map((a: {filename:string;content:string;contentType:string}) => ({filename:a.filename,content:a.content,content_type:a.contentType})),
          subject: `[MJV Tell Us] Outcome ${report.id}`,
          text: `Report: ${report.id}\nType: ${report.feedback_type}\nReceived: ${report.created_at}\nOutcome: ${report.outcome_text}\n\nOriginal report:\n${report.message}`,
        }),
      });
      delivered = response.ok;
      await response.body?.cancel();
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
  return Response.json({ sent, failed, uncertain }, { status: uncertain ? 503 : 200 });
});
