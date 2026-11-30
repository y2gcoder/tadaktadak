import { copyFileSync, mkdirSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 로컬 D1 등 Worker 상태를 둘 디렉터리. 평소에는 .wrangler/state를 쓰고, scripts/smoke.sh는 실행마다 만든 임시 디렉터리를
// TADAK_PERSIST_DIR로 넘겨 개발 DB와 섞이지 않게 한다. wrangler d1 ... --persist-to에 같은 경로를 주면 같은 DB를 본다.
const persistDir = process.env.TADAK_PERSIST_DIR;

export default defineConfig(({ isPreview }) => {
  if (!isPreview) {
    // 고정 버전의 폰트와 저작권·OFL 고지 원문을 앱의 정적 자산으로 함께 제공한다.
    const galmuri = new URL(".", import.meta.resolve("galmuri/package.json"));
    const output = new URL("./public/fonts/galmuri/", import.meta.url);
    mkdirSync(output, { recursive: true });
    copyFileSync(new URL("dist/Galmuri11.woff2", galmuri), new URL("Galmuri11.woff2", output));
    copyFileSync(new URL("ofl.md", galmuri), new URL("ofl.md", output));
  }

  // vite dev와 vite preview 모두 Worker를 로컬 workerd에서 실행하고 wrangler.jsonc의 바인딩(D1)을 붙인다.
  return {
    plugins: [
      react(),
      tailwindcss(),
      cloudflare({ viteEnvironment: { name: "worker" }, persistState: persistDir ? { path: persistDir } : true }),
    ],
    environments: {
      worker: { build: { sourcemap: true } },
    },
  };
});
