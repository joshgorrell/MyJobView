import { dispatchTellUsReview } from "./tell-us-review-handoff.ts";
Deno.test("dispatch contains only opaque identifier",async()=>{
 const id="12345678-1234-1234-1234-123456789abc";
 await dispatchTellUsReview("test",id,async(url,init)=>{
 if(String(url)!=="https://api.github.com/repos/joshgorrell/MyJobView/dispatches" || init?.method!=="POST") throw Error("Unexpected endpoint");
 const body=JSON.parse(String(init.body));
 if(JSON.stringify(body)!==JSON.stringify({event_type:"tell-us-review-requested",client_payload:{submission_id:id}})) throw Error("Unexpected payload");
 return new Response(null,{status:204});
 });
});
Deno.test("invalid identifier never dispatches",async()=>{
 let rejected=false;try{await dispatchTellUsReview("test","invalid",async()=>{throw Error("transport called")});}catch(e){rejected=String(e).includes("Invalid review handoff");}if(!rejected)throw Error("Expected validation");
});
Deno.test("failed dispatch is not accepted",async()=>{
 let rejected=false;try{await dispatchTellUsReview("test","12345678-1234-1234-1234-123456789abc",async()=>new Response(null,{status:403}));}catch(e){rejected=String(e).includes("403");}if(!rejected)throw Error("Expected rejection");
});