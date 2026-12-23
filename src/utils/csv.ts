/** Text that a spreadsheet would run as a formula gets a leading apostrophe; numbers stay numbers. */
const cell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const s = /^[=+\-@\t\r]/.test(String(v)) && !/^[+-]?\d[\d.,]*%?$/.test(String(v)) ? "'" + v : String(v); // "-12%" is a number too
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Save rows as a CSV file (UTF-8 with BOM, so Excel shows accents). */
export function downloadCsvRows(name: string, header: string[], rows: unknown[][]) {
  const text = '\uFEFF' + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
