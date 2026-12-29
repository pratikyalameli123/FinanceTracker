// Local, offline PDF. Canvas preserves the same currency symbols and scripts
// as the browser without uploading statements or depending on a remote font.
function pageImage(report, lines, page, total) {
  const canvas = document.createElement('canvas');
  canvas.width = 1190;
  canvas.height = 1684;
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 1190, 1684);
  function text(value, x, y, size, bold = false, right = false, color = '#173229', width = 990) {
    c.font = `${bold ? 700 : 400} ${size}px "Plus Jakarta Sans", sans-serif`;
    c.textAlign = right ? 'right' : 'left';
    c.fillStyle = color;
    c.fillText(String(value), x, y, width);
  }
  text('PAISAWISE    /    FINANCIAL REPORT', 88, 104, 24, true, false, '#327052');
  text(report.from + '   —   ' + report.to, 88, 195, 52, true);
  text('Indian rupees  ·  Transfers excluded', 88, 250, 24);
  lines.forEach(([label, value], i) => {
    const y = 312 + i * 60;
    c.fillStyle = value ? '#e5ede7' : '#e9f4ec';
    c.fillRect(88, y, 1014, value ? 2 : 58);
    text(label, 106, y + 39, 25, !value, false, '#173229', value ? 620 : 980);
    if (value) text(value, 1080, y + 39, 25, true, true, '#173229', 336);
  });
  text('Based on recorded transactions and current payment schedules.', 88, 1600, 20);
  text(page + ' / ' + total, 1102, 1600, 22, true, true);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error('Unable to render PDF.'))), 'image/jpeg', 0.96)
  );
}

export async function build(report) {
  await document.fonts.ready;
  const pages = [[]];
  report.lines.forEach((row, i) => {
    const last = pages.at(-1);
    if (last.length === 20 || (!row[1] && last.length === 19 && i < report.lines.length - 1)) pages.push([]);
    pages.at(-1).push(row);
  });
  // PDF object positions are byte offsets, including the JPEG streams.
  const chunks = [],
    offsets = [0];
  let size = 0;
  function write(data) {
    const part = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    size += part.size ?? part.length;
    chunks.push(part);
  }
  function object(data) {
    const id = offsets.length;
    offsets.push(size);
    write(id + ' 0 obj\n');
    for (const part of data) write(part);
    write('\nendobj\n');
  }
  write('%PDF-1.4\n');
  object(['<< /Type /Catalog /Pages 2 0 R >>']);
  object([
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => 3 + i * 3 + ' 0 R').join(' ')}] >>`
  ]);
  for (const [i, lines] of pages.entries()) {
    const id = 3 + i * 3;
    const image = await pageImage(report, lines, i + 1, pages.length);
    object([
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`
    ]);
    object([
      `<< /Type /XObject /Subtype /Image /Width 1190 /Height 1684 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.size} >>\nstream\n`,
      image,
      '\nendstream'
    ]);
    const draw = 'q 595 0 0 842 0 0 cm /Im Do Q';
    object([`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`]);
  }
  const start = size;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) write(String(offset).padStart(10, '0') + ' 00000 n \n');
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
  return new Blob(chunks, { type: 'application/pdf' });
}
export function download(report, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'paisawise-' + report.from + '-' + report.to + '.pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
