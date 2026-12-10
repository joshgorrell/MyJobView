export function validateReviewPlan(value: unknown, source: string) {
 if (!value || typeof value !== "object") return null;
 const p=value as Record<string,unknown>;
 const revision=/^Revision ([a-f0-9]{40})\n/.exec(source)?.[1];
 if (!revision || typeof p.path!=="string" || typeof p.before!=="string" || typeof p.after!=="string") return null;
 if (!/^src\/components\/[A-Za-z0-9_/-]+\.tsx$/.test(p.path) || /auth|admin|payment|billing|security|credential|tellus/i.test(p.path)) return null;
 // Initial policy permits only literal UI text corrections, not executable code.
 const literal=/^[A-Za-z][A-Za-z0-9 ,.!?'-]{1,100}$/;
 if (p.before===p.after) return null;
 // Unknown correction kinds must not silently fall back to text edits.
 if (p.kind !== undefined && p.kind !== "text" && p.kind !== "layout" && p.kind !== "button-type") return null;
 const layout = p.kind==="layout";
 const button = p.kind==="button-type";
 const allowedClass=/^(?:min-w-0|w-full|max-w-full|flex-wrap|shrink-0|overflow-x-auto)$/;
 if (button ? !(p.after==="button" && /^<button className="[A-Za-z0-9 :/_.-]{1,180}">$/.test(p.before)) : layout ? !(allowedClass.test(p.after) && /^className="[A-Za-z0-9 :/_.-]{1,180}"$/.test(p.before) && !p.before.slice(11,-1).split(" ").includes(p.after)) : (!literal.test(p.before)||!literal.test(p.after))) return null;
 const sections=source.split(/\n(?=(?:src\/|supabase\/functions\/)[A-Za-z0-9_./-]+\.tsx?\n)/);
 const section=sections.find(s=>s.startsWith(p.path+"\n"));
 if (!section) return null;
 const before=button?p.before:layout?p.before:">"+p.before+"<", after=button?p.before.replace("<button ","<button type=\"button\" "):layout?p.before.slice(0,-1)+" "+p.after+'"':">"+p.after+"<";
 if(section.split(before).length!==2) return null;
 return {revision,path:p.path,before,after};
}
