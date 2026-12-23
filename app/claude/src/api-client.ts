// Único acceso del plugin al sistema: la API de FindWork (DEC-016).
// Sin acceso a la BD ni a credenciales de correo.
export interface ApiClientOptions {
  baseUrl: string;
  clientKey: string;
  fetchFn?: typeof fetch;
}

// Incluye el mensaje de la API (p. ej. el motivo de un 409 del Centro de
// búsqueda) para que el agente pueda explicárselo a la persona.
async function apiError(res: Response, method: string, path: string): Promise<Error> {
  let detail = '';
  try {
    const body = (await res.json()) as { message?: unknown };
    if (body?.message) detail = `: ${typeof body.message === 'string' ? body.message : JSON.stringify(body.message)}`;
  } catch {
    // cuerpo vacío o no JSON
  }
  return new Error(`API ${res.status} on ${method} ${path}${detail}`);
}

// La API responde 200 sin cuerpo cuando un recurso no existe aún (p. ej.
// GET /profile/preferences sin preferencias): se trata como `null`, no como
// error. Un cuerpo que no es JSON sí sigue siendo un error.
async function parseBody<T>(res: Response): Promise<T> {
  const text = await res.text();
  return (text.trim() === '' ? null : JSON.parse(text)) as T;
}

export class ApiClient {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: ApiClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async get<T>(path: string): Promise<T> {
    const res = await this.fetchFn(new URL(path, this.options.baseUrl), {
      headers: { 'x-client-key': this.options.clientKey },
    });
    if (!res.ok) {
      throw await apiError(res, 'GET', path);
    }
    return parseBody<T>(res);
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    const res = await this.fetchFn(new URL(path, this.options.baseUrl), {
      method: 'POST',
      headers: {
        'x-client-key': this.options.clientKey,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      throw await apiError(res, 'POST', path);
    }
    return parseBody<T>(res);
  }

  async patch<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetchFn(new URL(path, this.options.baseUrl), {
      method: 'PATCH',
      headers: { 'x-client-key': this.options.clientKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw await apiError(res, 'PATCH', path);
    }
    return parseBody<T>(res);
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetchFn(new URL(path, this.options.baseUrl), {
      method: 'PUT',
      headers: { 'x-client-key': this.options.clientKey, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw await apiError(res, 'PUT', path);
    }
    return parseBody<T>(res);
  }
}
