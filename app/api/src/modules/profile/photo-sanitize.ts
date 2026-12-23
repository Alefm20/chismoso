import { crc32 } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';
import type { Photo } from './resume-generation/mi-diseno-template.js';

// La foto va dentro del CV que se envía a terceros: se guarda sin metadatos
// (EXIF, XMP, textos, GPS). Solo sobrevive la orientación, para que no se vea
// girada. El tipo lo dice el contenido, y la estructura tiene que estar entera.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'bKGD', 'pHYs']);
const EXIF_HEADER = Buffer.from('Exif\0\0');

const invalid = () => new BadRequestException('the photo must be a complete JPEG or PNG image');

export function sanitizePhoto(data: Buffer): Photo {
  if (data.subarray(0, 8).equals(PNG_SIGNATURE)) return { mime: 'image/png', data: cleanPng(data) };
  if (data[0] === 0xff && data[1] === 0xd8) return { mime: 'image/jpeg', data: cleanJpeg(data) };
  throw invalid();
}

/** Orientación (2..8) de un bloque TIFF de EXIF; 1 o ilegible → undefined. */
function orientationOf(tiff: Buffer): number | undefined {
  const order = tiff.toString('latin1', 0, 2);
  if (tiff.length < 8 || (order !== 'II' && order !== 'MM')) return;
  const u16 = (at: number) => (order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = order === 'II' ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return;
  for (let i = 0, at = ifd + 2; i < u16(ifd) && at + 12 <= tiff.length; i++, at += 12) {
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    return value >= 2 && value <= 8 ? value : undefined;
  }
}

// TIFF mínimo: una sola entrada (Orientation, SHORT).
function orientationTiff(value: number) {
  const tiff = Buffer.from('4d4d002a000000080001011200030000000100000000' + '00000000', 'hex');
  tiff.writeUInt16BE(value, 18);
  return tiff;
}

function jpegSegment(marker: number, payload: Buffer) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** Lo que se conserva de un segmento: nada si es metadato. */
function keptSegment(marker: number, segment: Buffer): Buffer | undefined {
  const starts = (id: string) => segment.toString('latin1', 4, 4 + id.length) === id;
  // JFIF sin su miniatura.
  if (marker === 0xe0) return starts('JFIF\0') && segment.length >= 18 ? jpegSegment(0xe0, Buffer.concat([segment.subarray(4, 16), Buffer.alloc(2)])) : undefined;
  // Perfil de color y transformación de Adobe: sin ellos cambian los colores.
  if (marker === 0xe2) return starts('ICC_PROFILE\0') ? segment : undefined;
  if (marker === 0xee) return starts('Adobe') ? segment : undefined;
  return (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe ? undefined : segment;
}

function cleanJpeg(data: Buffer): Buffer {
  const parts: Buffer[] = [];
  let orientation: number | undefined;
  let frame = false;
  let scan = false;
  let at = 2;
  for (;;) {
    if (data[at] !== 0xff) throw invalid();
    while (data[at + 1] === 0xff) at++;
    const marker = data[at + 1];
    if (marker === 0xd9) break;
    if (marker === undefined || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8) || at + 4 > data.length) throw invalid();
    const end = at + 2 + data.readUInt16BE(at + 2);
    if (end < at + 4 || end > data.length) throw invalid();
    const segment = data.subarray(at, end);
    if (marker === 0xe1 && segment.subarray(4, 10).equals(EXIF_HEADER)) orientation ??= orientationOf(segment.subarray(10));
    const kept = keptSegment(marker, segment);
    if (kept) parts.push(kept);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) frame = true;
    at = end;
    if (marker !== 0xda) continue;
    // Datos comprimidos: hasta el siguiente marcador que no sea relleno ni reinicio.
    while (at + 1 < data.length && !(data[at] === 0xff && data[at + 1] !== 0 && !(data[at + 1] >= 0xd0 && data[at + 1] <= 0xd7))) at++;
    if (at === end) throw invalid();
    parts.push(data.subarray(end, at));
    scan = true;
  }
  if (!frame || !scan) throw invalid();
  if (orientation) {
    // Detrás de JFIF, que debe ir primero. Lo que siga a EOI se descarta.
    parts.splice(parts[0]?.[1] === 0xe0 ? 1 : 0, 0, jpegSegment(0xe1, Buffer.concat([EXIF_HEADER, orientationTiff(orientation)])));
  }
  return Buffer.concat([data.subarray(0, 2), ...parts, Buffer.from([0xff, 0xd9])]);
}

function pngChunk(type: string, body: Buffer) {
  const typed = Buffer.concat([Buffer.from(type), body]);
  const length = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

function cleanPng(data: Buffer): Buffer {
  const parts: Buffer[] = [];
  const seen: string[] = [];
  let orientation: number | undefined;
  for (let at = 8; seen.at(-1) !== 'IEND'; ) {
    if (at + 12 > data.length) throw invalid();
    const end = at + 12 + data.readUInt32BE(at);
    if (end > data.length) throw invalid();
    const type = data.toString('latin1', at + 4, at + 8);
    if (type === 'eXIf') orientation ??= orientationOf(data.subarray(at + 8, end - 4));
    if (PNG_KEEP.has(type)) parts.push(data.subarray(at, end));
    seen.push(type);
    at = end;
  }
  if (seen[0] !== 'IHDR' || !seen.includes('IDAT')) throw invalid();
  if (orientation) parts.splice(1, 0, pngChunk('eXIf', orientationTiff(orientation)));
  return Buffer.concat([data.subarray(0, 8), ...parts]);
}
