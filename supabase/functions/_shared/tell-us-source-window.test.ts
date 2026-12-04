import { relevantSourceWindow } from "./tell-us-source-evidence.ts";
Deno.test("late matching source is selected within evidence budget", () => {
 const source = "x".repeat(6000) + " technician selection failure " + "y".repeat(3000);
 const result = relevantSourceWindow(source, ["technician","selection"]);
 if (!result.includes("technician selection failure") || result.length !== 2200 || !source.includes(result)) throw Error("missing contiguous relevant evidence");
});
Deno.test("unmatched source retains initial excerpt", () => {
 const source = "a".repeat(3000) + "b";
 if (relevantSourceWindow(source, ["missing"]) !== source.slice(0,2200)) throw Error("unexpected fallback");
});
Deno.test("short source is preserved", () => {
 if (relevantSourceWindow("short", ["short"]) !== "short") throw Error("short source changed");
});
