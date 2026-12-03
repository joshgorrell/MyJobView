import {allowedReviewReplacement} from "./tell-us-write-policy.ts";
import {openReviewFix} from "./tell-us-review-fix.ts";
Deno.test("write boundary rejects executable changes before network",async()=>{
 let calls=0;
 try{await openReviewFix("test","a".repeat(36),"b".repeat(40),"src/components/Test.tsx","return false","return true",async()=>{calls++;throw Error("network");});throw Error("accepted");}catch(e){if(String(e).includes("accepted")||calls)throw e;}
});
Deno.test("only approved literal and additive class replacements",()=>{
 if(!allowedReviewReplacement(">Old text<",">New text<")||!allowedReviewReplacement('className="flex"','className="flex flex-wrap"'))throw Error("Allowed correction rejected");
 for(const after of ['className="hidden"','className="flex hidden"','className="flex flex-wrap" onClick={evil}'])if(allowedReviewReplacement('className="flex"',after))throw Error("Unsafe replacement accepted");
});
