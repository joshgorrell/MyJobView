// Read-only repository evidence. Never send report text or credentials in a URL.
export async function repositoryEvidence(token: string, transport: typeof fetch = fetch): Promise<string> {
  const response = await transport("https://api.github.com/repos/joshgorrell/MyJobView/commits?sha=main&per_page=5", {
    headers: {Authorization: "Bearer " + token, Accept: "application/vnd.github+json"},
    redirect: "error", signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("Repository HTTP " + response.status);
  const rows = await response.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error("Repository evidence unavailable");
  return rows.slice(0,5).map((row) => {
    if (!/^[a-f0-9]{40}$/.test(row.sha)) throw new Error("Invalid commit identity");
    return row.sha + " " + String(row.commit?.message ?? "").split("\n")[0].slice(0,200);
  }).join("\n");
}
