import {deliverTellUsOutcome} from "./tell-us-outcome-email.ts";
const row={id:"notification",event_key:"outcome",recipient:"MJV@ksav.com",submission_id:"report"};
const report={id:"report",feedback_type:"bug",created_at:"2026-12-03",message:"Original report",outcome_text:"AI disabled",attachments:[{filename:"test.txt",content:"dGVzdA==",contentType:"text/plain"}]};
Deno.test("provider failure and retry preserve identical payload and key",async()=>{
 const calls:RequestInit[]=[];
 const send=async(init:RequestInit)=>{calls.push(init);return new Response(null,{status:calls.length===1?503:200});};
 if(await deliverTellUsOutcome(row,report,"test@example.com",send))throw Error("Failure accepted");
 if(!await deliverTellUsOutcome(row,report,"test@example.com",send))throw Error("Success rejected");
 const body=JSON.parse(String(calls[0].body));
 if(calls[0].body!==calls[1].body||new Headers(calls[0].headers).get("Idempotency-Key")!=="tell-us-notification"||new Headers(calls[1].headers).get("Idempotency-Key")!=="tell-us-notification")throw Error("Retry changed");
 if(JSON.stringify(body.to)!=='["MJV@ksav.com"]'||!body.text.includes(report.message)||!body.text.includes(report.outcome_text)||body.attachments[0].content!=="dGVzdA=="||body.attachments[0].content_type!=="text/plain")throw Error("Payload mismatch");
});
Deno.test("rejects receipt, wrong recipient, mismatched report and unapproved sender",async()=>{
 let calls=0;const send=async()=>{calls++;return new Response(null);};
 for(const [r,p,s] of [[{...row,event_key:"receipt"},report,"test@example.com"],[{...row,recipient:"other@example.com"},report,"test@example.com"],[row,{...report,id:"other"},"test@example.com"],[row,report,"test@resend.dev"]] as const){
 let rejected=false;try{await deliverTellUsOutcome(r,p,s,send);}catch{rejected=true;}if(!rejected)throw Error("Invalid delivery accepted");
 }if(calls)throw Error("Unexpected provider call");
});
