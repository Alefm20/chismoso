import { buildMimeMessage, encodeHeaderWord } from './mime.js';

describe('buildMimeMessage (RFC 2822, UTF-8)', () => {
  it('encodes a non-ASCII subject as an RFC 2047 encoded-word', () => {
    expect(encodeHeaderWord('Interés en la vacante')).toBe(
      `=?UTF-8?B?${Buffer.from('Interés en la vacante', 'utf8').toString('base64')}?=`,
    );
    expect(encodeHeaderWord('Plain subject')).toBe('Plain subject');
  });

  it('builds headers and a base64 UTF-8 body with CRLF line endings', () => {
    const raw = buildMimeMessage({
      from: 'me@gmail.com',
      to: 'hiring@initech.example',
      subject: 'Interés',
      body: 'Hola, ¿qué tal?\nSaludos',
    });
    const [head, body] = raw.split('\r\n\r\n');
    expect(head).toContain('From: me@gmail.com');
    expect(head).toContain('To: hiring@initech.example');
    expect(head).toContain(
      `Subject: =?UTF-8?B?${Buffer.from('Interés').toString('base64')}?=`,
    );
    expect(head).toContain('MIME-Version: 1.0');
    expect(head).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(head).toContain('Content-Transfer-Encoding: base64');
    expect(
      Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'),
    ).toBe('Hola, ¿qué tal?\r\nSaludos');
  });

  it('rejects header injection through CR/LF in addresses or subject', () => {
    expect(() =>
      buildMimeMessage({
        from: 'a@b.c',
        to: 'x@y.z\r\nBcc: evil@x.y',
        subject: 's',
        body: 'b',
      }),
    ).toThrow(/header/);
  });

  it.each([
    'a@b.c, d@e.f',
    'a@b.c; d@e.f',
    '<a@b.c> <d@e.f>',
    'Name <a@b.c>',
    'not-an-email',
    '',
  ])('rejects a To that is not exactly one address: %j', (to) => {
    expect(() =>
      buildMimeMessage({ from: 'me@gmail.com', to, subject: 's', body: 'b' }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RECIPIENT' }));
  });

  it('incluye la cabecera Message-ID propia (RFC 5322) y rechaza CR/LF en ella', () => {
    const base = { from: 'me@gmail.com', to: 'hiring@initech.example', subject: 'Hola', body: 'x' };
    const raw = buildMimeMessage({ ...base, messageId: 'abc-123@findwork.local' });
    expect(raw.split('\r\n\r\n')[0]).toContain('Message-ID: <abc-123@findwork.local>');
    expect(() => buildMimeMessage({ ...base, messageId: 'a\r\nBcc: x@y.z' })).toThrow();
    expect(buildMimeMessage(base)).not.toContain('Message-ID');
  });
});

describe('buildMimeMessage multipart (html y adjuntos opcionales)', () => {
  const base = {
    from: 'me@gmail.com',
    to: 'hiring@initech.example',
    subject: 'Interés',
    body: 'Hola, ¿qué tal?\nSaludos',
    messageId: 'abc@findwork.local',
  };

  it('sin html ni adjuntos la salida es byte a byte la de siempre', () => {
    const expected = [
      'From: me@gmail.com',
      'To: hiring@initech.example',
      'Message-ID: <abc@findwork.local>',
      `Subject: =?UTF-8?B?${Buffer.from('Interés').toString('base64')}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('Hola, ¿qué tal?\r\nSaludos', 'utf8').toString('base64'),
    ].join('\r\n');
    expect(buildMimeMessage(base)).toBe(expected);
    expect(buildMimeMessage({ ...base, html: undefined, attachments: [] })).toBe(expected);
  });

  it('con html es multipart/alternative con text/plain y text/html en base64 UTF-8', () => {
    const raw = buildMimeMessage({ ...base, html: '<p>Hola ¿qué?</p>' });
    const boundary = /Content-Type: multipart\/alternative; boundary="([^"]+)"/.exec(raw)?.[1];
    expect(boundary).toBeTruthy();
    const parts = raw.split(`--${boundary}`).slice(1, -1);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(parts[1]).toContain('Content-Type: text/html; charset="UTF-8"');
    const dec = (p: string) =>
      Buffer.from(p.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8');
    expect(dec(parts[0])).toBe('Hola, ¿qué tal?\r\nSaludos');
    expect(dec(parts[1])).toBe('<p>Hola ¿qué?</p>');
    expect(raw.endsWith(`--${boundary}--`)).toBe(true);
  });

  it('con adjuntos es multipart/mixed y el adjunto decodifica a los mismos bytes', () => {
    const content = Buffer.from([0, 1, 2, 250, 251, 252, 37, 80, 68, 70]);
    const raw = buildMimeMessage({
      ...base,
      html: '<p>x</p>',
      attachments: [{ filename: 'CV_Ana.pdf', contentType: 'application/pdf', content }],
    });
    const mixed = /Content-Type: multipart\/mixed; boundary="([^"]+)"/.exec(raw)?.[1] as string;
    expect(mixed).toBeTruthy();
    expect(raw).toContain('Content-Type: multipart/alternative; boundary=');
    const att = raw.split(`--${mixed}`).slice(1, -1).pop() as string;
    expect(att).toContain('Content-Type: application/pdf; name="CV_Ana.pdf"');
    expect(att).toContain('Content-Disposition: attachment; filename="CV_Ana.pdf"');
    expect(att).toContain('Content-Transfer-Encoding: base64');
    const b64 = att.split('\r\n\r\n')[1].replace(/\r\n/g, '');
    expect(Buffer.from(b64, 'base64').equals(content)).toBe(true);
  });

  it('solo adjuntos (sin html) envuelve el text/plain en multipart/mixed', () => {
    const raw = buildMimeMessage({
      ...base,
      attachments: [{ filename: 'a.pdf', contentType: 'application/pdf', content: Buffer.from('x') }],
    });
    expect(raw).toContain('multipart/mixed');
    expect(raw).not.toContain('multipart/alternative');
    expect(raw).toContain('Content-Type: text/plain; charset="UTF-8"');
  });

  it('nombres no ASCII usan solo RFC 2231 (filename* y name*)', () => {
    const raw = buildMimeMessage({
      ...base,
      attachments: [
        { filename: 'CV_José_Ñandú.pdf', contentType: 'application/pdf', content: Buffer.from('x') },
      ],
    });
    expect(raw).toContain("filename*=UTF-8''CV_Jos%C3%A9_%C3%91and%C3%BA.pdf");
    expect(raw).not.toMatch(/filename="=\?/);
    expect(raw).toContain("name*=UTF-8''CV_Jos%C3%A9_%C3%91and%C3%BA.pdf");
  });

  it('rechaza nombres o tipos con CR/LF o comillas (inyección de cabeceras)', () => {
    const mk = (filename: string, contentType = 'application/pdf') =>
      buildMimeMessage({ ...base, attachments: [{ filename, contentType, content: Buffer.from('x') }] });
    expect(() => mk('a.pdf\r\nBcc: x@y.z')).toThrow(/header/);
    expect(() => mk('a".pdf')).toThrow(/filename/);
    expect(() => mk('a.pdf', 'application/pdf\r\nX: y')).toThrow(/header/);
    expect(() => mk('a.pdf', 'no es un tipo')).toThrow(/Content-Type/);
  });

  it('los boundaries son aleatorios y no aparecen en el contenido', () => {
    const a = buildMimeMessage({ ...base, html: '<p>x</p>' });
    const b = buildMimeMessage({ ...base, html: '<p>x</p>' });
    const get = (r: string) => /boundary="([^"]+)"/.exec(r)?.[1];
    expect(get(a)).not.toBe(get(b));
    const hostile = buildMimeMessage({ ...base, html: '<p>x</p>' });
    expect(hostile.split(`--${get(hostile)}`).length).toBe(4);
  });

  it('un filename no ASCII largo se pliega: ninguna línea pasa de 78 (RFC 2231 con continuaciones)', () => {
    const filename = `CV_${'Ñandú-Ibérica '.repeat(8)}.pdf`.replace(/ /g, '_');
    const raw = buildMimeMessage({
      ...base,
      attachments: [{ filename, contentType: 'application/pdf', content: Buffer.from('x') }],
    });
    const headerBlock = raw.split('\r\n\r\n').find((b) => b.includes('Content-Disposition')) as string;
    for (const line of headerBlock.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
    expect(headerBlock).not.toContain('=?UTF-8?B?');
    // El nombre se reconstruye con las continuaciones RFC 2231.
    const parts = [...headerBlock.matchAll(/filename\*(\d+)\*(?:=|\s*=)(?:UTF-8'')?([^;\r\n]*)/g)].map((m) => m[2]);
    expect(decodeURIComponent(parts.join(''))).toBe(filename);
  });
});
