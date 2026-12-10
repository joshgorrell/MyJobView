import {validateReviewPlan} from "./tell-us-review-plan.ts";
export async function gateTellUsWrite(correction:unknown,source:string,disclosed:string,enabled:()=>Promise<boolean>){
 const plan=validateReviewPlan(correction,source);
 const visible=validateReviewPlan(correction,disclosed);
 if(!plan||!visible||JSON.stringify(plan)!==JSON.stringify(visible))return {plan:null,reason:"Corrective proposal did not match disclosed source evidence."};
 try{if(!await enabled())return {plan:null,reason:"Corrective write disabled or platform authorization unavailable."};}
 catch{return {plan:null,reason:"Corrective write authorization unavailable."};}
 return {plan,reason:null};
}
