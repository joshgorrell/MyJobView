// Trusted scheduler entrypoint. Workers retain their own authorization and leases.
export async function runTellUsWorkers(url: string, key: string, transport: typeof fetch = fetch) {
  const results: Record<string, boolean> = {};
  for (const name of ["tell-us-investigation-worker", "tell-us-notification-worker"]) {
    try {
      const response = await transport(new URL("/functions/v1/" + name, url), {
        method: "POST", headers: {Authorization: "Bearer " + key, apikey: key},
        redirect: "error", signal: AbortSignal.timeout(90000)
      });
      results[name] = response.ok;
      await response.body?.cancel();
    } catch { results[name] = false; }
  }
  return results;
}
if (import.meta.main) Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, {status:405});
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!key || !url) return new Response(null, {status:503});
  if (req.headers.get("Authorization") !== "Bearer " + key) return new Response(null, {status:403});
  const results = await runTellUsWorkers(url, key);
  return Response.json(results, {status:Object.values(results).every(Boolean) ? 200 : 503});
});
