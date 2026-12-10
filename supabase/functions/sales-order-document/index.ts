import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { sendSystemEmail } from "../_shared/system-email.ts";
import { renderSalesOrderDocument } from "../_shared/sales-order-document.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async request => {
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return reply({ error: 'Sign in to continue.' }, 401);

  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authorization } },
    });
    const { data: { user }, error: authError } = await db.auth.getUser(authorization.slice(7));
    if (authError || !user) return reply({ error: 'Sign in to continue.' }, 401);
    const { data: profile } = await db.from('profiles').select('organization_id,role,is_active').eq('id', user.id).maybeSingle();
    if (!profile?.organization_id || !profile.is_active || profile.role === 'portal_user') return reply({ error: 'Employee access required.' }, 403);

    const { orderId, action, recipient } = await request.json().catch(() => ({}));
    if (typeof orderId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)
        || (action !== 'document' && action !== 'email')) {
      return reply({ error: 'Invalid sales order request.' }, 400);
    }

    const { data: order, error: orderError } = await db.from('sales_orders')
      .select('order_number,title,contract_total,created_at,proposal_id,contact_id')
      .eq('organization_id', profile.organization_id).eq('id', orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order) return reply({ error: 'Sales order not found.' }, 404);

    const [contactResult, settingsResult, changesResult, proposalResult] = await Promise.all([
      db.from('contacts').select('full_name,company_name,email').eq('id', order.contact_id)
        .eq('organization_id', profile.organization_id).maybeSingle(),
      db.from('company_settings').select('company_name,company_email,from_name,from_email,reply_to_email')
        .eq('organization_id', profile.organization_id).maybeSingle(),
      db.from('change_orders').select('change_order_number,title,show_on_report,is_billable')
        .eq('sales_order_id', orderId).eq('status', 'approved').order('created_at'),
      order.proposal_id ? db.from('proposals').select('title').eq('id', order.proposal_id)
        .eq('organization_id', profile.organization_id).maybeSingle() : null,
    ]);
    const readError = contactResult.error || settingsResult.error || changesResult.error || proposalResult?.error;
    if (readError) throw readError;
    const contact = contactResult.data;
    const settings = settingsResult.data;

    const areas = [];
    if (proposalResult?.data) {
      const [rooms, lines] = await Promise.all([
        db.from('proposal_rooms').select('id,name').eq('proposal_id', order.proposal_id).order('sort_order'),
        db.from('proposal_line_items').select('id,room_id,parent_item_id,description,quantity,is_hidden')
          .eq('proposal_id', order.proposal_id).order('sort_order'),
      ]);
      if (rooms.error || lines.error) throw rooms.error || lines.error;
      const byId = new Map(lines.data.map(item => [item.id, item]));
      const grouped = new Map<string | null, { description: string; quantity: number }[]>();
      for (const line of lines.data) {
        const seen = new Set([line.id]);
        let parent = line;
        while (!parent.is_hidden && parent.parent_item_id) {
          const nextParent = byId.get(parent.parent_item_id);
          if (!nextParent || seen.has(nextParent.id)) break;
          seen.add(nextParent.id);
          parent = nextParent;
        }
        if (line.is_hidden || parent.is_hidden || parent.parent_item_id) continue;
        const roomId = parent.room_id;
        const items = grouped.get(roomId) ?? [];
        items.push({ description: line.description, quantity: line.quantity });
        grouped.set(roomId, items);
      }
      for (const room of rooms.data) {
        const items = grouped.get(room.id);
        if (items?.length) areas.push({ name: room.name, items });
        grouped.delete(room.id);
      }
      const unassigned = Array.from(grouped.values()).flat();
      if (unassigned.length) areas.unshift({ name: 'Unassigned', items: unassigned });
    }

    const document = renderSalesOrderDocument({
      number: order.order_number,
      title: order.title || proposalResult?.data?.title || '',
      company: settings?.company_name || 'MyJobView',
      customer: contact?.full_name || contact?.company_name || 'Customer',
      date: new Date(order.created_at).toLocaleDateString('en-US', { timeZone: 'UTC' }),
      total: order.contract_total ?? 0,
      areas,
      changes: changesResult.data
        .filter(change => change.show_on_report !== false && change.is_billable !== false)
        .map(change => ({ number: change.change_order_number, title: change.title })),
    });
    if (action === 'document') return reply({ filename: document.filename, html: document.html });

    const email = contact?.email?.trim();
    if (!email || email !== recipient || !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email)) {
      return reply({ error: 'Confirm the current customer email address before sending.' }, 400);
    }
    const sender = settings?.from_email || settings?.company_email;
    if (!sender || sender.endsWith('@resend.dev')) return reply({ error: 'Configure a verified company email sender.' }, 400);
    const senderName = (settings?.from_name || settings?.company_name || 'MyJobView').replace(/[<>\r\n]/g, '');
    const payload = JSON.stringify({
      from: `${senderName} <${sender}>`,
      to: [email],
      reply_to: settings?.reply_to_email || settings?.company_email || sender,
      subject: document.subject,
      html: document.html,
    });
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload)));
    const idempotencyKey = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    const result = await sendSystemEmail({
      headers: { 'Idempotency-Key': `sales-order-${orderId}-${idempotencyKey}` },
      body: payload,
    });
    if (!result.ok) return reply({ error: 'The email service could not send the sales order.' }, 502);
    return reply({ sent: true });
  } catch (error) {
    console.error('Sales order document failed', error);
    return reply({ error: 'The sales order document could not be prepared. Try again.' }, 500);
  }
});
