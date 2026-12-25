const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const LINE_BREAKS = /[\r\n\t\u2028\u2029]+/g;

export function cleanText(value: string): string {
  return value.toWellFormed().replace(CONTROL, "");
}

export function cleanLine(value: string): string {
  return cleanText(value).replace(LINE_BREAKS, " ");
}

export function clipAt(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export function clipWords(value: string, max: number): string {
  const line = cleanLine(value).replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = clipAt(line, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "");
}
