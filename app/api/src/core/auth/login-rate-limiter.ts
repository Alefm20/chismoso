// Límite de intentos fallidos de login por email+IP, en memoria
// (una sola instancia de la API en el MVP). 5 fallos en 1 minuto bloquean el
// siguiente intento con 429 hasta que pasa la ventana. El Map tiene tope
// (10 000 claves por defecto): se barren las caducadas y, si sigue lleno, se
// descartan las más antiguas.
import { Injectable } from '@nestjs/common';

@Injectable()
export class LoginRateLimiter {
  private readonly failures = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly maxKeys: number;

  constructor(max?: number, windowMs?: number, now?: () => number, maxKeys?: number) {
    this.max = max ?? 5;
    this.windowMs = windowMs ?? 60_000;
    this.now = now ?? Date.now;
    this.maxKeys = maxKeys ?? 10_000;
  }

  get size(): number {
    return this.failures.size;
  }

  private sweep(): void {
    const since = this.now() - this.windowMs;
    for (const [key, list] of this.failures) {
      if (!list.some((t) => t > since)) this.failures.delete(key);
    }
    // Map conserva el orden de inserción: las primeras son las más antiguas.
    for (const key of this.failures.keys()) {
      if (this.failures.size < this.maxKeys) break;
      this.failures.delete(key);
    }
  }

  private key(email: string, ip: string) {
    return `${email.trim().toLowerCase()}|${ip}`;
  }

  private recent(key: string): number[] {
    const since = this.now() - this.windowMs;
    const list = (this.failures.get(key) ?? []).filter((t) => t > since);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  isBlocked(email: string, ip: string): boolean {
    return this.recent(this.key(email, ip)).length >= this.max;
  }

  fail(email: string, ip: string): void {
    const key = this.key(email, ip);
    const list = [...this.recent(key), this.now()];
    if (!this.failures.has(key) && this.failures.size >= this.maxKeys) this.sweep();
    this.failures.delete(key);
    this.failures.set(key, list);
  }

  /** Retira el último intento contado, sin perdonar los anteriores. */
  undo(email: string, ip: string): void {
    this.failures.get(this.key(email, ip))?.pop();
  }

  succeed(email: string, ip: string): void {
    this.failures.delete(this.key(email, ip));
  }
}
