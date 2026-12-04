import {assessTellUs} from "./tell-us-assessment.ts";
const mock=(message:unknown,finish_reason="stop"):typeof fetch=>async()=>Response.json({choices:[{message,finish_reason}]});
const valid={category:"bug",summary:"Layout issue",nextAction:"Review component",correction:{path:"src/components/Example.tsx"}};
Deno.test("assessment accepts complete bug response",async()=>{
 const result=await assessTellUs("test-key","report",mock({content:JSON.stringify(valid)}));
 if(result.category!=="bug"||!result.correction)throw Error("Bug response lost");
});
Deno.test("ideas cannot carry corrective changes",async()=>{
 const result=await assessTellUs("test-key","report",mock({content:JSON.stringify({...valid,category:"idea"})}));
 if(result.correction!==undefined)throw Error("Unexpected correction");
});
Deno.test("refusal, truncation and malformed responses fail closed",async()=>{
 for(const transport of [mock({content:JSON.stringify(valid),refusal:"refused"}),mock({content:JSON.stringify(valid)},"length"),mock({content:"x".repeat(12001)}),mock({content:null}),mock({content:"invalid"})]){
 let rejected=false;
 try{await assessTellUs("test-key","report",transport);}catch{rejected=true;}
 if(!rejected)throw Error("Invalid response accepted");
 }
});
