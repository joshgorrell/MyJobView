import { runTellUsWorkers } from "./index.ts";
Deno.test("notification still runs when investigation fails", async () => {
 const calls: string[] = [];
 const result = await runTellUsWorkers("https://example.invalid", "test", async (url, init) => {
  calls.push(String(url));
  if (init?.method !== "POST" || new Headers(init.headers).get("Authorization") !== "Bearer test") throw Error("Bad authorization");
  return new Response(null, {status:calls.length === 1 ? 503 : 200});
 });
 if (calls.length !== 2 || result["tell-us-investigation-worker"] || !result["tell-us-notification-worker"]) throw Error("Incorrect recovery");
});
