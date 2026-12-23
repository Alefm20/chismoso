import { describe, expect, it } from 'vitest';
import { subagentType, type SubagentType } from '../subagents/subagent-types.js';
import { stepSystemPrompt } from './plan-prompts.js';

const prompt = (type: SubagentType) => stepSystemPrompt({ planTitle: 'P', scope: 'agent', type, order: 1, title: 't', instructions: 'i', limits: {} });

describe('prompt de un subagente', () => {
  it('con web lleva los sitios vetados; sin web, no', () => {
    const web = subagentType('investigador-web')!;
    expect(prompt(web)).toMatch(/Nunca abras ni uses LinkedIn/);
    expect(prompt({ ...web, web: false })).not.toMatch(/LinkedIn/);
  });
});
