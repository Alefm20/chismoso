import type { NextConfig } from "next";

// Los enlaces de invitación y de contraseña llevan un token de un solo uso en la dirección.
const TOKEN_PAGES = ["/invitacion", "/recuperar/:path*"];

const nextConfig: NextConfig = {
  // Para app/web/Dockerfile: .next/standalone lleva solo lo que se usa.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // En desarrollo Next escribe las peticiones y los argumentos de las acciones: ahí irían
  // esos tokens y las contraseñas. En producción no registra ninguna de las dos cosas.
  logging: {
    serverFunctions: false,
    incomingRequests: { ignore: [/\/invitacion/, /\/recuperar/] },
  },
  async headers() {
    // Que la dirección con el token no salga a ningún otro sitio.
    return TOKEN_PAGES.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] }));
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
