import { BadRequestException } from '@nestjs/common';
import { toClaudeMessage } from './slash-command.js';

describe('mensajes que empiezan por «/»', () => {
  const skills = ['buscar-empleos', 'evaluar-empresa'] as const;

  it('deja igual el texto normal', () => {
    expect(toClaudeMessage('busca en /tmp', skills)).toBe('busca en /tmp');
  });

  it('convierte /skill del ámbito en una instrucción que no empieza por «/»', () => {
    const m = toClaudeMessage('  /buscar-empleos React en remoto\ncon Node', skills);
    expect(m).toBe('Usa la skill `findwork-busqueda:buscar-empleos` para esta petición.\nReact en remoto\ncon Node');
    expect(toClaudeMessage('/evaluar-empresa', skills)).toBe('Usa la skill `findwork-empresas:evaluar-empresa` para esta petición.');
  });

  it.each(['/context', '/update-config x', '/', '/ buscar-empleos', '/buscar-empleosX', '\n\t/clear', '\u00a0/compact', '/BUSCAR-EMPLEOS'])(
    'rechaza %j con la lista permitida',
    (content) => {
      expect(() => toClaudeMessage(content, skills)).toThrow(BadRequestException);
      expect(() => toClaudeMessage(content, skills)).toThrow('/buscar-empleos, /evaluar-empresa');
    },
  );

  it('en un ámbito sin skills rechaza cualquier «/»', () => {
    expect(() => toClaudeMessage('/buscar-empleos', [])).toThrow(/no hay skills/);
  });
});
