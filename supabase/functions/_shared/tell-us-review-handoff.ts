// Explicitly authorized review handoff; no merge, deployment or source writes.
export async function dispatchTellUsReview(token: string, id: string, transport: typeof fetch = fetch): Promise<void> {
  if (!token.trim() || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw Error("Invalid review handoff");
  const response = await transport("https://api.github.com/repos/joshgorrell/MyJobView/dispatches", {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(10000),
    headers:{Authorization:"Bearer "+token,Accept:"application/vnd.github+json","Content-Type":"application/json"},
    body:JSON.stringify({event_type:"tell-us-review-requested",client_payload:{submission_id:id}})
  });
  if (response.status !== 204) throw Error("Review dispatch HTTP "+response.status);
}
