import { matchesImageSignature } from "./image-signature.ts";
Deno.test("supported image signatures and mismatches", () => {
  const samples: [string, number[]][] = [
    ["image/jpeg",[255,216,255,224]],
    ["image/png",[137,80,78,71,13,10,26,10]],
    ["image/gif",[71,73,70,56,57,97]],
    ["image/webp",[82,73,70,70,0,0,0,0,87,69,66,80]]
  ];
  for (const [type, bytes] of samples) {
    if (!matchesImageSignature(new Uint8Array(bytes), type)) throw Error(type);
    if (matchesImageSignature(new TextEncoder().encode("<html>"), type)) throw Error("HTML accepted");
    if (matchesImageSignature(new Uint8Array(), type)) throw Error("Empty accepted");
    for (const [other] of samples) if (other !== type && matchesImageSignature(new Uint8Array(bytes), other)) throw Error("MIME mismatch accepted");
  }
});
