import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

// HTML → PDF con Chrome sin interfaz, aislado: perfil y directorio temporales,
// sin red (ningún nombre resuelve) y con tiempo límite. Los scripts los bloquea
// la política de contenido de la plantilla (`--blink-settings=scriptEnabled=false`
// impide a Chrome imprimir).
const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];
const TIMEOUT_MS = 30_000;

@Injectable()
export class ChromePdfRenderer {
  async render(html: string): Promise<Buffer> {
    const chrome = process.env.CHROME_PATH || CANDIDATES.find((p) => existsSync(p));
    if (!chrome) throw new ServiceUnavailableException('Google Chrome is not installed (set CHROME_PATH)');

    const dir = await mkdtemp(join(tmpdir(), 'findwork-pdf-'));
    try {
      const input = join(dir, 'cv.html');
      const output = join(dir, 'cv.pdf');
      await writeFile(input, html, 'utf8');
      const args = [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        `--user-data-dir=${join(dir, 'profile')}`,
        '--no-pdf-header-footer',
        `--print-to-pdf=${output}`,
        pathToFileURL(input).href,
      ];
      const failure = await new Promise<Error | null>((resolve) => {
        execFile(chrome, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL' }, (err) => resolve(err));
      });
      // Chrome a veces no sale tras imprimir: si el PDF está completo, vale.
      const pdf = await readFile(output).catch(() => null);
      if (!pdf || !pdf.subarray(-1024).includes('%%EOF')) {
        throw new ServiceUnavailableException(`Chrome could not generate the PDF${failure ? `: ${failure.message.slice(0, 200)}` : ''}`);
      }
      return pdf;
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
