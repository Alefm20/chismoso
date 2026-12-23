// Único acceso del plugin al sistema: la API de Chismoso (DEC-016).
// Sin acceso a la BD ni a otras credenciales. Cada petición lleva la clave del
// plugin (de dónde viene) y el token de la persona (quién la hace): los permisos
// los decide la API, aquí solo se transmite la identidad.
export interface ApiClientOptions {
  baseUrl: string;
  clientKey: string;
  /** CHISMOSO_AGENT_TOKEN: lo firma la API para cada ejecución del asistente. */
  agentToken: string;
  fetchFn?: typeof fetch;
}

// Forma de un token Bearer (RFC 6750). Descarta también un `${VARIABLE}` sin
// expandir y los saltos de línea, que fetch rechaza repitiendo el valor en su error.
const BEARER = /^[A-Za-z0-9._~+/-]+=*$/;

/** La API funciona, pero no admite a quien pregunta (401) o lo que pide (403). */
export class AccessError extends Error {}

const STOP = 'No la reintentes ni busques otra vía: díselo a la persona.';

function accessError(status: 401 | 403, code: unknown, message: string): AccessError {
  const said = `(API ${status}${message ? `: ${message}` : ''})`;
  if (status === 401) {
    // La clave del plugin es configuración del servidor, no la sesión de nadie.
    if (/x-client-key/i.test(message)) return new AccessError(`la API no reconoce la clave del plugin ${said}. ${STOP} Hay que revisar PLUGIN_CLIENT_KEY en el servidor.`);
    return new AccessError(`la sesión del asistente ha terminado ${said}. ${STOP} Puede enviar otro mensaje o volver a iniciar sesión.`);
  }
  // Los demás códigos (p. ej. TENANT_FORBIDDEN) no son cosa del rol: manda su mensaje.
  if (code !== undefined && code !== 'FORBIDDEN') return new AccessError(`la API no permite esta acción ${said}. ${STOP}`);
  return new AccessError(`tu rol no permite esta acción ${said}. ${STOP} Los permisos los cambia quien administra los roles.`);
}

// Incluye el mensaje de la API (p. ej. el motivo de un 409) para que el agente
// pueda explicárselo a la persona.
function apiError(status: number, text: string, method: string, path: string): Error {
  let message = '';
  let code: unknown;
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: { code?: unknown } } | null;
    if (body?.message) message = typeof body.message === 'string' ? body.message : JSON.stringify(body.message);
    code = body?.error?.code;
  } catch {
    // cuerpo vacío o no JSON
  }
  if (status === 401 || status === 403) return accessError(status, code, message);
  return new Error(`API ${status} on ${method} ${path}${message ? `: ${message}` : ''}`);
}

export class ApiClient {
  // Privados de verdad (#): no salen al inspeccionar ni serializar el cliente.
  readonly #baseUrl: URL;
  readonly #clientKey: string;
  readonly #agentToken: string;
  readonly #fetch: typeof fetch;

  constructor(options: ApiClientOptions) {
    if (!options.agentToken?.trim()) throw new Error('falta CHISMOSO_AGENT_TOKEN, la identidad de la persona que usa el asistente');
    if (!BEARER.test(options.agentToken)) throw new Error('CHISMOSO_AGENT_TOKEN no tiene la forma de un token');
    if (!URL.canParse(options.baseUrl)) throw new Error('API_URL no es una dirección válida');
    this.#baseUrl = new URL(options.baseUrl);
    this.#clientKey = options.clientKey;
    this.#agentToken = options.agentToken;
    this.#fetch = options.fetchFn ?? fetch;
  }

  get<T>(path: string): Promise<T> {
    return this.#request('GET', path);
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.#request('POST', path, body ? JSON.stringify(body) : undefined);
  }

  patch<T>(path: string, body: unknown): Promise<T> {
    return this.#request('PATCH', path, JSON.stringify(body));
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.#request('PUT', path, JSON.stringify(body));
  }

  async #request<T>(method: string, path: string, body?: string): Promise<T> {
    const url = new URL(path, this.#baseUrl);
    // Una ruta como `//otro` cambiaría de servidor y se llevaría el token.
    if (url.origin !== this.#baseUrl.origin) throw new Error(`Ruta fuera de la API en ${method}: no se ha llamado`);
    let res: Response;
    let text: string;
    try {
      res = await this.#fetch(url, {
        method,
        headers: {
          'x-client-key': this.#clientKey,
          authorization: `Bearer ${this.#agentToken}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body,
        // Seguir una redirección reenviaría las credenciales a su destino.
        redirect: 'manual',
      });
      text = (await res.text()).replaceAll(this.#agentToken, '[oculto]');
    } catch (err) {
      // El error original puede repetir las cabeceras: solo se conserva su código.
      const code = (err as { cause?: { code?: unknown } }).cause?.code;
      throw new Error(`Sin conexión con la API en ${method} ${path}${typeof code === 'string' ? ` (${code})` : ''}`);
    }
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`API ${res.status} on ${method} ${path}: respondió con una redirección y no se sigue`);
    }
    if (!res.ok) throw apiError(res.status, text, method, path);
    // La API responde 200 sin cuerpo cuando un recurso no existe aún: se trata
    // como `null`. Un cuerpo que no es JSON sí es un error.
    return (text.trim() === '' ? null : JSON.parse(text)) as T;
  }
}
