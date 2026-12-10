import {validateReviewPlan} from "./tell-us-review-plan.ts";
const path="src/components/Example.tsx", source="Revision "+"a".repeat(40)+"\n"+path+"\n<button>Savee</button>";
Deno.test("accepts exact literal source correction",()=>{const p=validateReviewPlan({path,before:"Savee",after:"Save"},source);if(p?.before!==">Savee<"||p.after!==">Save<")throw Error("Expected valid correction");});
Deno.test("rejects code, unknown path, ambiguous or missing evidence",()=>{for(const p of [{path,before:"Savee",after:"{run()}"},{path:"src/components/Admin.tsx",before:"Savee",after:"Save"},{path,before:"Missing",after:"Save"}])if(validateReviewPlan(p,source))throw Error("Unsafe correction accepted");if(validateReviewPlan({path,before:"Savee",after:"Save"},source+"\n<button>Savee</button>"))throw Error("Ambiguous correction accepted");});

Deno.test("layout proposals only append an allowed static class",()=>{
 const before='className="flex gap-2"', evidence="Revision "+"a".repeat(40)+"\n"+path+"\n<div "+before+">";
 const p=validateReviewPlan({kind:"layout",path,before,after:"flex-wrap"},evidence);
 if(p?.after!=='className="flex gap-2 flex-wrap"')throw Error("Layout correction rejected");
 for(const after of ["hidden","pointer-events-none","flex-wrap onclick","{evil()}","gap-2"])if(validateReviewPlan({kind:"layout",path,before,after},evidence))throw Error("Unsafe layout accepted");
});

Deno.test("non-submit button correction is exact and bounded",()=>{
 const before='<button className="flex gap-2">', evidence="Revision "+"a".repeat(40)+"\n"+path+"\n<form>"+before+"Cancel</button></form>";
 const plan=validateReviewPlan({kind:"button-type",path,before,after:"button"},evidence);
 if(plan?.after!=='<button type="button" className="flex gap-2">')throw Error("Expected explicit button type");
 for(const bad of [{before,after:"submit"},{before:'<button type="submit">',after:"button"},{before:'<button onClick={run}>',after:"button"}])if(validateReviewPlan({kind:"button-type",path,...bad},evidence))throw Error("Unsafe button change");
 if(validateReviewPlan({kind:"button-type",path,before,after:"button"},evidence+before))throw Error("Ambiguous button");
});
