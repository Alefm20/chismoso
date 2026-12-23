// Canal de eventos (SSE) que se repone solo. La API lo cierra al cambiar la sesión o los
// permisos, o si hay demasiados abiertos: se vuelve a abrir esperando cada vez más. EventSource
// no dice por qué falló, así que antes se pregunta (`probe`) y con 401, 403 o 404 se deja.

const GIVE_UP = [401, 403, 404];
/** Abierto este tiempo, se da por bueno y la próxima espera vuelve a ser corta. */
const STABLE_MS = 10_000;

export interface EventChannelOptions {
  url: string;
  types: readonly string[];
  onEvent: (e: Event) => void;
  onOpen?: () => void;
  /** Se ha caído; se intentará reabrir. */
  onDown?: () => void;
  /** Pide por HTTP lo mismo que cuenta el canal y devuelve el estado (0 si no hubo respuesta). */
  probe: () => Promise<number>;
  /** 401, 403 o 404: ya no se reabre. */
  onLost?: (status: number) => void;
  baseMs?: number;
  maxMs?: number;
}

/** Abre el canal y devuelve cómo cerrarlo. */
export function openEventChannel({ url, types, onEvent, onOpen, onDown, probe, onLost, baseMs = 2000, maxMs = 60_000 }: EventChannelOptions): () => void {
  let source: EventSource | null = null;
  let retry: number | undefined;
  let stable: number | undefined;
  let failures = 0;
  let closed = false;

  const drop = () => {
    window.clearTimeout(stable);
    source?.close();
    source = null;
  };

  function open() {
    const es = new EventSource(url);
    source = es;
    const good = () => {
      failures = 0;
    };
    es.onopen = () => {
      stable = window.setTimeout(good, STABLE_MS);
      onOpen?.();
    };
    for (const type of types)
      es.addEventListener(type, (e) => {
        good();
        onEvent(e);
      });
    es.onerror = () => {
      if (closed || source !== es) return;
      // El reintento propio de EventSource es siempre igual de rápido: se cierra y se lleva aquí.
      drop();
      onDown?.();
      void reopen();
    };
  }

  async function reopen() {
    const status = await probe();
    if (closed) return;
    if (GIVE_UP.includes(status)) {
      closed = true;
      onLost?.(status);
      return;
    }
    const wait = Math.min(maxMs, baseMs * 2 ** failures++);
    // Algo de azar, para que no vuelvan todas las pestañas a la vez.
    retry = window.setTimeout(open, wait * (0.75 + Math.random() * 0.25));
  }
  open();

  return () => {
    closed = true;
    window.clearTimeout(retry);
    drop();
  };
}
