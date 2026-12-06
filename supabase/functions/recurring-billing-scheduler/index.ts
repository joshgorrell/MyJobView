import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

import { dispatchRecurringSandboxAfterGeneration } from '../_shared/mjv-pay-recurring-scheduler.mjs';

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
    console.log('Recurring billing scheduler completed:', result, paymentDispatch, paymentReconciliation);

    return new Response(
      JSON.stringify({
        success: true,
        message: 'Recurring billing scheduler executed successfully',
        result,
        paymentDispatch,
        paymentReconciliation,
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
