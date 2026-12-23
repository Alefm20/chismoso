import { TOOL_CATALOG } from '../tools/tool-catalog.js';
import { ClaudeStreamParser } from './claude-stream.parser.js';

const line = (o: unknown) => JSON.stringify(o);

describe('ClaudeStreamParser (stream-json -> eventos SSE)', () => {
  it('captura el session_id del init y emite deltas de texto parciales', () => {
    const p = new ClaudeStreamParser();
    expect(p.push(line({ type: 'system', subtype: 'init', session_id: 'S1', tools: [] }))).toEqual([
      { type: 'session', claudeSessionId: 'S1' },
    ]);
    const ev = p.push(
      line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hola' } } }),
    );
    expect(ev).toEqual([{ type: 'text', delta: 'Hola' }]);
    // El mensaje completo no duplica el texto ya emitido por deltas.
    expect(
      p.push(line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hola' }] } })),
    ).toEqual([]);
    expect(p.text).toBe('Hola');
  });

  it('emite el texto del mensaje completo si no hubo parciales', () => {
    const p = new ClaudeStreamParser();
    expect(p.push(line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Todo' }] } }))).toEqual([
      { type: 'text', delta: 'Todo' },
    ]);
  });

  it('limpia también el prefijo del nombre anterior del plugin, y ningún otro', () => {
    const names = ['mcp__chismoso__system_health', 'mcp__findwork__system_health', 'mcp__otro__system_health', 'WebFetch'];
    const p = new ClaudeStreamParser();
    const events = p.push(line({ type: 'assistant', message: { content: names.map((name, i) => ({ type: 'tool_use', id: `t${i}`, name, input: {} })) } }));
    expect(events.map((e) => (e.type === 'tool_use' ? e.name : e.type))).toEqual(['system_health', 'system_health', 'mcp__otro__system_health', 'WebFetch']);
  });

  it('normaliza tool_use (sin prefijo mcp) y tool_result', () => {
    const p = new ClaudeStreamParser();
    const use = p.push(
      line({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 't1', name: 'mcp__chismoso__knowledge_neighbors', input: { query: 'neveras' } },
          ],
        },
      }),
    );
    expect(use).toEqual([
      { type: 'tool_use', id: 't1', name: 'knowledge_neighbors', summary: '{"query":"neveras"}' },
    ]);
    const res = p.push(
      line({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '{"items":[]}' }] }] },
      }),
    );
    expect(res).toEqual([{ type: 'tool_result', id: 't1', name: 'knowledge_neighbors', isError: false, summary: '{"items":[]}' }]);
  });

  it('result: done con session id; error si is_error; ignora líneas no JSON', () => {
    const p = new ClaudeStreamParser();
    expect(p.push('no json')).toEqual([]);
    expect(p.push(line({ type: 'result', subtype: 'success', is_error: false, session_id: 'S9', num_turns: 2 }))).toEqual([
      { type: 'done', claudeSessionId: 'S9' },
    ]);
    const q = new ClaudeStreamParser();
    expect(q.push(line({ type: 'result', subtype: 'error_max_turns', is_error: true, session_id: 'S9' }))).toEqual([
      { type: 'error', message: 'Claude terminó con error (error_max_turns)' },
    ]);
  });
});

describe('ClaudeStreamParser · uso por turno', () => {
  it('result: done lleva tokens, caché, coste y modelos', () => {
    const p = new ClaudeStreamParser();
    const [done] = p.push(
      line({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: 'S1',
        total_cost_usd: 0.0012,
        usage: { input_tokens: 2, output_tokens: 5, cache_read_input_tokens: 3571, cache_creation_input_tokens: 1173 },
        modelUsage: { 'claude-haiku-5-5': {}, 'claude-sonnet-5-5': {} },
      }),
    );
    expect(done).toEqual({
      type: 'done',
      claudeSessionId: 'S1',
      usage: {
        inputTokens: 2,
        outputTokens: 5,
        cacheReadTokens: 3571,
        cacheCreationTokens: 1173,
        costUsd: 0.0012,
        models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
      },
    });
  });

  it('valores ausentes o inválidos no rompen: ceros y coste null', () => {
    const p = new ClaudeStreamParser();
    const [done] = p.push(line({ type: 'result', is_error: false, session_id: 'S1', usage: { input_tokens: -4, output_tokens: 'x' } }));
    expect(done).toMatchObject({ usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: null, models: [] } });
  });
});

