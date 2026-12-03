import {tellUsReviewChecks} from "./tell-us-review-checks.ts";
const sha="a".repeat(40);
Deno.test("reports exact revision checks without asserting fix verification",async()=>{
 for(const [status,conclusion,expected] of [["queued",null,"pending"],["completed","failure","unsuccessful"],["completed","success","still unverified"],["completed","skipped","inconclusive"]] as const){
 const result=await tellUsReviewChecks("test",sha,async(input)=>{if(!String(input).includes(sha))throw Error("Wrong revision");return Response.json({total_count:1,check_runs:[{head_sha:sha,status,conclusion}]});});
 if(!result.includes(expected))throw Error(result);
 }
 const incomplete=await tellUsReviewChecks("test",sha,async()=>Response.json({total_count:2,check_runs:[]}));
 if(!incomplete.includes("incomplete"))throw Error(incomplete);
 const empty=await tellUsReviewChecks("test",sha,async()=>Response.json({total_count:0,check_runs:[]}));
 if(!empty.includes("not started"))throw Error(empty);
});
