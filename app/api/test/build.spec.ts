import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Lo que se compila a dist: nada que solo sirva a los tests.
describe('build de producción', () => {
  it('no compila tests ni sus ayudas', () => {
    const root = process.cwd();
    const file = join(root, 'tsconfig.build.json');
    const { config } = ts.readConfigFile(file, (p) => ts.sys.readFile(p)) as { config: unknown };
    const { fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, root, undefined, file);
    const built = fileNames.map((f) => relative(root, f));
    expect(built).toContain('src/main.ts');
    expect(built.filter((f) => /spec\.ts$|\/test-[\w-]+\.ts$|fixtures\.ts$|fake/.test(f))).toEqual([]);
  });
});