describe('ClaudeStreamParser · propose_knowledge (S7)', () => {
  const ID = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
  const run = (result: unknown, isError = false) => {
    const p = new ClaudeStreamParser();
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'k', name: 'mcp__chismoso__propose_knowledge', input: {} }] } }));
    return p.push(
      line({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'k', is_error: isError, content: [{ type: 'text', text: JSON.stringify(result) }] }] },
      }),
    );
  };

  it('emite tarjetas de memoria con lo que devolvió la API', () => {
    const ev = run({ items: [{ id: ID, type: 'Exclusion', label: 'WordPress', status: 'PENDING', known: false }] });
    expect(ev.at(-1)).toEqual({
      type: 'knowledge',
      items: [{ id: ID, type: 'Exclusion', label: 'WordPress', status: 'PENDING', known: false }],
    });
  });

  it('descarta ids que no son UUID y no emite nada si la tool falló', () => {
    expect(run({ items: [{ id: '../../x', label: 'x' }] }).some((e) => e.type === 'knowledge')).toBe(false);
    expect(run({ items: [{ id: ID, label: 'x' }] }, true).some((e) => e.type === 'knowledge')).toBe(false);
  });
});

describe('ClaudeStreamParser · bloques (propuestas)', () => {
  const ID = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
  const run = (tool: string, result: unknown, isError = false) => {
    const p = new ClaudeStreamParser();
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'T', name: `mcp__chismoso__${tool}`, input: {} }] } }));
    return p.push(
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'T', is_error: isError, content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] }] } }),
    );
  };
  const proposal = { id: ID, tool: 'cancel_plan', summary: 'Cancelar el plan', risk: 'write', status: 'PENDING', expiresAt: '2026-11-26T00:00:00Z', hash: 'secreto', params: { x: 1 } };

  it('una propuesta se emite como bloque `proposal` solo con los campos esperados', () => {
    const block = run('propose_cancel_plan', proposal).find((e) => e.type === 'block');
    expect(block).toEqual({
      type: 'block',
      kind: 'proposal',
      data: { id: ID, tool: 'cancel_plan', summary: 'Cancelar el plan', risk: 'write', status: 'PENDING', expiresAt: '2026-11-26T00:00:00Z', error: null },
    });
  });

  it('una tool de lectura no genera bloque aunque devuelva algo parecido', () => {
    expect(run('get_plan_status', proposal).some((e) => e.type === 'block')).toBe(false);
  });

  it('descarta resultados inválidos: id que no es UUID, riesgo o estado desconocidos, JSON roto o tool con error', () => {
    for (const bad of [{ ...proposal, id: '../x' }, { ...proposal, risk: 'external' }, { ...proposal, status: 'HACKED' }, { ...proposal, summary: '' }, 'no es json']) {
      expect(run('propose_cancel_plan', bad).some((e) => e.type === 'block')).toBe(false);
    }
    expect(run('propose_cancel_plan', proposal, true).some((e) => e.type === 'block')).toBe(false);
  });

  it('el resumen de lo que se confirma llega entero; solo se recorta uno absurdo', () => {
    const summary = (length: number) => {
      const block = run('propose_cancel_plan', { ...proposal, summary: 'x'.repeat(length) }).find((e) => e.type === 'block');
      return block?.type === 'block' ? String(block.data.summary).length : 0;
    };
    expect(summary(2500)).toBe(2500);
    expect(summary(9000)).toBe(4001);
  });

  // Las que escriben y no crean una propuesta. Una tool nueva que escriba va en BLOCK_TOOLS o,
  // con su motivo, aquí: sin tarjeta, nadie puede confirmarla en el chat.
  const NO_PROPOSAL: Record<string, string> = {
    propose_plan: 'tiene su tarjeta de plan',
    propose_knowledge: 'tiene su tarjeta de memoria',
    save_recipe_draft: 'guarda un borrador, sin tarjeta',
    test_recipe: 'prueba un borrador, sin tarjeta',
  };

  it('toda tool que propone una acción enseña su tarjeta, se llame como se llame', () => {
    const cards = TOOL_CATALOG.filter((t) => t.risk !== 'read' && !Object.hasOwn(NO_PROPOSAL, t.id));
    expect(cards.map((t) => t.id)).toContain('save_market_report');
    for (const { id } of cards) expect([id, run(id, proposal).some((e) => e.type === 'block' && e.kind === 'proposal')]).toEqual([id, true]);
  });
});

