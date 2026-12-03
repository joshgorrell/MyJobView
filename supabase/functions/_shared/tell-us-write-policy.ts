export function allowedReviewReplacement(before:string,after:string):boolean{
 const literal=/^>[A-Za-z][A-Za-z0-9 ,.!?'-]{1,100}<$/;
 if(before===after)return false;
 if(literal.test(before)&&literal.test(after))return true;
 if(!/^className="[A-Za-z0-9 :/_.-]{1,180}"$/.test(before))return false;
 return ["min-w-0","w-full","max-w-full","flex-wrap","shrink-0","overflow-x-auto"].some(c=>!before.slice(11,-1).split(" ").includes(c)&&after===before.slice(0,-1)+" "+c+'"');
}
