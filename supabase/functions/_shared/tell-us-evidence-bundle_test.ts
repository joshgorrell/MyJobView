import {collectTellUsEvidence,canStartTellUsReview} from "./tell-us-evidence-bundle.ts";
Deno.test("repository outage preserves other evidence",async()=>{
 const a=await collectTellUsEvidence(async()=>{throw Error("unavailable")},async()=>"source");
 if(a.evidence!==null||a.source!=="source"||!a.incomplete)throw Error("Partial evidence lost");
 const b=await collectTellUsEvidence(async()=>"commit",async()=>{throw Error("unavailable")});
 if(b.evidence!=="commit"||b.source!==""||!b.incomplete)throw Error("Partial evidence lost");
});
Deno.test("review requires sufficient lease and deadline",()=>{
 const now=1000000,iso=(n:number)=>new Date(now+n).toISOString();
 if(!canStartTellUsReview(iso(90000),iso(100000),now)||canStartTellUsReview(iso(89999),iso(100000),now)||canStartTellUsReview(iso(100000),iso(1),now)||canStartTellUsReview("invalid",iso(100000),now))throw Error("Lease guard failed");
});
