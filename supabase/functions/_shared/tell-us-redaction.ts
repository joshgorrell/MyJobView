// Minimize report content before external assessment. This is not a guarantee of anonymity.
export function redactTellUsReport(input: string): string {
  return input
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|AKIA[A-Z0-9]{16})\b/g, "[credential]")
    .replace(/\b(?:password|api[_ -]?key|token|secret)\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*')/gi, "[credential]")
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, "[number]")
    .replace(/https?:\/\/[^\s]+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(?:Bearer\s+|sk-[\w-]*|eyJ)[\w.\-]+/gi, "[credential]")
    .replace(/\b(?:password|api[_ -]?key|token|secret)\s*[:=]\s*[^\s,;]+/gi, "[credential]")
    .replace(/\b(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]?\d{3}[-. ]?\d{4}\b/g, "[phone]")
    .replace(/\b\d{12,19}\b/g, "[number]")
    .slice(0, 10000);
}
