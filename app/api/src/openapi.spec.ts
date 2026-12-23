import { docsEnabled } from './openapi.js';

describe('docsEnabled', () => {
  it('/docs está apagado salvo API_DOCS=true', () => {
    for (const value of [undefined, '', 'false', '0', '1', 'TRUE ']) expect(docsEnabled(value)).toBe(false);
    expect(docsEnabled('true')).toBe(true);
  });
});
