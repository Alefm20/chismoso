// Páginas sueltas que pide una persona o el asistente: de una en una por sitio, con
// espera entre ellas, tope por empresa y sin insistir en un sitio que ha bloqueado.
// En memoria: la API es un solo proceso y perderlo al reiniciar solo afloja la espera.
import { Injectable } from '@nestjs/common';
import { AppError, conflict } from '../../../core/errors/app-error.js';

export const PAGES_PER_HOUR = 120;
/** Procesos hijos a la vez en la API. */
export const MAX_OPEN = 2;
const HOUR_MS = 3_600_000;
const BLOCKED_MS = 12 * HOUR_MS;

@Injectable()
export class SiteGate {
  waitMs = 1500;
  private readonly busy = new Set<string>();
  private readonly lastEnd = new Map<string, number>();
  private readonly blockedUntil = new Map<string, number>();
  private readonly used = new Map<string, number[]>();

  block(site: string): void {
    this.blockedUntil.set(site, Date.now() + BLOCKED_MS);
  }

  async enter<T>(tenantId: string, site: string, work: () => Promise<T>): Promise<T> {
    const now = Date.now();
    if ((this.blockedUntil.get(site) ?? 0) > now) throw conflict('SITE_BLOCKED_TODAY', 'El sitio ha bloqueado la lectura hoy: no se insiste, prueba mañana');
    if (this.busy.has(site)) throw conflict('SITE_BUSY', 'Ya se está leyendo ese sitio: espera a que termine');
    if (this.busy.size >= MAX_OPEN) throw new AppError(429, 'READER_BUSY', 'Hay demasiadas lecturas a la vez: espera un momento');
    const recent = (this.used.get(tenantId) ?? []).filter((at) => at > now - HOUR_MS);
    if (recent.length >= PAGES_PER_HOUR) throw new AppError(429, 'TOO_MANY_PAGES', 'Se han leído demasiadas páginas en una hora: espera un rato');
    this.used.set(tenantId, [...recent, now]);
    this.busy.add(site);
    try {
      const wait = (this.lastEnd.get(site) ?? 0) + this.waitMs - now;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      return await work();
    } finally {
      this.lastEnd.set(site, Date.now());
      this.busy.delete(site);
    }
  }
}
