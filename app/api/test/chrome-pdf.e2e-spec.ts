import { ChromePdfRenderer } from '../src/modules/profile/resume-generation/chrome-pdf.renderer.js';
import { renderMiDisenoHtml } from '../src/modules/profile/resume-generation/mi-diseno-template.js';
import { extractPdfText } from '../src/modules/profile/pdf-text.js';

describe('Impresión con Chrome (e2e)', () => {
  it('la política de la plantilla impide ejecutar scripts', async () => {
    const pdf = await new ChromePdfRenderer().render(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p id="p">intacto</p><script>document.getElementById('p').textContent='ejecutado'</script>`,
    );
    expect((await extractPdfText(pdf)).pages.join(' ')).toContain('intacto');
  }, 60_000);

  it('Mi diseño: un nombre y un cargo al límite del esquema no se recortan', async () => {
    const long = (end: string, max: number) => `${'Maximiliana '.repeat(20).slice(0, max - end.length - 1).trim()} ${end}`;
    const html = renderMiDisenoHtml({ header: { name: long('FINNOMBRE', 120), title: long('FINCARGO', 160), email: 'ana@ejemplo.test', links: [] }, sections: [] });
    const text = (await extractPdfText(await new ChromePdfRenderer().render(html))).pages.join(' ').toUpperCase();
    expect(text).toContain('FINNOMBRE');
    expect(text).toContain('FINCARGO');
  }, 60_000);
});
