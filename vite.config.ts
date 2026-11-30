import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// vite dev와 vite preview 모두 Worker를 로컬 workerd에서 실행하고 wrangler.jsonc의 바인딩(D1)을 붙인다.
export default defineConfig({
  plugins: [react(), cloudflare({ viteEnvironment: { name: "worker" } })],
  environments: {
    worker: { build: { sourcemap: true } },
  },
});
