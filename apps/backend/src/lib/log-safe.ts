/**
 * log-safe.ts — LEAD 2026-11-30 (CodeQL js/log-injection). Any value that reached us from a request, a file or the database is
 * passed through logSafe before it is written into a log line: CR and LF are REMOVED (the exact form CodeQL's log-injection
 * sanitizer recognises: a global replace of "\n" / "\r" with ""), the Unicode line / paragraph separators U+2028 / U+2029 too,
 * so a value can never start a forged log line; it is capped so one value cannot flood the log.
 */
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

export function logSafe(value: unknown, max = 500): string {
  const s = value instanceof Error ? value.message : String(value);
  return s
    .replace(/\n/g, "")
    .replace(/\r/g, "")
    .split(LINE_SEPARATOR).join("")
    .split(PARAGRAPH_SEPARATOR).join("")
    .slice(0, max);
}
