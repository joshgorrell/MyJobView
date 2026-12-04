import {validateReviewPlan} from "./tell-us-review-plan.ts";
import {redactTellUsReport} from "./tell-us-redaction.ts";
export function visibleReviewPlan(correction:unknown,source:string){
 const visible=validateReviewPlan(correction,redactTellUsReport(source).slice(0,5000));
 const original=validateReviewPlan(correction,source);
 if(!visible||!original||JSON.stringify(visible)!==JSON.stringify(original))return null;
 return original;
}
