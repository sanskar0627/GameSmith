const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const LINE_BREAKS = /[\r\n\t\u2028\u2029]+/g;

export function cleanText(value: string): string {
  return value.toWellFormed().replace(CONTROL, "");
}

export function cleanLine(value: string): string {
  return cleanText(value).replace(LINE_BREAKS, " ");
}
