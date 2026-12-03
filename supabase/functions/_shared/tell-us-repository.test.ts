import { repositoryEvidence } from "./tell-us-repository.ts";
Deno.test("repository evidence uses fixed read-only endpoint", async () => {
 const result = await repositoryEvidence("test", async (url, init) => {
 if (String(url) !== "https://api.github.com/repos/joshgorrell/MyJobView/commits?sha=main&per_page=5" || init?.method && init.method !== "GET") throw Error("Unexpected request");
 return Response.json([{sha:"a".repeat(40),commit:{message:"Example change"}}]);
 });
 if (!result.includes("Example change")) throw Error("Missing evidence");
});
Deno.test("repository failure is not evidence", async () => {
 let failed=false; try { await repositoryEvidence("test", async()=>new Response(null,{status:403})); } catch { failed=true; } if(!failed) throw Error("Expected failure");
});