describe('ClaudeStreamParser · bloques de mercado', () => {
  const ID = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
  const block = (tool: string, result: unknown) => {
    const p = new ClaudeStreamParser();
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'T', name: `mcp__chismoso__${tool}`, input: {} }] } }));
    return p.push(line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'T', content: JSON.stringify(result) }] } })).find((e) => e.type === 'block');
  };

  it('competencia: solo su ficha, sin contactos ni teléfonos aunque vengan', () => {
    const found = block('get_competitor', {
      id: ID, name: 'Solar Habana 52345678', website: 'https://wa.me/5352345678', province: 'La Habana', sells: ['Inversores', 3], brands: ['Deye'], offers: 12, health: 'OK',
      lastReadAt: '2026-12-20T12:00:00.000Z', archived: false, contacts: [{ phone: '+53 5234 5678' }], payment: 'Llamar al 52345678',
    });
    expect(found).toMatchObject({ kind: 'competitor', data: { id: ID, website: null, sells: ['Inversores'], offers: 12, health: 'OK' } });
    expect(JSON.stringify(found)).not.toMatch(/5234|contacts|payment/);
    expect(block('get_competitor', { id: ID, name: 'Solar', website: 'https://solar.example/tienda' })).toMatchObject({ data: { website: 'https://solar.example/tienda' } });
  });

  it('producto: con su marca y modelo, o sin ellos', () => {
    const product = { id: ID, sku: 'INV-5', name: 'Inversor', stock: '12', archived: false, note: 'x' };
    const model = { id: ID, brand: 'Deye', model: 'SUN-5K', type: 'Energía', category: 'Inversores', comparable: '5000 W', attributes: { a: 1 } };
    expect(block('get_product', { ...product, model })).toEqual({
      type: 'block',
      kind: 'product',
      data: { id: ID, sku: 'INV-5', name: 'Inversor', stock: '12', archived: false, model: { brand: 'Deye', model: 'SUN-5K', type: 'Energía', category: 'Inversores', comparable: '5000 W' } },
    });
    expect(block('get_product', { ...product, model: null })).toMatchObject({ data: { model: null } });
  });

  it('cambio de precio: los dos últimos, y nada del vendedor', () => {
    const offer = { id: ID, title: 'Inversor, llama al 52345678', competitor: { id: ID, name: 'Solar' }, channel: 'Web', confidence: 'DUDOSO', available: true, lastSeenAt: '2026-12-22T12:00:00.000Z', sellerName: 'Pepe' };
    const price = (amount: string) => ({ date: '2026-12-01T12:00:00.000Z', amount, currency: 'USD', amountUsd: amount, rate: null });
    const found = block('get_price_history', { offer, total: 3, prices: [price('1'), price('2'), price('3')] });
    expect(found).toMatchObject({ kind: 'price-change', data: { total: 3, offer: { competitor: { name: 'Solar' } }, prices: [{ amount: '2' }, { amount: '3' }] } });
    expect(JSON.stringify(found)).not.toMatch(/5234|Pepe/);
    expect(block('get_price_history', { offer, total: 0, prices: [] })).toBeUndefined();
  });

  it('sin un id válido no hay tarjeta', () => {
    for (const tool of ['get_competitor', 'get_product']) expect(block(tool, { id: '../x', name: 'X', sku: 'X' })).toBeUndefined();
  });
});

