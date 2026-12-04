export function matchesImageSignature(bytes: Uint8Array, type: string): boolean {
  const at = (offset: number, signature: number[]) => signature.every((value, index) => bytes[offset + index] === value);
  switch (type) {
    case 'image/jpeg': return bytes.length >= 4 && at(0, [255,216,255]);
    case 'image/png': return at(0, [137,80,78,71,13,10,26,10]);
    case 'image/gif': return at(0, [71,73,70,56,55,97]) || at(0, [71,73,70,56,57,97]);
    case 'image/webp': return at(0, [82,73,70,70]) && at(8, [87,69,66,80]);
    default: return false;
  }
}
