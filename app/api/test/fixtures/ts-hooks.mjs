// Permite a un proceso de Node aparte importar el código de src sin compilar: lo
// usan las pruebas que limitan la memoria. Node no entiende los decoradores, así
// que cada archivo pasa por TypeScript.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, experimentalDecorators: true };

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if (err.code !== 'ERR_MODULE_NOT_FOUND' || !/^(\.{1,2}|file:)\/.*\.js$/.test(specifier)) throw err;
      return next(specifier.replace(/\.js$/, '.ts'), context);
    }
  },
  load(url, context, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts') || url.includes('/node_modules/')) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions, fileName: url });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
