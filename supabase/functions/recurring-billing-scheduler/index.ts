import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

import { dispatchRecurringSandboxAfterGeneration } from '../_shared/mjv-pay-recurring-scheduler.mjs';

import { runScheduledExpirationReminders } from '../_shared/mjv-pay-reminder-batch.mjs';
import { sendSystemEmail } from '../_shared/system-email.ts';

import { mjvPaySandboxConfigured } from '../_shared/mjv-pay-direct.mjs';

import { deliverFailureNotification } from '../_shared/mjv-pay-failure-delivery.mjs';

import { deliverCardUpdateNotification } from '../_shared/mjv-pay-card-update-delivery.mjs';

import { drainNotificationQueue } from '../_shared/mjv-pay-notification-utils.mjs';

import { runScheduledQboExports } from '../_shared/mjv-pay-qbo-export.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const authHeader = req.headers.get('Authorization') || '';
    const cronSecret = Deno.env.get('CRON_SECRET') || '';
    if (!((supabaseServiceKey && authHeader === `Bearer ${supabaseServiceKey}`) || (cronSecret && authHeader === `Bearer ${cronSecret}`))) {
      return new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error('Supabase environment variables are not configured');
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Execute the recurring invoice generation function
    const { data: result, error: rpcError } = await supabase
      .rpc('generate_recurring_invoices');

    if (rpcError) {
      throw new Error(`Failed to generate recurring invoices: ${rpcError.message}`);
    }

    const paymentDispatch = await dispatchRecurringSandboxAfterGeneration((key: string) => Deno.env.get(key));
    const paymentReconciliation = await dispatchRecurringSandboxAfterGeneration((key: string) => Deno.env.get(key), fetch, 'reconcile_due');
    // Opt-in isolated sandbox only. Do not fail invoice generation on reminder errors.
    let reminderDelivery: unknown;
    try {
      reminderDelivery = await runScheduledExpirationReminders({db:supabase,env:(key:string)=>Deno.env.get(key),sendEmail:sendSystemEmail});
    } catch { reminderDelivery = {status:'review_required'}; }
    let failureNotifications: unknown = {status:'disabled'};
    const env = (key:string) => Deno.env.get(key);
    if (mjvPaySandboxConfigured(env) && env('MJV_PAY_SANDBOX_FAILURE_NOTIFICATIONS_ENABLED') === 'true') {
      try {
        const queued = await supabase.rpc('queue_mjv_pay_failure_notifications',{p_limit:20});
        failureNotifications = queued.error ? {status:'review_required'} : {status:'queued',count:queued.data,delivery:await drainNotificationQueue(deliverFailureNotification,{db:supabase,env,sendEmail:sendSystemEmail})};
      } catch { failureNotifications = {status:'review_required'}; }
    }
    let cardUpdateDelivery: unknown;
    try { cardUpdateDelivery=await drainNotificationQueue(deliverCardUpdateNotification,{db:supabase,env,sendEmail:sendSystemEmail}); }
    catch { cardUpdateDelivery={status:'review_required'}; }
    let accountingExports:unknown;
    try{accountingExports=await runScheduledQboExports(supabase,env);}
    catch{accountingExports={status:'review_required'};}
    console.log('Recurring billing scheduler completed:', result, paymentDispatch, paymentReconciliation);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Recurring billing scheduler executed successfully',
        result,
        paymentDispatch,
        paymentReconciliation,
        reminderDelivery,
        failureNotifications,
        cardUpdateDelivery,
        accountingExports,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (error) {
    console.error('Error in recurring-billing-scheduler:', error);
    return new Response(
      JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
