// Only the configured isolated sandbox portal origin is allowed; never include credentials or tokens.
export function sandboxPortalLink(env) {
 try {
 const u=new URL(env('INVOICE_SANDBOX_PORTAL_ORIGIN'));
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;
 return new URL('/portal?tab=invoices',u.origin).href;
 }catch{return null;}
}
export function appendPortalLink(message,env) {
 const link=sandboxPortalLink(env);
 return link?message+'\n\nCustomer portal: '+link:message;
}
export async function drainNotificationQueue(deliver,options,{limit=3,budgetMs=10000,clock=Date.now}={}) {
 const start=clock(),counts={};
 for(let i=0;i<Math.min(5,limit)&&clock()-start<budgetMs;i++){
 const status=await deliver(options);
 counts[status]=(counts[status]??0)+1;
 if(['empty','disabled','review_required'].includes(status))break;
 }
 return counts;
}
