export async function resolveDealerAiKey(
  organizationId: string,
  lookup: (table: "organization_secrets" | "company_settings", organizationId: string) => Promise<{ key?: string | null; error?: unknown }>
): Promise<string> {
  if (!organizationId) throw new Error("Missing dealer");
  for (const table of ["organization_secrets", "company_settings"] as const) {
    const result = await lookup(table, organizationId);
    if (result.error) throw new Error("Unable to resolve dealer AI configuration");
    const key = result.key?.trim();
    if (key) return key;
  }
  throw new Error("OpenAI API key not configured for this dealer");
}
