import {collectTellUsEvidence} from "./tell-us-evidence-bundle.ts";
Deno.test("stalled source preserves available commit evidence",async()=>{
 const result=await collectTellUsEvidence(async()=>"commit",()=>new Promise<string>(()=>{}),5);
 if(result.evidence!=="commit"||result.source!==""||!result.incomplete)throw Error("partial evidence lost");
});
Deno.test("stalled commit preserves available source",async()=>{
 const result=await collectTellUsEvidence(()=>new Promise<string>(()=>{}),async()=>"source",5);
 if(result.evidence!==null||result.source!=="source"||!result.incomplete)throw Error("partial evidence lost");
});
Deno.test("successful reads remain complete",async()=>{
 const result=await collectTellUsEvidence(async()=>"commit",async()=>"source");
 if(result.evidence!=="commit"||result.source!=="source"||result.incomplete)throw Error("complete evidence lost");
});
