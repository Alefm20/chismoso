import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PdfText {
  /** Texto de cada página, en orden. */
  pages: string[];
  total: number;
}

interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Texto de un PDF reconstruido por posición. `pdf-parse` pega elementos que
// están en líneas distintas cuando no traen salto marcado («…FORCELLEDO» +
// «DESARROLLADOR…» → «FORCELLEDODESARROLLADOR»), y un modelo que lee eso
// inventa palabras. Aquí cada elemento se coloca con su posición: salto de línea
// si cambia la altura, espacio si hay hueco, nada si es continuación.
export async function extractPdfText(data: Buffer | Uint8Array): Promise<PdfText> {
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      let text = '';
      let prev: Placed | null = null;
      for (const item of content.items) {
        if (!('str' in item)) continue;
        if (item.str === '') {
          if (item.hasEOL && !text.endsWith('\n')) text += '\n';
          continue;
        }
        const height = item.height || 8;
        const at: Placed = { x: item.transform[4], y: item.transform[5], width: item.width, height };
        if (prev) {
          const sameLine = Math.abs(at.y - prev.y) < 0.4 * Math.max(height, prev.height);
          if (!sameLine) {
            if (!text.endsWith('\n')) text += '\n';
          } else if (!text.endsWith(' ') && !item.str.startsWith(' ') && at.x - (prev.x + prev.width) > 0.15 * height) {
            text += ' ';
          }
        }
        text += item.str;
        prev = at;
        if (item.hasEOL && !text.endsWith('\n')) text += '\n';
      }
      pages.push(text);
    }
    return { pages, total: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
