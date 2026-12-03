import {reviewStillEnabled} from "./tell-us-review-control.ts";
Deno.test("review control fails closed",async()=>{
 for(const result of [{data:null},{data:{ai_enabled:false}},{data:{ai_enabled:true},error:"failed"},{}]){
 if(await reviewStillEnabled(async()=>result))throw Error("Unexpected permission");
 }
 if(await reviewStillEnabled(async()=>{throw Error("offline")}))throw Error("Offline permission");
 if(!await reviewStillEnabled(async()=>({data:{ai_enabled:true}})))throw Error("Enabled rejected");
});
