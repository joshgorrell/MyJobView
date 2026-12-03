type Attachment={filename:string;content:string;contentType:string};
type Report={id:string;feedback_type:string;created_at:string;message:string;outcome_text:string;attachments?:Attachment[]};
export async function deliverTellUsOutcome(row:{id:string;event_key:string;recipient:string;submission_id:string},report:Report,sender:string,send:(init:RequestInit)=>Promise<Response>):Promise<boolean>{
 if(row.event_key!=="outcome"||row.recipient!=="MJV@ksav.com"||row.submission_id!==report.id||!report.outcome_text)throw Error("Invalid outcome");
 if(!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(sender)||/@resend\.dev$/i.test(sender))throw Error("Invalid sender");
 const response=await send({headers:{"Idempotency-Key":`tell-us-${row.id}`},signal:AbortSignal.timeout(15000),body:JSON.stringify({
 from:`MyJobView <${sender}>`,to:["MJV@ksav.com"],
 attachments:(report.attachments??[]).map(a=>({filename:a.filename,content:a.content,content_type:a.contentType})),
 subject:`[MJV Tell Us] Outcome ${report.id}`,
 text:`Report: ${report.id}\nType: ${report.feedback_type}\nReceived: ${report.created_at}\nOutcome: ${report.outcome_text}\n\nOriginal report:\n${report.message}`
 })});
 const ok=response.ok;
 await response.body?.cancel().catch(()=>{});
 return ok;
}
