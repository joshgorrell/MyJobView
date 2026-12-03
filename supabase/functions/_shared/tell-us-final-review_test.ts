import {finalReviewSnapshot} from "./tell-us-final-review.ts";
Deno.test("refreshes only deterministic report branch",async()=>{
 const id="12345678-1234-1234-1234-123456789abc",sha="a".repeat(40);
 let calls=0;
 const result=await finalReviewSnapshot("test",id,async(input)=>{
 calls++;
 if(calls===1)return Response.json([{number:1,head:{ref:"other",sha},base:{ref:"main"}},{number:42,state:"open",head:{ref:"tell-us-review/"+id,sha},base:{ref:"main"}}]);
 if(!String(input).includes(sha))throw Error("Wrong revision");
 return Response.json({total_count:1,check_runs:[{head_sha:sha,status:"completed",conclusion:"success"}]});
 });
 if(calls!==2||!result.includes("#42")||!result.includes("still unverified"))throw Error(result);
});
