// Reglas de los adjuntos del chat (la API vuelve a comprobarlas).
export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** Lo que se puede añadir a los ya elegidos, y por qué se descarta el resto. */
export function pickFiles(current: File[], incoming: File[]) {
  const files = [...current];
  let rejected: string | null = null;
  for (const file of incoming) {
    if (file.size > MAX_ATTACHMENT_BYTES) rejected = `«${file.name}» pesa más de 5 MB`;
    else if (!/\.(jpe?g|png|pdf|txt|md)$/i.test(file.name)) rejected = `«${file.name}»: solo imágenes JPEG o PNG, PDF y texto`;
    else if (files.length >= MAX_ATTACHMENTS) rejected = `Como mucho ${MAX_ATTACHMENTS} archivos por mensaje`;
    else files.push(file);
  }
  return { files, rejected };
}
