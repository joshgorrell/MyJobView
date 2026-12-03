import {tellUsPlatformPolicy} from "./tell-us-platform-policy.ts";
Deno.test("AI and review disabled unless all platform gates satisfied",()=>{
 const env:Record<string,string>={TELL_US_AI_ENABLED:"true",TELL_US_REPORT_AI_ALLOWED:"true",TELL_US_OPENAI_API_KEY:"key",TELL_US_REVIEW_ENABLED:"true",TELL_US_GITHUB_REVIEW_TOKEN:"write"};
 for(const name of ["TELL_US_AI_ENABLED","TELL_US_REPORT_AI_ALLOWED","TELL_US_OPENAI_API_KEY"]){
 const p=tellUsPlatformPolicy(k=>k===name?undefined:env[k]);if(p.aiKey||p.reviewToken||!p.reason)throw Error("Gate failed");
 }
 const p=tellUsPlatformPolicy(k=>env[k]);if(p.aiKey!=="key"||p.reviewToken!=="write"||p.reason)throw Error("Enabled policy failed");
 const q=tellUsPlatformPolicy(k=>k==="TELL_US_REVIEW_ENABLED"?undefined:env[k]);if(!q.aiKey||q.reviewToken)throw Error("Review opt-in failed");
});
