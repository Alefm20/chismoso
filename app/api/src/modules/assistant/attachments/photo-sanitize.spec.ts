import { sanitizePhoto } from './photo-sanitize.js';

const seg = (marker: number, payload: Buffer | string) => {
  const body = Buffer.from(payload);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
};
// TIFF con orientación y una descripción que hace de dato privado.
function exif(orientation: number, le = false) {
  const t = Buffer.alloc(8 + 2 + 24 + 4);
  const u16 = (v: number, at: number) => (le ? t.writeUInt16LE(v, at) : t.writeUInt16BE(v, at));
  const u32 = (v: number, at: number) => (le ? t.writeUInt32LE(v, at) : t.writeUInt32BE(v, at));
  t.write(le ? 'II' : 'MM', 0);
  u16(42, 2);
  u32(8, 4);
  u16(2, 8);
  u16(0x010e, 10); u16(2, 12); u32(4, 14); t.write('GPS', 18);
  u16(0x0112, 22); u16(3, 24); u32(1, 26); u16(orientation, 30);
  return Buffer.concat([Buffer.from('Exif\0\0'), t]);
}
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const JFIF = seg(0xe0, Buffer.from('JFIF\0\x01\x02\0\0\x01\0\x01\0\0', 'latin1'));
const SOF = seg(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
const SOS = seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0]));
const SCAN = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]);
const jpeg = (...meta: Buffer[]) => Buffer.concat([SOI, JFIF, ...meta, SOF, SOS, SCAN, EOI]);

const chunk = (type: string, data: Buffer | string = '') => {
  const body = Buffer.from(data);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, Buffer.from(type), body, Buffer.alloc(4)]);
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (...meta: Buffer[]) => Buffer.concat([SIGNATURE, chunk('IHDR', Buffer.alloc(13)), ...meta, chunk('IDAT', 'datos'), chunk('IEND')]);

describe('sanitizePhoto', () => {
  it('JPEG: quita EXIF, XMP, comentarios, IPTC y lo que siga al final', () => {
    const dirty = Buffer.concat([
      jpeg(seg(0xe1, exif(1)), seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0GPS'), seg(0xed, 'GPS iptc'), seg(0xfe, 'GPS nota'), seg(0xe2, 'MPF\0GPS')),
      Buffer.from('GPS al final'),
    ]);
    expect(sanitizePhoto(dirty)).toEqual({ mime: 'image/jpeg', data: jpeg() });
  });

  it('JPEG: conserva solo la orientación cuando no es 1, y el perfil de color', () => {
    const icc = seg(0xe2, 'ICC_PROFILE\0\x01\x01perfil');
    for (const le of [false, true]) {
      const { data } = sanitizePhoto(jpeg(seg(0xe1, exif(6, le)), icc));
      expect(data.includes('GPS')).toBe(false);
      expect(data.includes(icc)).toBe(true);
      const app1 = data.subarray(data.indexOf('Exif') - 4);
      expect(app1.readUInt16BE(2)).toBe(34);
      expect(app1.readUInt16BE(18)).toBe(1); // una sola etiqueta
      expect(app1.readUInt16BE(20)).toBe(0x0112);
      expect(app1.readUInt16BE(28)).toBe(6);
      expect(sanitizePhoto(data).data).toEqual(data);
    }
  });

  it('PNG: quita texto, fecha y EXIF, y conserva solo la orientación', () => {
    const dirty = png(chunk('tEXt', 'GPS'), chunk('iTXt', 'XMP GPS'), chunk('zTXt', 'GPS'), chunk('tIME', 'GPS'), chunk('eXIf', exif(1).subarray(6)));
    expect(sanitizePhoto(Buffer.concat([dirty, Buffer.from('GPS')]))).toEqual({ mime: 'image/png', data: png() });
    const rotated = sanitizePhoto(png(chunk('eXIf', exif(8).subarray(6)))).data;
    expect(rotated.includes('eXIf')).toBe(true);
    expect(rotated.includes('GPS')).toBe(false);
  });

  it('rechaza lo truncado o que solo tiene la firma', () => {
    const bad = [
      SIGNATURE,
      png().subarray(0, -6),
      Buffer.concat([SIGNATURE, chunk('IHDR', Buffer.alloc(13)), chunk('IEND')]),
      Buffer.from([0xff, 0xd8, 0xff]),
      Buffer.concat([SOI, EOI]),
      jpeg().subarray(0, -2),
      Buffer.concat([SOI, JFIF.subarray(0, 8), EOI]),
      Buffer.from('GIF89a'),
    ];
    for (const file of bad) expect(() => sanitizePhoto(file)).toThrow('JPEG or PNG');
  });
});
