import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    // dist puede llevar specs copiados como recurso (nest-cli assets).
    exclude: [...configDefaults.exclude, 'dist/**'],
    // Algunos leen un Excel en otro proceso: con el equipo ocupado, 5 s no bastaban.
    testTimeout: 20_000,
  },
});
