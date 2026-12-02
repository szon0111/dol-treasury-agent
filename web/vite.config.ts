import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// In development the Hono server runs on 8080; these paths go to it.
const api = ["/treasury", "/proposals", "/backers", "/invoices", "/api", "/pay.md", "/healthz"];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: Object.fromEntries(api.map((p) => [p, "http://localhost:8080"])) },
  test: { environment: "jsdom", setupFiles: ["./src/test-setup.ts"] },
} as never);
