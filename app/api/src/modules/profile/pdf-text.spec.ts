import { buildPdf, pdfWithText } from '../../../test/helpers/minimal-pdf.js';
import { extractPdfText } from './pdf-text.js';

const stream = (ops: string) => `BT /F1 12 Tf ${ops} ET`;

describe('extractPdfText', () => {
  it('separa en líneas lo que está a distinta altura (el fallo de «FORCELLEDODESARROLLADOR»)', async () => {
    // Dos elementos sin salto de línea explícito, 25 puntos más abajo el segundo.
    const pdf = buildPdf([stream('40 780 Td (ALEJANDRO FORCELLEDO) Tj 0 -25 Td (DESARROLLADOR FULL STACK) Tj')]);
    const { pages } = await extractPdfText(pdf);
    expect(pages[0]).toBe('ALEJANDRO FORCELLEDO\nDESARROLLADOR FULL STACK');
    expect(pages[0]).not.toContain('FORCELLEDODESARROLLADOR');
  });

  it('pone espacio si hay hueco en la misma línea y nada si es continuación', async () => {
    const gap = await extractPdfText(buildPdf([stream('40 780 Td (Hola) Tj 80 0 Td (mundo) Tj')]));
    expect(gap.pages[0]).toBe('Hola mundo');
    const joined = await extractPdfText(buildPdf([stream('40 780 Td (Hel) Tj (lo) Tj')]));
    expect(joined.pages[0]).toBe('Hello');
  });

  it('devuelve una cadena por página y el total', async () => {
    const pdf = buildPdf([stream('40 780 Td (Uno) Tj'), stream('40 780 Td (Dos) Tj')]);
    const { pages, total } = await extractPdfText(pdf);
    expect(total).toBe(2);
    expect(pages).toEqual(['Uno', 'Dos']);
  });

  it('una página sin texto da cadena vacía', async () => {
    const { pages } = await extractPdfText(pdfWithText(''));
    expect(pages).toEqual(['']);
  });

  it('un PDF corrupto rechaza (el llamador lo explica)', async () => {
    await expect(extractPdfText(Buffer.from('%PDF-1.4 esto no es un pdf'))).rejects.toThrow();
  });
});
