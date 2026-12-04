import {redactTellUsReport} from "./tell-us-redaction.ts";
Deno.test("redacts quoted secrets and standalone provider tokens",()=>{
 const values=["password: 'two words secret'","github_pat_example_123","ghp_example123","4111 1111 1111 1111"];
 for(const value of values){const result=redactTellUsReport("Service Request "+value);if(!/^Service Request \[(credential|number)\]$/.test(result))throw Error("Redaction failed");}
});
Deno.test("retains useful diagnostic text",()=>{const s="Service Request technician selection fails";if(redactTellUsReport(s)!==s)throw Error("Diagnostic lost");});
