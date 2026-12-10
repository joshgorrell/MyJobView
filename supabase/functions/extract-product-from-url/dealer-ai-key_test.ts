import { resolveDealerAiKey } from "./dealer-ai-key.ts";
Deno.test("private credentials take precedence and fallback stays in dealer", async () => {
  const calls: string[] = [];
  const lookup = async (table: string, id: string) => {
    calls.push(table + ":" + id);
    return { key: table === "organization_secrets" ? (id === "A" ? "private-A" : null) : "legacy-" + id };
  };
  if (await resolveDealerAiKey("A", lookup) !== "private-A") throw Error("wrong private key");
  if (await resolveDealerAiKey("B", lookup) !== "legacy-B") throw Error("wrong fallback");
  if (calls.join(",") !== "organization_secrets:A,organization_secrets:B,company_settings:B") throw Error("unexpected lookups");
});
Deno.test("lookup errors and absent credentials fail closed", async () => {
  for (const error of [null, new Error("database unavailable")]) {
    let calls = 0;
    let rejected = false;
    try { await resolveDealerAiKey("B", async () => { calls++; return { key: null, error }; }); }
    catch { rejected = true; }
    if (!rejected || calls !== (error ? 1 : 2)) throw Error("unsafe fallback");
  }
});
