/** Shared boundaries for advisory lint and the real KaTeX parse check. */
export const mathSpanPattern = /(?<![\\$])\$@((?:(?!\$@)[^$])+)\$(?![$@])/g;

export function withoutCode(text: string): string {
  return text.replace(/```[\s\S]*?```|<code\b[^>]*>[\s\S]*?<\/code>|`[^`]*`/gi, "");
}
