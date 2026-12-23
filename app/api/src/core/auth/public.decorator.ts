import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

// Ruta sin sesión de persona. La clave de cliente (X-Client-Key) se exige igual.
// Solo para métodos: los guards consultan el handler, nunca la clase.
export const Public = (): MethodDecorator => SetMetadata(IS_PUBLIC, true);
