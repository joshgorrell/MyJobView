import { deleteProposalSubmission, deleteProposalEmail } from './deleteProposalSubmission.ts';
import { proposalFollowUpEmail, proposalFollowUpContent, wrapProposalContent } from "./proposalFollowUp.ts";
import { sendTrackedProposalCheck } from "./proposalCheckDelivery.ts";
import { sendSystemEmail } from '../_shared/system-email.ts';
import { validateAssessment } from "./adminReview.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { bidFileFormat, bidFileHelp, validBidFile } from "./bidFileTypes.ts";
import { bidEmailBatches } from "./bidEmailBatches.ts";
import { wrapInEmailLayout } from "../_shared/emailTemplates.ts";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reasons = [
  "price",
  "value",
  "company",
  "design",
  "equipment",
  "communication",
  "process",
  "timing",
  "cancelled",
  "other",
];
const reasonLabels: Record<string, string> = {
  price: "Price was too high",
  value: "Another company offered a better value",
  company: "Preferred another company",
  design: "Design / solution",
  equipment: "Products or equipment",
  communication: "Communication / follow-up",
  process: "Process took too long",
  timing: "Timing changed / on hold",
  cancelled: "Project cancelled",
  other: "Something else",
};
const escape = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]!),
  );
const hash = async (v: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)),
    ),
  ).map((n) => n.toString(16).padStart(2, "0")).join("");
