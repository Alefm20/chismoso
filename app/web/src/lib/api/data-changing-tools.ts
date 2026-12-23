// Cuando el chat cambia un dato, la pantalla abierta lo enseña sin recargar. Hay dos clases de
// pantalla: las que trae el servidor (router.refresh) y las que piden sus datos en el navegador
// con useApiQuery, que se enteran por este aviso.

/**
 * Tools que escriben sin tarjeta: solo los borradores y las pruebas de una receta. Las que
 * proponen (propose_*, update_*, trigger_*, save_market_report) no cambian nada hasta que una
 * persona confirma, y es la tarjeta la que avisa.
 */
export const DATA_CHANGING_TOOLS = new Set<string>(["save_recipe_draft", "test_recipe"]);

const listeners = new Set<() => void>();

export function announceDataChange() {
  for (const listener of [...listeners]) listener();
}

/** Devuelve la función que deja de escuchar. */
export function onDataChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
