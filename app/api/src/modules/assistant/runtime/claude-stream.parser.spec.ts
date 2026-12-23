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

  it('normaliza tool_use (sin prefijo mcp) y tool_result', () => {
    const p = new ClaudeStreamParser();
    const use = p.push(
      line({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 't1', name: 'mcp__findwork__search_companies', input: { city: 'Valencia' } },
          ],
        },
      }),
    );
    expect(use).toEqual([
      { type: 'tool_use', id: 't1', name: 'search_companies', summary: '{"city":"Valencia"}' },
    ]);
    const res = p.push(
      line({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '{"items":[]}' }] }] },
      }),
    );
    expect(res).toEqual([{ type: 'tool_result', id: 't1', name: 'search_companies', isError: false, summary: '{"items":[]}' }]);
  });

  it('convierte propose_companies y create_company_target en tarjetas de empresas', () => {
    const p = new ClaudeStreamParser();
    p.push(
      line({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'a', name: 'mcp__findwork__propose_companies', input: {} },
            { type: 'tool_use', id: 'b', name: 'mcp__findwork__create_company_target', input: {} },
          ],
        },
      }),
    );
    const proposed = p.push(
      line({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'a',
              content: [{ type: 'text', text: JSON.stringify({ companies: [{ name: 'Acme', website: 'https://acme.test' }] }) }],
            },
          ],
        },
      }),
    );
    expect(proposed[1]).toEqual({
      type: 'companies',
      companies: [{ name: 'Acme', website: 'https://acme.test', created: false }],
    });
    const created = p.push(
      line({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'b',
              content: JSON.stringify({ id: 'T1', company: { id: 'C1', name: 'Beta' } }),
            },
          ],
        },
      }),
    );
    expect(created[1]).toEqual({
      type: 'companies',
      companies: [{ name: 'Beta', companyId: 'C1', targetId: 'T1', created: true }],
    });
  });

  it('descarta website que no sea http/https (javascript:, data:…)', () => {
    const p = new ClaudeStreamParser();
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'mcp__findwork__propose_companies', input: {} }] } }));
    const ev = p.push(
      line({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'a',
              content: JSON.stringify({
                companies: [
                  { name: 'X', website: 'javascript:alert(1)' },
                  { name: 'Y', website: 'HTTP://y.test' },
                ],
              }),
            },
          ],
        },
      }),
    );
    expect(ev[1]).toEqual({
      type: 'companies',
      companies: [
        { name: 'X', created: false },
        { name: 'Y', website: 'HTTP://y.test', created: false },
      ],
    });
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
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'k', name: 'mcp__findwork__propose_knowledge', input: {} }] } }));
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
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'T', name: `mcp__findwork__${tool}`, input: {} }] } }));
    return p.push(
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'T', is_error: isError, content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] }] } }),
    );
  };
  const proposal = { id: ID, tool: 'delete_fact', summary: 'Borrar el hecho', risk: 'destructive', status: 'PENDING', expiresAt: '2026-11-26T00:00:00Z', hash: 'secreto', params: { x: 1 } };

  it('una propuesta se emite como bloque `proposal` solo con los campos esperados', () => {
    const block = run('propose_delete_fact', proposal).find((e) => e.type === 'block');
    expect(block).toEqual({
      type: 'block',
      kind: 'proposal',
      data: { id: ID, tool: 'delete_fact', summary: 'Borrar el hecho', risk: 'destructive', status: 'PENDING', expiresAt: '2026-11-26T00:00:00Z', error: null },
    });
  });

  it('las tres propose_* generan bloque; otras tools no', () => {
    for (const t of ['propose_review_fact', 'propose_delete_fact', 'propose_delete_resume', 'propose_discard_email_draft']) {
      expect(run(t, proposal).some((e) => e.type === 'block'), t).toBe(true);
    }
    expect(run('list_facts', proposal).some((e) => e.type === 'block')).toBe(false);
  });

  it('descarta resultados inválidos: id que no es UUID, riesgo o estado desconocidos, JSON roto o tool con error', () => {
    for (const bad of [{ ...proposal, id: '../x' }, { ...proposal, risk: 'external' }, { ...proposal, status: 'HACKED' }, { ...proposal, summary: '' }, 'no es json']) {
      expect(run('propose_delete_fact', bad).some((e) => e.type === 'block')).toBe(false);
    }
    expect(run('propose_delete_fact', proposal, true).some((e) => e.type === 'block')).toBe(false);
  });

  it('las propuestas de envío de correo generan bloque con el correo ENTERO (sin recortar)', () => {
    const body = 'Párrafo largo. '.repeat(200);
    const summary = `Enviar este correo a «Acme». Lo apruebas al confirmar.\nPara: a@acme.com\nAsunto: Hola\n\n${body}`;
    for (const [t, tool] of [['propose_outreach_send', 'outreach_email'], ['propose_application_send', 'application_email']]) {
      const block = run(t, { ...proposal, tool, risk: 'write', summary }).find((e) => e.type === 'block');
      expect(block?.type === 'block' ? block.data.summary : null, t).toBe(summary);
    }
  });

  it('una propuesta de envío demasiado larga no se pinta (nunca se confirma un correo recortado)', () => {
    const summary = 'x'.repeat(24_001);
    expect(run('propose_outreach_send', { ...proposal, tool: 'outreach_email', risk: 'write', summary }).some((e) => e.type === 'block')).toBe(false);
  });

  it('recorta un resumen larguísimo', () => {
    const block = run('propose_delete_fact', { ...proposal, summary: 'x'.repeat(900) }).find((e) => e.type === 'block');
    expect(block?.type === 'block' ? String(block.data.summary).length : 0).toBeLessThanOrEqual(301);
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
    p.push(use('m', 'mcp__findwork__get_company', { url: 'https://no.cuenta' }));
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
    p.push(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'T', name: 'mcp__findwork__propose_plan', input: {} }] } }));
    return p.push(
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'T', is_error: isError, content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] }] } }),
    );
  };
  const plan = { id: ID, title: 'Buscar empleadores', hash: 'a'.repeat(64), status: 'PROPOSED', steps: [{ instructions: 'no pasa' }], limits: { x: 1 } };

  it('el plan creado se emite como bloque `plan` solo con planId, hash, title y status', () => {
    expect(run(plan).find((e) => e.type === 'block')).toEqual({
      type: 'block',
      kind: 'plan',
      data: { planId: ID, hash: 'a'.repeat(64), title: 'Buscar empleadores', status: 'PROPOSED' },
    });
  });

  it('descarta ids que no son UUID, estados desconocidos, sin hash, JSON roto o tool con error', () => {
    for (const bad of [{ ...plan, id: '../x' }, { ...plan, status: 'HACKED' }, { ...plan, hash: '' }, { ...plan, title: '' }, 'no es json']) {
      expect(run(bad).some((e) => e.type === 'block')).toBe(false);
    }
    expect(run(plan, true).some((e) => e.type === 'block')).toBe(false);
  });
});
