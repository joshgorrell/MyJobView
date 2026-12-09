/** Use handset identifiers so rotating a phone or resizing a tablet cannot switch navigation. */
export function isPhoneDevice(userAgent: string): boolean {
  return !/iPad|Tablet/i.test(userAgent) && /iPhone|iPod|Windows Phone|Android.*Mobile/i.test(userAgent);
}
