// PDFs mínimos y válidos para tests: cada página es un content stream crudo
// (Helvetica como /F1). Sin dependencias: el objetivo es probar la extracción
// de texto, no la tipografía.
export function buildPdf(pageStreams: string[]): Buffer {
  const n = pageStreams.length;
  // Objetos: 1 catálogo, 2 páginas, 3 fuente, luego (página, contenido) por página.
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageStreams.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pageStreams.forEach((content, i) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

const esc = (s: string) => s.replace(/[()\\]/g, '');

/** Una línea por `\n` (pdf.js descarta el texto que queda fuera de la página). */
export function pdfWithText(text: string): Buffer {
  const lines = text ? esc(text).split('\n') : [];
  const content = lines.length ? `BT /F1 8 Tf 12 TL 40 800 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET` : '';
  return buildPdf([content]);
}
