import {visibleReviewPlan} from "./tell-us-visible-plan.ts";
Deno.test("only visible original literal may be corrected",()=>{
 const path="src/components/Example.tsx",head="Revision "+"a".repeat(40)+"\n"+path+"\n",plan={path,before:"Helo",after:"Hello"};
 if(!visibleReviewPlan(plan,head+"<div>Helo</div>"))throw Error("Visible plan rejected");
 if(visibleReviewPlan(plan,head+"x".repeat(5100)+"<div>Helo</div>"))throw Error("Unseen plan accepted");
 if(visibleReviewPlan({path,before:"Helo",after:"Hello"},head+"<div>Helo</div><div>Helo</div>"))throw Error("Ambiguous plan accepted");
});
