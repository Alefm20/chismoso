import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

// Rutas que el navegador alcanza por redirección de un tercero y no pueden
// llevar X-Client-Key (p. ej. el callback OAuth de Google). Deben tener su
// propia protección (state anti-CSRF de un solo uso).
// Solo para métodos: el guard consulta únicamente el handler, nunca la clase.
export const Public = (): MethodDecorator => SetMetadata(IS_PUBLIC, true);
