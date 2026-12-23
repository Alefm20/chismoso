import { TEST_SKILL } from '../scopes/test-skills.js';
import { BadRequestException } from '@nestjs/common';
import { toClaudeMessage } from './slash-command.js';

describe('mensajes que empiezan por «/»', () => {
  const skills = [TEST_SKILL, 'otra-skill'];

  it('deja igual el texto normal', () => {
    expect(toClaudeMessage('busca en /tmp', skills)).toBe('busca en /tmp');
  });

  it('convierte /skill del ámbito en una instrucción que no empieza por «/»', () => {
    const m = toClaudeMessage(`  /${TEST_SKILL} precios\nde neveras`, skills);
    expect(m).toBe('Usa la skill `chismoso-mercado:ejemplo-mercado` para esta petición.\nprecios\nde neveras');
    expect(toClaudeMessage('/ejemplo-mercado', skills)).toBe('Usa la skill `chismoso-mercado:ejemplo-mercado` para esta petición.');
  });

  it.each(['/context', '/update-config x', '/', '/ ejemplo-mercado', '/ejemplo-mercadoX', '\n\t/clear', '\u00a0/compact', '/EJEMPLO-MERCADO'])(
    'rechaza %j con la lista permitida',
    (content) => {
      expect(() => toClaudeMessage(content, skills)).toThrow(BadRequestException);
      expect(() => toClaudeMessage(content, skills)).toThrow('/ejemplo-mercado, /otra-skill');
    },
  );

  it('en un ámbito sin skills rechaza cualquier «/»', () => {
    expect(() => toClaudeMessage('/ejemplo-mercado', [])).toThrow(/no hay skills/);
  });
});
