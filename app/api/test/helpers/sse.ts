import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';

/** Abre un SSE contra la API ya escuchando y acumula lo recibido. */
export async function openSse(app: INestApplication, path: string, headers: Record<string, string>) {
  const { port } = app.getHttpServer().address() as AddressInfo;
  let text = '';
  let ended = false;
  const { status, close } = await new Promise<{ status: number; close: () => void }>((resolve, reject) => {
    const req = get({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (text += chunk));
      res.on('error', () => undefined); // cierre nuestro
      res.on('close', () => (ended = true));
      resolve({ status: res.statusCode ?? 0, close: () => req.destroy() });
    });
    req.on('error', reject);
  });
  return { status, close, text: () => text, ended: () => ended };
}

/** Espera a que se cumpla la condición; si no llega, falla con `what`. */
export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`no ocurrió a tiempo: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
