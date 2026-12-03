export async function reviewStillEnabled(read:()=>PromiseLike<{data?:{ai_enabled?:boolean}|null,error?:unknown}>):Promise<boolean>{
 try{const result=await read();return !result.error&&result.data?.ai_enabled===true;}catch{return false;}
}
