// Permite ejecutar prisma/seed.ts con Node (que ya entiende TypeScript): los
// imports relativos `.js` del código y del cliente generado se buscan en `.ts`.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if (err.code !== 'ERR_MODULE_NOT_FOUND' || !/^\.{1,2}\/.*\.js$/.test(specifier)) throw err;
      return next(specifier.replace(/\.js$/, '.ts'), context);
    }
  },
});
