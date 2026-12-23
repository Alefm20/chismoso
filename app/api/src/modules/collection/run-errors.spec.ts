import { publicErrors, siteLink, withRetry } from './run-errors.js';

const SITE = 'https://tienda.example';

it('de un fallo del motor se guarda el código, un texto nuestro y la página de la tienda', () => {
  const errors = [
    { code: 'READ_FAILED' as const, message: 'connect ECONNREFUSED 10.0.0.1:80 <b>x</b>', url: `${SITE}/a` },
    { code: 'HTTP' as const, message: 'la página respondió 503', url: `${SITE}/b` },
    { code: 'OFF_SITE' as const, message: 'x', url: 'http://10.0.0.1/admin' },
  ];
  expect(publicErrors(errors, SITE)).toEqual([
    { code: 'READ_FAILED', message: 'No se pudo abrir la página', url: `${SITE}/a` },
    { code: 'HTTP', message: 'La página respondió con un error', url: `${SITE}/b`, status: 503 },
    { code: 'OFF_SITE', message: 'Un enlace lleva a otro sitio y no se sigue', url: null },
  ]);
});

it.each(['https://wa.me/5353000246', 'https://otra.example/a', 'javascript:alert(1)', `${SITE}/${'x'.repeat(1000)}`])('no se guarda como enlace: %s', (url) => {
  expect(siteLink(url, SITE)).toBeNull();
});

it('repite solo lo que se puede repetir, y no para siempre', async () => {
  vi.useFakeTimers();
  const failing = (code: string, times: number) => vi.fn(async () => {
    if (times-- > 0) throw Object.assign(new Error('x'), { code });
    return 'ok';
  });
  const busy = failing('P2028', 2);
  const done = withRetry(busy);
  await vi.runAllTimersAsync();
  await expect(done).resolves.toBe('ok');
  expect(busy).toHaveBeenCalledTimes(3);
  const other = failing('P2002', 1);
  await expect(withRetry(other)).rejects.toThrow();
  expect(other).toHaveBeenCalledTimes(1);
  const forever = expect(withRetry(failing('P2028', 99))).rejects.toThrow();
  await vi.runAllTimersAsync();
  await forever;
  vi.useRealTimers();
});
