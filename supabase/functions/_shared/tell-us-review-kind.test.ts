import { validateReviewPlan } from "./tell-us-review-plan.ts";
const path = "src/components/Example.tsx";
const source = "Revision " + "a".repeat(40) + "\n" + path + "\n<div>Old label</div>";
Deno.test("unknown correction kind cannot fall back to text", () => {
 for (const kind of ["code", "delete", null, 1, {}]) {
  if (validateReviewPlan({path,before:"Old label",after:"New label",kind},source) !== null) throw Error("Accepted unsupported kind");
 }
});
Deno.test("legacy and explicit text corrections remain supported", () => {
 for (const kind of [undefined,"text"]) {
  if (!validateReviewPlan({path,before:"Old label",after:"New label",kind},source)) throw Error("Rejected supported text correction");
 }
});
