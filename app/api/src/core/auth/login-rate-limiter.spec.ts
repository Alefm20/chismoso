// Límite de intentos de login por email+IP (5 por minuto).
import { LoginRateLimiter } from './login-rate-limiter.js';

describe('LoginRateLimiter', () => {
  it('REQ-096: tras 5 fallos en un minuto bloquea el sexto intento; otra IP u otro email no', () => {
    let now = 0;
    const rl = new LoginRateLimiter(5, 60_000, () => now);
    for (let i = 0; i < 5; i++) {
      expect(rl.isBlocked('a@x.com', '1.1.1.1')).toBe(false);
      rl.fail('a@x.com', '1.1.1.1');
    }
    expect(rl.isBlocked('A@X.com', '1.1.1.1')).toBe(true);
    expect(rl.isBlocked('a@x.com', '2.2.2.2')).toBe(false);
    expect(rl.isBlocked('b@x.com', '1.1.1.1')).toBe(false);
    now = 60_001;
    expect(rl.isBlocked('a@x.com', '1.1.1.1')).toBe(false);
  });

  it('un acceso correcto limpia el contador', () => {
    const rl = new LoginRateLimiter(5, 60_000, () => 0);
    for (let i = 0; i < 4; i++) rl.fail('a@x.com', 'ip');
    rl.succeed('a@x.com', 'ip');
    rl.fail('a@x.com', 'ip');
    expect(rl.isBlocked('a@x.com', 'ip')).toBe(false);
  });

  it('el Map no crece sin límite: barre lo caducado y no pasa del tope', () => {
    let now = 0;
    const rl = new LoginRateLimiter(5, 60_000, () => now, 100);
    for (let i = 0; i < 150; i++) rl.fail(`u${i}@x.com`, 'ip');
    expect(rl.size).toBeLessThanOrEqual(100);
    now = 120_000;
    rl.fail('nuevo@x.com', 'ip');
    expect(rl.size).toBe(1);
  });
});
