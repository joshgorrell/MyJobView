export function reviewUnavailableReason(category:string, enabled:boolean, token:string|null):string|null {
 if(category!=="bug")return null;
 if(!enabled)return "Corrective PR creation disabled by platform configuration. Admin review required.";
 if(!token)return "Platform GitHub review credential unavailable. Admin review required.";
 return null;
}
