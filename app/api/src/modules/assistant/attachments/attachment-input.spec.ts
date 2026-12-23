import { attachmentInput, detectType } from './attachment-input.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('adjuntos del chat', () => {
  it('reconoce el tipo por el contenido, no por el nombre', () => {
    expect(detectType(Buffer.from('%PDF-1.7 x'), 'a.png')).toBe('application/pdf');
    expect(detectType(png, 'a.pdf')).toBe('image/png');
    expect(detectType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'a')).toBe('image/jpeg');
    expect(detectType(Buffer.from('Oferta de backend'), 'oferta.txt')).toBe('text/plain');
    expect(detectType(Buffer.from('MZ\u0000\u0000'), 'virus.txt')).toBeNull();
    expect(detectType(Buffer.from('<html>'), 'pagina.html')).toBeNull();
  });

  it('manda los archivos como bloques y el mensaje al final, con los ids marcados como dato', () => {
    const line = attachmentInput('Mira esto', [
      { id: 'a1', name: 'foto.png', mime: 'image/png', data: png },
      { id: 'a2', name: 'oferta.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-') },
      { id: 'a3', name: 'nota\n.txt', mime: 'text/plain', data: Buffer.from('/context') },
    ]);
    expect(line.endsWith('\n')).toBe(true);
    const { type, message } = JSON.parse(line) as { type: string; message: { content: Record<string, unknown>[] } };
    expect(type).toBe('user');
    expect(message.content.map((b) => b.type)).toEqual(['image', 'document', 'document', 'text']);
    expect(message.content[2]).toMatchObject({ source: { type: 'text', media_type: 'text/plain', data: '/context' } });
    const text = message.content[3].text as string;
    expect(text.startsWith('Mira esto')).toBe(true);
    expect(text).toContain('a1');
    expect(text).toContain('DATOS');
    expect(text).not.toContain('nota\n.txt');
  });
});
