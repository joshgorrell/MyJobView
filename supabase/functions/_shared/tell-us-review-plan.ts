export function validateReviewPlan(value: unknown, source: string) {
 if (!value || typeof value !== "object") return null;
 const p=value as Record<string,unknown>;
 const revision=/^Revision ([a-f0-9]{40})\n/.exec(source)?.[1];
 if (!revision || typeof p.path!=="string" || typeof p.before!=="string" || typeof p.after!=="string") return null;
 if (!/^src\/components\/[A-Za-z0-9_/-]+\.tsx$/.test(p.path) || /auth|admin|payment|billing|security|credential|tellus/i.test(p.path)) return null;
 // Initial policy permits only literal UI text corrections, not executable code.
 const literal=/^[A-Za-z][A-Za-z0-9 ,.!?'-]{1,100}$/;
 if (!literal.test(p.before)||!literal.test(p.after)||p.before===p.after) return null;
 const sections=source.split(/\n(?=(?:src\/|supabase\/functions\/)[A-Za-z0-9_./-]+\.tsx?\n)/);
 const section=sections.find(s=>s.startsWith(p.path+"\n"));
 if (!section) return null;
 const before=">"+p.before+"<", after=">"+p.after+"<";
 if(section.split(before).length!==2) return null;
 return {revision,path:p.path,before,after};
}
