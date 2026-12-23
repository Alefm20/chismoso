import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    // next-auth importa "next/server" sin extensión: Node solo no lo encuentra, Vite sí.
    server: { deps: { inline: ["next-auth"] } },
  },
});
