// La API solo escucha en local (DEC-010) y la clave de la web nunca llega al navegador.
export const apiBaseUrl = () => process.env.API_URL ?? "http://127.0.0.1:4000"
export const clientKeyHeader = () => ({ "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" })
