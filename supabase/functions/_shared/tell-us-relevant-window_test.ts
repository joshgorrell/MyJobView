import {relevantSourceWindow} from "./tell-us-source-evidence.ts";
Deno.test("selects late relevant contiguous evidence",()=>{
 const source="x".repeat(6000)+" technician selection failure "+"y".repeat(3000);
 const result=relevantSourceWindow(source,["technician","selection"]);
 if(result.length!==2200||!result.includes("technician selection failure")||!source.includes(result))throw Error("Incorrect evidence");
});
Deno.test("preserves fallback and short source",()=>{
 const source="x".repeat(3000);
 if(relevantSourceWindow(source,["missing"])!==source.slice(0,2200)||relevantSourceWindow("short",[])!=="short")throw Error("Incorrect fallback");
});