async function tokenFor(id: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return [
    ...new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode("lost-feedback-reminder:" + id),
      ),
    ),
  ].map((n) => n.toString(16).padStart(2, "0")).join("");
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
function buildInvitationEmail(
  settings: any,
  contact: any,
  opportunityName: string,
  _title: string,
  url: URL,
): string {
  const company = escape(settings?.company_name || "Our team");
  const personal = !!settings?.invitation_owner_name;
  const repName = settings?.invitation_rep_name;
  const introduction = personal
    ? `I’m ${escape(settings.invitation_owner_name)}, owner of ${company}.`
    : repName ? `I’m ${escape(repName)} with ${company}.` : `We’re the team at ${company}.`;
  const signature = personal && settings?.invitation_owner_photo_url
    ? `<p>Thank you,</p><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding-right:14px;vertical-align:middle"><img src="${escape(settings.invitation_owner_photo_url)}" alt="${escape(settings.invitation_owner_name)}" width="72" style="display:block;width:72px;height:auto;border-radius:10px;border:0" /></td><td style="vertical-align:middle;line-height:1.5"><strong>${escape(settings.invitation_owner_name)}</strong><br><span style="font-size:14px">Owner, ${company}</span></td></tr></table>`
    : `<p>Thank you,<br>${repName ? escape(repName) : personal ? escape(settings.invitation_owner_name) : `${company} team`}</p>`;
  const html = wrapInEmailLayout(
    `<p>Hi ${escape(contact.contact_name || contact.full_name || contact.company_name || [contact.first_name, contact.last_name].filter(Boolean).join(' ') || "there")},</p><p>${introduction} Thank you for considering us for your <strong>${escape(opportunityName)}</strong>. Since we didn’t earn your business, could you spare 30 seconds to tell ${personal ? "me" : "us"} why? Your honest feedback will help us improve.</p><p><a href="${escape(url.toString())}" style="display:inline-block;padding:16px 24px;background:#0e7490;color:white;border-radius:8px;text-decoration:none">Share Your Feedback →</a></p><p style="font-size:13px">Your feedback is shared privately with authorized company reviewers.</p>${signature}`,
    company,
    escape(settings?.company_email || ""),
    "#0e7490",
    settings?.company_logo_url || "",
    [],
    "light",
  ).replace(
    "You received this email because you recently worked with us.<br>Thank you for your business.",
    "Thank you for giving us the opportunity to earn your business.",
  );
  return html;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  try {
    const b = await req.json();
    const checked = async (result: any) => {
      if (result.error) throw new Error(result.error.message);
      return result.data;
    };
    if (["load", "submit"].includes(b.action)) {
      if (typeof b.token !== "string" || b.token.length > 100) {
        return json({ error: "Invalid link" }, 400);
      }
      const token = await checked(
        await admin.from("lost_review_tokens").select("request_id,expires_at")
          .or(`token_hash.eq.${await hash(b.token)},followup_token_hash.eq.${await hash(b.token)}`).maybeSingle(),
      );
      if (!token || Date.parse(token.expires_at) < Date.now()) {
        return json({ error: "This review link is invalid or expired." }, 404);
      }
      const detail = await checked(
        await admin.from("lost_review_details").select("*").eq(
          "request_id",
          token.request_id,
        ).single(),
      );
      if (b.action === "load") {
        const settings = await checked(
          await admin.from("company_settings").select(
            "company_name,company_logo_url",
          ).eq("organization_id", detail.organization_id).maybeSingle(),
        );
        const request = await checked(
          await admin.from("review_requests").select("contact_id")
            .eq("id", detail.request_id)
            .eq("organization_id", detail.organization_id).single(),
        );
        const contact = request.contact_id
          ? await checked(
            await admin.from("contacts").select("first_name")
              .eq("id", request.contact_id)
              .eq("organization_id", detail.organization_id).maybeSingle(),
          )
          : null;
        const organization = await checked(
          await admin.from("organizations").select("subdomain")
            .eq("id", detail.organization_id).single(),
        );
        // Preserve the first successful form load, including concurrent opens.
        if (!detail.opened_at) {
          await checked(
            await admin.from("lost_review_details")
              .update({ opened_at: new Date().toISOString() })
              .eq("request_id", detail.request_id)
              .eq("organization_id", detail.organization_id)
              .is("opened_at", null),
          );
        }
        return json({
          personal_contact_email: organization.subdomain === "elife"
            ? "josh@electroniclife.com"
            : null,
          customer_first_name: contact?.first_name?.trim() || null,
          title: detail.title,
          opportunity_name: detail.opportunity_name,
          company_name: settings?.company_name || "Our team",
          company_logo_url: settings?.company_logo_url,
          completed: !!detail.responded_at,
        });
      }
      if (detail.responded_at) {
        return json({ success: true, already_submitted: true });
      }
      const selected = Array.isArray(b.reasons) ? [...new Set(b.reasons)] : [];
      if (
        selected.some((r) => !reasons.includes(r as string)) ||
        typeof b.message !== "string" || b.message.length > 10000 ||
        (!selected.length && !b.message.trim()) ||
        !["yes", "maybe", "no"].includes(b.recoverable) ||
        typeof b.recovery_message !== "string" ||
        b.recovery_message.length > 10000
      ) {
        return json({
          error:
            "Please select a reason or add a message, and answer whether we have another chance.",
        }, 400);
      }
      const files = b.files || [];
      if (!Array.isArray(files) || files.length > 5) {
        return json({ error: "Upload up to five files." }, 400);
      }
      const decoded = [];
      for (const f of files) {
        if (
          typeof f.name !== "string" || !bidFileFormat(f.name) ||
          f.name.length > 200 || typeof f.data !== "string" ||
          f.data.length > 14000000
        ) {
          return json({
            error: `Use ${bidFileHelp} files, up to 10 MB each.`,
          }, 400);
        }
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        if (bytes.length > 10485760) {
          return json({ error: "File exceeds 10 MB." }, 400);
        }
        const valid = validBidFile(f.name, bytes);
        if (!valid) {
          return json({ error: "File contents do not match its format. Use an unencrypted PDF, Word, Excel or image file." }, 400);
        }
        decoded.push({ f: { ...f, type: bidFileFormat(f.name)!.mime }, bytes });
      }
      const attachments = [];
      try {
        for (const { f, bytes } of decoded) {
          const path =
            `${detail.organization_id}/${detail.request_id}/${crypto.randomUUID()}`;
          await checked(
            await admin.storage.from("lost-review-bids").upload(path, bytes, {
              contentType: f.type,
            }),
          );
          attachments.push({ path, name: f.name, type: f.type });
        }
        const result = await admin.from("lost_review_responses").insert({
          request_id: detail.request_id,
          reasons: selected,
          message: b.message.trim(),
          recoverable: b.recoverable,
          recovery_message: b.recovery_message.trim(),
          attachments,
        });
        if (result.error) {
          if (attachments.length) {
            await admin.storage.from("lost-review-bids").remove(
              attachments.map((a) => a.path),
            );
          }
          if (result.error.code === "23505") {
            return json({ success: true, already_submitted: true });
          }
          throw result.error;
        }
      } catch (e) {
        if (attachments.length) {
          await admin.storage.from("lost-review-bids").remove(
            attachments.map((a) => a.path),
          );
        }
        throw e;
      }
      // Customer feedback is already committed. Notification failures must not
      // encourage duplicate submissions or discard their response.
      try {
        const viewers = await checked(
          await admin.rpc("lost_review_notification_recipients", {
            p_organization_id: detail.organization_id,
          }),
        );
        const settings = await checked(
          await admin.from("company_settings").select(
            "company_name,company_email,from_email,from_name,reply_to_email,app_url,company_logo_url",
          ).eq("organization_id", detail.organization_id).maybeSingle(),
        );
        const organization = await checked(
          await admin.from("organizations").select("subdomain").eq(
            "id",
            detail.organization_id,
          ).single(),
        );
        const request = await checked(
          await admin.from("review_requests").select(
            "recipient_name,recipient_email",
          ).eq("id", detail.request_id).single(),
        );
        const base = organization.subdomain
          ? `https://${organization.subdomain}.myjobview.com`
          : settings?.app_url;
        const key = Deno.env.get("RESEND_API_KEY");
        if (key && base) {
          const batches = bidEmailBatches(decoded.map(({ f }) => ({ filename: f.name, content: f.data })));
          for (const viewer of viewers) {
            if (!viewer.email) continue;
            const link = new URL("/?tab=reviews&reviewType=lost", base)
              .toString();
            for (const [batchIndex, emailAttachments] of batches.entries()) {
              const part = batches.length > 1 ? ` (part ${batchIndex + 1} of ${batches.length})` : "";
              const body =
                `<h2>Lost Opportunity feedback received</h2><p><strong>Customer:</strong> ${
                  escape(
                    request.recipient_name || request.recipient_email ||
                      "Customer",
                  )
                }</p><p><strong>Project:</strong> ${
                  escape(detail.opportunity_name)
                }</p><p><strong>Reasons:</strong> ${
                  escape(
                    selected.map((r) => reasonLabels[String(r)] || String(r))
                      .join(", ") || "Comment only",
                  )
                }</p><p><strong>Another chance:</strong> ${
                  escape(b.recoverable)
                }</p><p style="white-space:pre-wrap">${
                  escape(b.message)
                }</p><p style="white-space:pre-wrap">${
                  escape(b.recovery_message)
                }</p><p><strong>Competing bid files:</strong> ${attachments.length}</p>${emailAttachments.length ? `<p>Attached to this email${part}: ${emailAttachments.map(a => escape(a.filename)).join(", ")}</p>` : ""}<p><a href="${
                  escape(link)
                }">View the private response and attachments in MJV</a></p>`;
              const sent = await sendSystemEmail({
                method: "POST",
                headers: {
                  Authorization: `Bearer ${key}`,
                  "Content-Type": "application/json",
                  "Idempotency-Key":
                    `lost-review-${detail.request_id}-${viewer.email}-part-${batchIndex + 1}`,
                },
                body: JSON.stringify({
                  from: `${
                    settings?.from_name || settings?.company_name || "MJV"
                  } <${settings?.from_email || settings?.company_email}>`,
                  to: viewer.email,
                  reply_to: settings?.reply_to_email || settings?.company_email,
                  subject:
                    `Lost Opportunity feedback: ${detail.opportunity_name}${part}`,
                  attachments: emailAttachments,
                  html: wrapInEmailLayout(
                    body,
                    escape(settings?.company_name || "MJV"),
                    escape(settings?.company_email || ""),
                    "#0e7490",
                    settings?.company_logo_url || "",
                  ),
                }),
              });
              if (!sent.ok) {
                console.error(
                  "Lost review notification email failed",
                  sent.status,
                );
              }
            }
          }
        }
      } catch (e) {
        console.error("Lost review notification failed", e);
      }
      return json({ success: true });
    }
    const client = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      {
        global: {
          headers: { Authorization: req.headers.get("Authorization") || "" },
        },
      },
    );
    const { data: { user } } = await client.auth.getUser();
    if (!user) return json({ error: "Unauthorized" }, 401);
    const profile = await checked(
      await admin.from("profiles").select(
        "organization_id,role,is_active,can_send_lost_opportunity_reviews,can_view_lost_opportunity_submissions,can_manage_customer_feedback,first_name,last_name,email",
      ).eq(
        "id",
        user.id,
      ).single(),
    );
    if (!profile.organization_id || !profile.is_active) {
      return json({ error: "Employee access required" }, 403);
    }
    const access = await checked(
      await client.rpc("flow_has_module_access", { p_module: "reviews" }),
    );
    if (!access) return json({ error: "Reviews access required" }, 403);
    const org = profile.organization_id;
    if (b.action === "delete_proposal_check_email") {
      const result = await deleteProposalEmail(client, admin, profile, b.email_id);
      return json(result.body, result.status);
    }
    if (b.action === "delete_proposal_check_submission") {
      const result = await deleteProposalSubmission(client, admin, profile, b.event_id);
      return json(result.body, result.status);
    }
    if (["proposal_preview", "proposal_send"].includes(b.action)) {
      const isAdmin = ["admin", "owner", "super_admin"].includes(profile.role);
      if (!isAdmin && !profile.can_manage_customer_feedback) return json({ error: "Sending customer feedback is not permitted." }, 403);
      if (!["sales", "owner"].includes(b.variant)) return json({ error: "Choose a follow-up version." }, 400);

      // The owner variant represents Josh personally and cannot be sent under
      // his identity by other administrators or staff with review permissions.
      if (b.variant === "owner" &&
          (!isAdmin || user.email?.trim().toLowerCase() !== "josh@electroniclife.com")) {
        return json({ error: "Only the owner may send the owner follow-up." }, 403);
      }

      const mode = b.recipient_mode || (b.proposal_id ? "proposal" : b.contact_id ? "customer" : "manual");
      if (!["proposal", "customer", "manual"].includes(mode)) return json({ error: "Choose a recipient." }, 400);
      let proposal: any = null;
      let contact: any;
      if (mode === "proposal") {
        proposal = await checked(await client.from("proposals").select("id,contact_id,created_by,status,sent_at,title")
          .eq("id", b.proposal_id).eq("organization_id", org).single());
        if (!proposal.sent_at || !["sent", "viewed"].includes(proposal.status)) return json({ error: "Choose an open proposal that has been sent to the customer." }, 400);
      }
      if (mode === "manual") {
        const name = typeof b.recipient_name === "string" ? b.recipient_name.trim() : "";
        const email = typeof b.recipient_email === "string" ? b.recipient_email.trim() : "";
        if (!name || name.length > 200 || /[\r\n]/.test(name) || email.length > 254 || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email)) return json({ error: "Enter a customer name and a valid email address." }, 400);
        contact = { contact_name: name, email };
      } else {
        contact = await checked(await client.from("contacts").select("first_name,last_name,contact_name,full_name,company_name,email")
          .eq("id", proposal?.contact_id || b.contact_id).eq("organization_id", org).maybeSingle());
        if (!contact) return json({ error: "Could not find that customer. They may have been deleted." }, 400);
      }
      if (!contact.email) return json({ error: "This customer needs an email address." }, 400);
      const settings = await checked(await admin.from("company_settings").select("company_name,company_email,company_logo_url,from_email,app_url")
        .eq("organization_id", org).maybeSingle());
      if (!settings) return json({ error: "Company settings are not configured. Set up company email before sending follow-ups." }, 400);
      const organization = await checked(await admin.from("organizations").select("subdomain").eq("id", org).maybeSingle());
      if (!organization) return json({ error: "Organization not found." }, 400);
      const rep = await checked(await admin.from("profiles").select("id,first_name,last_name,email,is_active")
        .eq("id", proposal?.created_by || user.id).eq("organization_id", org).maybeSingle());
      if (!rep) return json({ error: "Could not find the salesperson for this proposal. They may have been removed." }, 400);
      const owner = b.variant === "owner";
      if (owner && (organization.subdomain !== "elife" || user.email?.toLowerCase() !== "josh@electroniclife.com")) {
        return json({ error: "Only the authorized owner can send from the owner identity." }, 403);
      }
      const sender = { owner, name: owner ? "Josh Gorrell" : [rep.first_name, rep.last_name].filter(Boolean).join(" "),
        email: owner ? "josh@electroniclife.com" : rep.email,
        photo: owner ? "https://elife.myjobview.com/images/josh-gorrell-email.jpg" : undefined };
      if (!sender.name || !sender.email || (!owner && !rep.is_active)) return json({ error: "Configure the sender’s name and email before sending." }, 400);
      const extendedSettings = { ...settings, owner_name: organization.subdomain === "elife" ? "Josh Gorrell" : null, owner_email: organization.subdomain === "elife" ? "josh@electroniclife.com" : null, slogan: organization.subdomain === "elife" ? "Innovate. Integrate. Inspire." : "" };
      const defaultContent = proposalFollowUpContent(extendedSettings, contact, sender);
      const defaultSubject = `A quick check in from ${settings.company_name || "our team"}`;
      if (b.action === "proposal_preview") return json({ html: proposalFollowUpEmail(extendedSettings, contact, sender), content: defaultContent, subject: defaultSubject, recipient: contact.email, reply_to: sender.email, sender: sender.name, owner_name: extendedSettings.owner_name, owner_email: extendedSettings.owner_email });
      if (typeof b.send_key !== "string" || !/^[0-9a-f-]{36}$/.test(b.send_key)) return json({ error: "Preview the email before sending." }, 400);
      const editedSubject = typeof b.edited_subject === "string" ? b.edited_subject.trim().slice(0, 300) : "";
      const editedContent = typeof b.edited_content === "string" ? b.edited_content.slice(0, 200000) : "";
      const subject = editedSubject || defaultSubject;
      // Unchanged preview content must use the exact same HTML layout at send time.
      const html = editedContent && editedContent !== defaultContent
        ? wrapProposalContent(extendedSettings, editedContent, sender)
        : proposalFollowUpEmail(extendedSettings, contact, sender);
      const from = settings.from_email || settings.company_email;
      if (!from || !Deno.env.get("RESEND_API_KEY")) return json({ error: "Configure email delivery before sending." }, 503);
      return json(await sendTrackedProposalCheck(admin, sendSystemEmail, {
        organization_id: org, send_key: b.send_key, sent_by: user.id, responsible_user_id: rep.id,
        response_url: `https://${organization.subdomain || "app"}.myjobview.com/proposal-check-response`,
        contact_id: mode === "manual" ? null : proposal?.contact_id || b.contact_id,
        proposal_id: proposal?.id || null, variant: b.variant,
        recipient_name: contact.contact_name || contact.first_name || contact.email,
        recipient_email: contact.email, sender_name: sender.name,
        reply_to: sender.email, from_address: `${sender.name.replace(/[<>\r\n]/g, "")} <${from}>`, subject, email_html: html,
      }, Deno.env.get("SUPABASE_URL")!));
    }
    if (["create", "preview"].includes(b.action)) {
      if (!["admin", "owner", "super_admin"].includes(profile.role) && !profile.can_send_lost_opportunity_reviews) {
        return json({
          error: "Sending Lost Opportunity reviews is not permitted.",
        }, 403);
      }
      // Use the user's RLS-scoped customer lookup as well as an explicit tenant check.
      const contact = await checked(
        await client.from("contacts").select(
          "id,organization_id,email,contact_name,full_name,first_name,last_name,company_name",
        ).eq("id", b.contact_id).eq("organization_id", org).single(),
      );
      if (!contact.email) {
        return json({ error: "This customer needs an email address." }, 400);
      }
      if (
        typeof b.opportunity_name !== "string" || !b.opportunity_name.trim() ||
        b.opportunity_name.length > 200 || typeof b.title !== "string" ||
        !b.title.trim() || b.title.length > 300
      ) return json({ error: "Enter an opportunity name and title." }, 400);
      if (b.proposal_id) {
        await checked(
          await client.from("proposals").select("id").eq("id", b.proposal_id)
            .eq("contact_id", contact.id).eq("organization_id", org).single(),
        );
      }
      const settings = await checked(
        await admin.from("company_settings").select(
          "company_name,company_email,company_logo_url,from_email,from_name,reply_to_email,app_url",
        ).eq("organization_id", org).maybeSingle(),
      );
      const organization = await checked(
        await admin.from("organizations").select("subdomain").eq("id", org)
          .single(),
      );
      const base = organization.subdomain
        ? `https://${organization.subdomain}.myjobview.com`
        : settings?.app_url;
      if (!base || !/^https:\/\//.test(base)) {
        return json(
          { error: "Configure the dealer app URL before sending." },
          400,
        );
      }
      const senderVariant = b.sender_variant || "sales";
      if (!["sales", "owner"].includes(senderVariant)) return json({ error: "Choose a sender." }, 400);

      let senderName = "";
      let senderEmail = "";
      if (senderVariant === "owner") {
        senderName = "Josh Gorrell";
        senderEmail = "josh@electroniclife.com";
        if (settings) {
          settings.invitation_owner_name = senderName;
          settings.invitation_owner_photo_url = `${base}/images/josh-gorrell-email.jpg`;
        }
      } else {
        let rep: any = null;
        if (b.proposal_id) {
          const linked = await checked(await client.from("proposals").select("created_by").eq("id", b.proposal_id).eq("contact_id", contact.id).eq("organization_id", org).single());
          if (linked.created_by) rep = await checked(await admin.from("profiles").select("first_name,last_name,email,is_active").eq("id", linked.created_by).eq("organization_id", org).maybeSingle());
        }
        if (!rep) rep = profile;
        senderName = [rep.first_name, rep.last_name].filter(Boolean).join(" ").trim();
        senderEmail = rep.email || "";
        if (!senderName || !senderEmail || rep.is_active === false) return json({ error: "The salesperson needs an active profile with a name and email." }, 400);
        if (settings) settings.invitation_rep_name = senderName;
      }
      if (b.action === "preview") {
        const previewUrl = new URL("/lost-opportunity-review", base);
        previewUrl.searchParams.set("token", "preview");
        return json({
          subject: b.title,
          recipient: contact.email,
          html: buildInvitationEmail(
            settings,
            contact,
            b.opportunity_name,
            b.title,
            previewUrl,
          ),
        });
      }
      if (!Deno.env.get("RESEND_API_KEY")) {
        return json({ error: "Email delivery is not configured." }, 503);
      }
      const request = await checked(
        await admin.from("review_requests").insert({
          contact_id: contact.id,
          sent_by: user.id,
          organization_id: org,
          method: "email",
          request_type: "lost_opportunity",
          auto_followup_enabled: true,
          recipient_email: contact.email,
          recipient_name: contact.contact_name,
        }).select("id").single(),
      );
      const openToken = crypto.randomUUID() + crypto.randomUUID();
      await checked(
        await admin.from("lost_review_details").insert({
          request_id: request.id,
          organization_id: org,
          proposal_id: b.proposal_id || null,
          opportunity_name: b.opportunity_name.trim(),
          title: b.title.trim(),
          open_token: openToken,
          auto_followup_enabled: true,
          sender_variant: senderVariant,
        }),
      );
      const token = crypto.randomUUID() + crypto.randomUUID();
      await checked(
        await admin.from("lost_review_tokens").insert({
          request_id: request.id,
          token_hash: await hash(token),
        }),
      );
      const url = new URL("/lost-opportunity-review", base);
      url.searchParams.set("token", token);
      const html = buildInvitationEmail(
        settings,
        contact,
        b.opportunity_name,
        b.title,
        url,
      );
      const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
      const pixelUrl = `${supabaseUrl}/functions/v1/email-open-track?token=${openToken}&type=lost_review`;
      const pixel = `<img src="${pixelUrl}" width="1" height="1" alt="" style="width:1px;height:1px;border:0" />`;
      const trackedHtml = html.includes('</body>') ? html.replace('</body>', pixel + '</body>') : html + pixel;
      const result = await sendSystemEmail({
        method: "POST",
        headers: {
          Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `${senderName.replace(/[<>\r\n]/g, "")} <${settings?.from_email || settings?.company_email}>`,
          to: contact.email,
          reply_to: senderEmail,
          subject: b.title,
          html: trackedHtml,
        }),
      });
      await checked(
        await admin.from("lost_review_details").update({
          delivery_status: result.ok ? "sent" : "failed",
        }).eq("request_id", request.id),
      );
      if (!result.ok) {
        return json({
          error:
            "Email could not be delivered. The failed request is recorded in Reviews.",
        }, 502);
      }
      try {
        const receipt = await result.json();
        if (typeof receipt.id !== "string" || !receipt.id) throw new Error("Missing provider receipt");
        const { error } = await admin.from("feedback_sent_email_snapshots").insert({
          organization_id: org, source_type: "lost_opportunity", source_id: request.id,
          recipient: contact.email, subject: b.title, html_body: trackedHtml, provider_message_id: receipt.id,
        });
        if (error && error.code !== "23505") throw error;
      } catch { console.error("Lost invitation accepted but archive unavailable", request.id); }
      return json({ success: true, request_id: request.id });
    }
    const detail = await checked(
      await admin.from("lost_review_details").select("*").eq(
        "request_id",
        b.request_id,
      ).eq("organization_id", org).single(),
    );
    if (b.action === "resend") {
      if (!["admin", "owner", "super_admin"].includes(profile.role) && !profile.can_send_lost_opportunity_reviews)
        return json(
          { error: "Sending Lost Opportunity reviews is not permitted." },
          403,
        );
      if (detail.responded_at)
        return json(
          { error: "Customer feedback has already been recorded." },
          409,
        );
      if (!Deno.env.get("RESEND_API_KEY"))
        return json({ error: "Email delivery is not configured." }, 503);
      const request = await checked(
        await admin
          .from("review_requests")
          .select("recipient_name,recipient_email")
          .eq("id", detail.request_id)
          .eq("organization_id", org)
          .single(),
      );
      if (!request.recipient_email)
        return json({ error: "This request has no recipient email." }, 400);
      const settings = await checked(
        await admin
          .from("company_settings")
          .select(
            "company_name,company_email,company_logo_url,from_email,from_name,reply_to_email,app_url",
          )
          .eq("organization_id", org)
          .single(),
      );
      const organization = await checked(
        await admin
          .from("organizations")
          .select("subdomain")
          .eq("id", org)
          .single(),
      );
      const base = organization.subdomain
        ? `https://${organization.subdomain}.myjobview.com`
        : settings.app_url;
      if (!base || !base.startsWith("https://"))
        return json({ error: "Configure a secure dealer app URL." }, 400);
      const now = new Date().toISOString();
      const claim = await checked(
        await admin
          .from("lost_review_details")
          .update({ followup_claimed_at: now })
          .eq("request_id", detail.request_id)
          .eq("organization_id", org)
          .is("responded_at", null)
          .or(
            `followup_claimed_at.is.null,followup_claimed_at.lt.${new Date(Date.now() - 15 * 60000).toISOString()}`,
          )
          .select("request_id,manual_resend_history")
          .maybeSingle(),
      );
      if (!claim)
        return json(
          {
            error:
              "A send is already in progress or feedback just arrived. Reload and try again.",
          },
          409,
        );
      try {
        const token = await tokenFor(
          detail.request_id,
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
        );
        await checked(
          await admin
            .from("lost_review_tokens")
            .update({
              followup_token_hash: await hash(token),
              expires_at: new Date(Date.now() + 365 * 86400000).toISOString(),
            })
            .eq("request_id", detail.request_id)
            .select("request_id")
            .single(),
        );
        const url = new URL("/lost-opportunity-review", base);
        url.searchParams.set("token", token);
        const latest = await checked(
          await admin
            .from("lost_review_details")
            .select("responded_at")
            .eq("request_id", detail.request_id)
            .single(),
        );
        if (latest.responded_at)
          return json(
            { error: "Customer feedback has just been recorded." },
            409,
          );
        const resendHtml = buildInvitationEmail(
              settings,
              {
                contact_name: request.recipient_name,
                email: request.recipient_email,
              },
              detail.opportunity_name,
              detail.title,
              url,
            );
        const result = await sendSystemEmail({
          method: "POST",
          headers: {
            Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `lost-manual-${detail.request_id}-${now}`,
          },
          body: JSON.stringify({
            from: `${settings.from_name || settings.company_name || "Our team"} <${settings.from_email || settings.company_email}>`,
            to: request.recipient_email,
            reply_to: settings.reply_to_email || settings.company_email,
            subject: detail.title,
            html: resendHtml,
          }),
        });
        if (!result.ok)
          return json(
            { error: "Survey resend failed. Please try again." },
            502,
          );
        try {
          const receipt = await result.json();
          if (typeof receipt.id !== "string" || !receipt.id) throw new Error("Missing provider receipt");
          const { error } = await admin.from("feedback_sent_email_snapshots").insert({
            organization_id: org, source_type: "lost_opportunity", source_id: detail.request_id,
            recipient: request.recipient_email, subject: detail.title, html_body: resendHtml,
            provider_message_id: receipt.id, is_follow_up: true,
          });
          if (error && error.code !== "23505") throw error;
        } catch { console.error("Lost resend accepted but archive unavailable", detail.request_id); }
        await checked(
          await admin
            .from("lost_review_details")
            .update({
              manual_resend_history: [
                ...(claim.manual_resend_history || []),
                { sent_at: now, sent_by: user.id },
              ],
            })
            .eq("request_id", detail.request_id)
            .eq("organization_id", org),
        );
        return json({ success: true });
      } finally {
        await checked(
          await admin
            .from("lost_review_details")
            .update({ followup_claimed_at: null })
            .eq("request_id", detail.request_id)
            .eq("followup_claimed_at", now),
        );
      }
    }
    if (b.action === "record_feedback") {
      if (
        !(["admin", "owner", "super_admin"].includes(profile.role) || profile.can_view_lost_opportunity_submissions) ||
        !(
          profile.can_send_lost_opportunity_reviews ||
          ["admin", "owner", "super_admin"].includes(profile.role)
        )
      )
        return json(
          { error: "Lost Opportunity send and submission access required." },
          403,
        );
      if (detail.responded_at)
        return json(
          {
            error:
              "Feedback already exists. The original customer response is preserved.",
          },
          409,
        );
      const selected = Array.isArray(b.reasons) ? [...new Set(b.reasons)] : [];
      if (
        !["phone", "email", "in_person"].includes(b.source) ||
        !selected.length ||
        selected.some((r) => !reasons.includes(r as string)) ||
        typeof b.message !== "string" ||
        b.message.length > 10000 ||
        (b.recovery_message !== undefined &&
          (typeof b.recovery_message !== "string" ||
            b.recovery_message.length > 10000)) ||
        !["yes", "maybe", "no"].includes(b.recoverable)
      )
        return json(
          {
            error:
              "Choose the source, reasons, and whether the opportunity can be recovered.",
          },
          400,
        );
      const result = await admin
        .from("lost_review_responses")
        .insert({
          request_id: detail.request_id,
          reasons: selected,
          message: b.message.trim(),
          recoverable: b.recoverable,
          recovery_message:
            typeof b.recovery_message === "string"
              ? b.recovery_message.trim()
              : "",
          attachments: [],
          source: b.source,
          recorded_by: user.id,
        });
      if (result.error?.code === "23505")
        return json(
          { error: "Feedback was just submitted. Reload to see it." },
          409,
        );
      await checked(result);
      return json({ success: true });
    }
    if (["assessment_load", "assessment_save"].includes(b.action)) {
      if (profile.role !== "admin" || !profile.can_view_lost_opportunity_submissions) {
        return json({ error: "Admin submission access required." }, 403);
      }
      if (!detail.responded_at) return json({ error: "There is no response yet." }, 400);
      const existing = await checked(await admin.from("lost_review_assessments").select("*")
        .eq("request_id", detail.request_id).eq("organization_id", org).maybeSingle());
      if (b.action === "assessment_load") {
        const reps = await checked(await admin.from("profiles").select("id,first_name,last_name,is_active")
          .eq("organization_id", org).eq("is_sales_rep", true).order("first_name"));
        const proposal = detail.proposal_id ? await checked(await admin.from("proposals").select("created_by")
          .eq("id", detail.proposal_id).eq("organization_id", org).maybeSingle()) : null;
        return json({ assessment: existing, reps, default_rep_id: proposal?.created_by || null });
      }
      let values;
      try { values = validateAssessment(b.assessment || {}); }
      catch (e) { return json({ error: e instanceof Error ? e.message : "Invalid assessment." }, 400); }
      if (values.sales_rep_id) {
        const rep = await checked(await admin.from("profiles").select("id").eq("id", values.sales_rep_id)
          .eq("organization_id", org).eq("is_sales_rep", true).maybeSingle());
        if (!rep) return json({ error: "Choose a sales rep in this company." }, 400);
      }
      const now = new Date().toISOString();
      const row = { ...values, request_id: detail.request_id, organization_id: org,
        updated_by: user.id, updated_at: now };
      // Compare the revision displayed in the modal to avoid overwriting another admin's work.
      if (existing) {
        if (b.expected_updated_at !== existing.updated_at) return json({ error: "Another admin updated this review. Close and reopen it to load their changes." }, 409);
        const saved = await checked(await admin.from("lost_review_assessments").update(row)
          .eq("request_id", detail.request_id).eq("organization_id", org)
          .eq("updated_at", b.expected_updated_at).select("*").maybeSingle());
        if (!saved) return json({ error: "Another admin updated this review. Close and reopen it to load their changes." }, 409);
        return json({ assessment: saved });
      }
      if (b.expected_updated_at) return json({ error: "This review changed. Close and reopen it." }, 409);
      const result = await admin.from("lost_review_assessments").insert({ ...row, created_by: user.id, created_at: now }).select("*").single();
      if (result.error?.code === "23505") return json({ error: "Another admin saved this review. Close and reopen it." }, 409);
      return json({ assessment: await checked(result) });
    }
    if (["review", "outcome"].includes(b.action)) {
      if (!profile.can_view_lost_opportunity_submissions) {
        return json({
          error: "Viewing Lost Opportunity submissions is not permitted.",
        }, 403);
      }
      if (!detail.responded_at) {
        return json({ error: "There is no response yet." }, 400);
      }
      const now = new Date().toISOString();
      if (b.action === "review") {
        // The first viewer wins, even when multiple employees open it together.
        if (!detail.reviewed_at) {
          await checked(await admin.from("lost_review_details")
            .update({ reviewed_at: now, reviewed_by: user.id })
            .eq("request_id", detail.request_id).eq("organization_id", org)
            .is("reviewed_at", null));
        }
        const reviewed = await checked(await admin.from("lost_review_details")
          .select("reviewed_at,reviewed_by")
          .eq("request_id", detail.request_id).eq("organization_id", org).single());
        return json({ success: true, ...reviewed });
      }
      const update = { recovery_outcome: b.outcome };
      if (
        b.action === "outcome" &&
        !["following_up", "recovered", "closed"].includes(b.outcome)
      ) return json({ error: "Invalid outcome" }, 400);
      await checked(
        await admin.from("lost_review_details").update(update).eq(
          "request_id",
          detail.request_id,
        ),
      );
      return json({ success: true });
    }
    if (b.action === "delete") {
      if (!profile.can_view_lost_opportunity_submissions) {
        return json({
          error: "Viewing Lost Opportunity submissions is not permitted.",
        }, 403);
      }
      const response = await admin.from("lost_review_responses").select(
        "attachments",
      ).eq("request_id", detail.request_id).maybeSingle();
      if (response.data?.attachments?.length) {
        const paths = response.data.attachments
          .map((a: any) => a.path)
          .filter(Boolean);
        if (paths.length) {
          await admin.storage.from("lost-review-bids").remove(paths);
        }
      }
      await checked(
        await admin.from("review_requests").delete().eq("id", detail.request_id)
          .eq("organization_id", org),
      );
      return json({ success: true });
    }
    if (b.action === "download") {
      if (!profile.can_view_lost_opportunity_submissions) {
        return json({
          error: "Viewing Lost Opportunity submissions is not permitted.",
        }, 403);
      }
      const response = await checked(
        await admin.from("lost_review_responses").select("attachments").eq(
          "request_id",
          detail.request_id,
        ).single(),
      );
      if (!response.attachments.some((a: any) => a.path === b.path)) {
        return json({ error: "Attachment not found" }, 404);
      }
      const signed = await checked(
        await admin.storage.from("lost-review-bids").createSignedUrl(
          b.path,
          60,
        ),
      );
      return json({ url: signed.signedUrl });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error("Lost review request failed", e);
    const message = e instanceof Error
      ? e.message
      : typeof e === "object" && e !== null && "message" in e && typeof e.message === "string"
      ? e.message
      : "Unable to process this request. Please try again.";
    return json(
      { error: message },
      400,
    );
  }
});
