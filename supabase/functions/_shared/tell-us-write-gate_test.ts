import {gateTellUsWrite} from "./tell-us-write-gate.ts";
Deno.test("requires matching disclosed evidence and fresh authorization",async()=>{
 const path="src/components/Example.tsx",source="Revision "+"a".repeat(40)+"\n"+path+"\n<div>Old label</div>",correction={path,before:"Old label",after:"New label"};
 if(!(await gateTellUsWrite(correction,source,source,async()=>true)).plan)throw Error("Valid plan blocked");
 if((await gateTellUsWrite(correction,source,source,async()=>false)).plan)throw Error("Disabled write allowed");
 if((await gateTellUsWrite(correction,source,source,async()=>{throw Error("offline")})).plan)throw Error("Unavailable control allowed");
 if((await gateTellUsWrite(correction,source,source.replace("Old label","[redacted]"),async()=>true)).plan)throw Error("Undisclosed source allowed");
});
