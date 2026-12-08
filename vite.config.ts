import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    target: "es2020",
    rollupOptions: {
      // 메인 캔버스 + NAI 팝업 창(별도 윈도우) 두 진입점.
      input: {
        index: "index.html",
        nai: "nai.html",
      },
    },
  },
});
