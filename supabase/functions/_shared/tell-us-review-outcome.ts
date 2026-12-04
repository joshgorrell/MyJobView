export function reviewSkipReason(category:string,enabled:boolean,hasToken:boolean,hasPlan:boolean):string {
 if(category!=="bug")return "";
 if(!enabled)return "Corrective PR disabled by platform configuration.";
 if(!hasToken)return "Corrective PR unavailable: repository write credential missing.";
 if(!hasPlan)return "No validated corrective plan; admin review required.";
 return "";
}
