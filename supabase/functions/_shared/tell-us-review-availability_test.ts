import {reviewUnavailableReason as reason} from "./tell-us-review-availability.ts";
Deno.test("explains disabled and missing review credentials without exposing token",()=>{
 if(!reason("bug",false,"secret")?.includes("disabled"))throw Error("Missing disabled reason");
 if(!reason("bug",true,null)?.includes("credential unavailable"))throw Error("Missing credential reason");
 if(reason("bug",true,"secret")!==null||reason("idea",false,null)!==null)throw Error("Unexpected reason");
});
