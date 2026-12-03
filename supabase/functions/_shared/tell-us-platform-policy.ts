export function tellUsPlatformPolicy(read:(name:string)=>string|undefined) {
 const key=read("TELL_US_OPENAI_API_KEY")?.trim();
 const enabled=read("TELL_US_AI_ENABLED")==="true";
 const consent=read("TELL_US_REPORT_AI_ALLOWED")==="true";
 return {aiKey:enabled&&consent&&key?key:null,
 reason:!enabled?"AI disabled. Admin review required.":!consent?"AI report processing not authorized. Admin review required.":!key?"Platform AI credential unavailable. Admin review required.":null,
 reviewToken:enabled&&consent&&key&&read("TELL_US_REVIEW_ENABLED")==="true"?read("TELL_US_GITHUB_REVIEW_TOKEN")?.trim()||null:null};
}