describe('ClaudeStreamParser · fetchedUrls / searchUrls (I-A)', () => {
  const use = (id: string, name: string, input: unknown) => line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id: string, content: unknown, extra: Record<string, unknown> = {}, isError = false) =>
    line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content }] }, ...extra });

  it('WebFetch: cuenta input.url solo si el resultado no es error', () => {
    const p = new ClaudeStreamParser();
    p.push(use('f1', 'WebFetch', { url: 'https://acme.com/about', prompt: 'x' }));
    p.push(result('f1', 'contenido'));
    p.push(use('f2', 'WebFetch', { url: 'https://acme.com/403', prompt: 'x' }));
    p.push(result('f2', 'Request failed with status code 403', {}, true));
    expect(p.fetchedUrls).toEqual(['https://acme.com/about']);
  });

  it('WebFetch con redirección a otro host no cuenta', () => {
    const p = new ClaudeStreamParser();
    p.push(use('f', 'WebFetch', { url: 'https://acme.com/', prompt: 'x' }));
    p.push(result('f', 'REDIRECT DETECTED: The URL redirects to a different host.\n\nOriginal URL: https://acme.com/\nRedirect URL: https://otro.com/'));
    p.push(use('g', 'WebFetch', { url: 'https://b.com/', prompt: 'x' }));
    p.push(result('g', 'ok', { tool_use_result: { code: 301, url: 'https://b.com/' } }));
    expect(p.fetchedUrls).toEqual([]);
  });

  it('WebSearch: solo URLs del tool_use_result estructurado, nunca del texto', () => {
    const p = new ClaudeStreamParser();
    p.push(use('s1', 'WebSearch', { query: 'acme' }));
    const text = 'Links: [{"title":"Texto","url":"https://solo-texto.com/"}]';
    p.push(
      result('s1', [{ type: 'text', text }], {
        tool_use_result: { query: 'acme', results: [{ tool_use_id: 'x', content: [{ title: 'Acme', url: 'https://acme.com/' }] }, 'resumen'] },
      }),
    );
    expect(p.searchUrls).toEqual(['https://acme.com/']);
    expect(p.fetchedUrls).toEqual([]);
  });

  it('ignora otras tools y URLs no http(s)', () => {
    const p = new ClaudeStreamParser();
    p.push(use('m', 'mcp__chismoso__system_health', { url: 'https://no.cuenta' }));
    p.push(result('m', 'ok'));
    p.push(use('f', 'WebFetch', { url: 'javascript:alert(1)' }));
    p.push(result('f', 'x'));
    expect([...p.fetchedUrls, ...p.searchUrls]).toEqual([]);
  });
});

describe('ClaudeStreamParser · bloque `plan` (propose_plan)', () => {
  const ID = '7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22';
  const run = (result: unknown, isError = false) => {
    const p = new ClaudeStreamParser();
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'T', name: 'mcp__chismoso__propose_plan', input: {} }] } }));
    return p.push(
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'T', is_error: isError, content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] }] } }),
    );
  };
  const plan = { id: ID, title: 'Estudiar neveras', hash: 'a'.repeat(64), status: 'PROPOSED', steps: [{ instructions: 'no pasa' }], limits: { x: 1 } };

  it('el plan creado se emite como bloque `plan` solo con planId, hash, title y status', () => {
    expect(run(plan).find((e) => e.type === 'block')).toEqual({
      type: 'block',
      kind: 'plan',
      data: { planId: ID, hash: 'a'.repeat(64), title: 'Estudiar neveras', status: 'PROPOSED' },
    });
  });

  it('descarta ids que no son UUID, estados desconocidos, sin hash, JSON roto o tool con error', () => {
    for (const bad of [{ ...plan, id: '../x' }, { ...plan, status: 'HACKED' }, { ...plan, hash: '' }, { ...plan, title: '' }, 'no es json']) {
      expect(run(bad).some((e) => e.type === 'block')).toBe(false);
    }
    expect(run(plan, true).some((e) => e.type === 'block')).toBe(false);
  });
});
