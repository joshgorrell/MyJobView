import { openReviewFix } from "./tell-us-review-fix.ts";
const id="12345678-1234-1234-1234-123456789abc", rev="a".repeat(40);
Deno.test("creates draft PR from pinned source without merge",async()=>{
 const calls:{url:string;method:string;body:any}[]=[];
 const replies=[[],{object:{sha:rev}},{type:"file",encoding:"base64",size:3,sha:rev,content:btoa("old")},{},{},{number:42}];
 const transport:typeof fetch=async(input,init)=>{
  calls.push({url:String(input),method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):null});
  return Response.json(replies[calls.length-1],{status:[200,200,200,201,200,201][calls.length-1]});
 };
 const result=await openReviewFix("test",id,rev,"src/components/Example.tsx","old","new",transport);
 if(!result.includes("#42")||calls.length!==6||calls[5].body.draft!==true||calls[4].body.branch==="main"||atob(calls[4].body.content)!=="new"||calls.some(c=>c.url.includes("/merge"))) throw Error("Unsafe review flow");
});
Deno.test("rejects privileged path before network",async()=>{
 let called=false;
 try {await openReviewFix("test",id,rev,"src/components/Admin.tsx","old","new",async()=>{called=true;throw Error("network")});} catch(e){if(called||String(e).includes("network"))throw e;return;}
 throw Error("Expected rejection");
});
