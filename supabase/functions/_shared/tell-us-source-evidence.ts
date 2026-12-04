// Keep a single contiguous excerpt so review-plan matching cannot cross artificial joins.
export function relevantSourceWindow(source: string, terms: string[], limit = 2200): string {
 if (source.length <= limit) return source;
 const lower = source.toLowerCase();
 let best = 0, bestScore = 0;
 for (let start = 0; start < source.length; start += 550) {
   const offset = Math.min(start, source.length - limit);
   const window = lower.slice(offset, offset + limit);
   const score = terms.reduce((n, term) => n + (window.includes(term) ? 1 : 0), 0);
   if (score > bestScore) { best = offset; bestScore = score; }
 }
 return source.slice(best, best + limit);
}
// Fixed repository, bounded source reads pinned to a verified commit.
export async function sourceEvidence(token: string, report: string, transport: typeof fetch = fetch): Promise<string> {
 const base = "https://api.github.com/repos/joshgorrell/MyJobView";
 const signal = AbortSignal.timeout(25000);
 const get = async (path: string, raw = false) => {
   const res = await transport(base + path, {headers:{Authorization:"Bearer "+token,Accept:raw?"application/vnd.github.raw+json":"application/vnd.github+json"},redirect:"error",signal});
   if (!res.ok) throw Error("Repository source HTTP "+res.status);
   return res;
 };
 const head = await (await get("/commits/main")).json();
 if (!/^[a-f0-9]{40}$/.test(head.sha) || !/^[a-f0-9]{40}$/.test(head.commit?.tree?.sha)) throw Error("Invalid repository revision");
 const tree = await (await get("/git/trees/"+head.commit.tree.sha+"?recursive=1")).json();
 if (!Array.isArray(tree.tree) || tree.truncated) throw Error("Incomplete repository tree");
 const terms = [...new Set(report.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? [])].filter(t=>!["this","that","with","from","when","have","does","working","error","page","please"].includes(t)).slice(0,30);
 const files = tree.tree.filter((x: any)=>x.type==="blob" && typeof x.path==="string" && /^(src\/|supabase\/functions\/)[a-zA-Z0-9_./-]+\.tsx?$/.test(x.path) && !x.path.includes("..") && !/(secret|credential|config|\.test\.)/i.test(x.path) && x.size>0 && x.size<=40000)
 .map((x:any)=>({path:x.path,score:terms.reduce((n,t)=>n+(x.path.toLowerCase().includes(t)?1:0),0)})).filter((x:any)=>x.score>0).sort((a:any,b:any)=>b.score-a.score||a.path.localeCompare(b.path)).slice(0,2);
 const chunks = await Promise.all(files.map(async (x:any)=> {
   const res = await get("/contents/"+x.path.split("/").map(encodeURIComponent).join("/")+"?ref="+head.sha,true);
   return x.path+"\n"+relevantSourceWindow(await res.text(), terms);
 }));
 return chunks.length ? "Revision "+head.sha+"\n"+chunks.join("\n") : "";
}
