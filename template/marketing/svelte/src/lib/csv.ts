// CSV for a spreadsheet. A cell a spreadsheet would run as a formula (it starts with =, +, -, @, a tab or a carriage return) gets a leading ', and a cell with a
// comma, a quote or a line break is quoted with its quotes doubled. Rows end with CRLF (RFC 4180).
export const csvCell = (v: string): string => {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export const csvOf = (rows: readonly (readonly string[])[]): string => rows.map((r) => r.map(csvCell).join(",") + "\r\n").join("");
