import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { createMjvPayHandler } from '../_shared/mjv-pay-handler.mjs';

Deno.serve(createMjvPayHandler({
  createClient,
  env: (name: string) => Deno.env.get(name),
  defaultAction: 'onboard',
}));
