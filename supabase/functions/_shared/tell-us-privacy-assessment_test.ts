import {redactTellUsReport} from "./tell-us-redaction.ts";
import {assessTellUs} from "./tell-us-assessment.ts";
Deno.test("redacts quoted and provider credentials",()=>{
 for(const value of ["password: 'two words secret'","github_pat_example_123","ghp_example123","4111 1111 1111 1111"]){
 if(!/^Service Request \[(credential|number)\]$/.test(redactTellUsReport("Service Request "+value)))throw Error("Redaction failed");
 }
});
Deno.test("provider response fails closed and nonbugs cannot carry corrections",async()=>{
 const valid={category:"idea",summary:"Layout",nextAction:"Review",correction:{path:"example"}};
 const mock=(message:unknown,finish_reason="stop"):typeof fetch=>async()=>Response.json({choices:[{message,finish_reason}]});
 if((await assessTellUs("test","report",mock({content:JSON.stringify(valid)}))).correction!==undefined)throw Error("Unexpected correction");
 for(const transport of [mock({content:JSON.stringify(valid),refusal:"refused"}),mock({content:"x".repeat(12001)}),mock({content:null}),mock({content:"invalid"}),mock({content:JSON.stringify(valid)},"length")]){
 let rejected=false;try{await assessTellUs("test","report",transport);}catch{rejected=true;}
 if(!rejected)throw Error("Invalid response accepted");
 }
});
