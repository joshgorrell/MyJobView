import {tellUsSourceWindow} from "./tell-us-source-window.ts";
Deno.test("finds relevant code beyond file header",()=>{
 const source="import x;\n".repeat(500)+"function serviceRequest(){ return technicianSelection; }"+"\n// filler".repeat(500);
 const excerpt=tellUsSourceWindow(source,["service","technician","selection"]);
 if(!excerpt.includes("function serviceRequest")||!excerpt.includes("technicianSelection")||excerpt.length>2200)throw Error("Relevant code missing");
});
Deno.test("no matches retains bounded header",()=>{
 const source="x".repeat(5000);
 if(tellUsSourceWindow(source,["unknown"])!==source.slice(0,2200)||tellUsSourceWindow("short",[])!=="short")throw Error("Fallback mismatch");
});
