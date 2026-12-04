import {reviewSkipReason} from "./tell-us-review-outcome.ts";
Deno.test("bug review skip reasons are explicit",()=>{
 for(const [enabled,token,plan,expected] of [[false,true,true,"disabled"],[true,false,true,"credential"],[true,true,false,"validated"]] as const){
 if(!reviewSkipReason("bug",enabled,token,plan).includes(expected))throw Error("Missing reason: "+expected);
 }
});
Deno.test("eligible bugs and non-bugs have no skip reason",()=>{
 if(reviewSkipReason("bug",true,true,true)||reviewSkipReason("feature",false,false,false))throw Error("Unexpected reason");
});
