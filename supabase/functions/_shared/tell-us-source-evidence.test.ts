import { sourceEvidence } from "./tell-us-source-evidence.ts";
Deno.test("source selection pins revision and excludes unrelated paths", async()=>{
 const sha="a".repeat(40), tree="b".repeat(40); const calls:string[]=[];
 const result=await sourceEvidence("test","invoice problem",async(url)=>{
 const u=String(url);calls.push(u);
 if(u.endsWith("/commits/main"))return Response.json({sha,commit:{tree:{sha:tree}}});
 if(u.includes("/git/trees/"))return Response.json({tree:[{type:"blob",path:"src/Invoice.tsx",size:100},{type:"blob",path:"src/InvoiceSecret.ts",size:100},{type:"blob",path:"src/Other.ts",size:100}]});
 if(u.endsWith("/contents/src/Invoice.tsx?ref="+sha))return new Response("invoice source");
 throw Error("Unexpected request "+u);
 });
 if(!result.includes("invoice source")||calls.length!==3)throw Error("Unexpected selection");
});
Deno.test("truncated tree fails closed",async()=>{
 let failed=false;try{await sourceEvidence("test","invoice",async(url)=>String(url).endsWith("/commits/main")?Response.json({sha:"a".repeat(40),commit:{tree:{sha:"b".repeat(40)}}}):Response.json({tree:[],truncated:true}));}catch{failed=true;}if(!failed)throw Error("Expected rejection");
});