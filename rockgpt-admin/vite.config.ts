import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  base: "/__ROCKGPT_ADMIN_BASE__/",
  build: {
    outDir: path.resolve(__dirname, "../rockgpt-backend/admin-dist"),
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        entryFileNames: "assets/admin-[hash].js",
        chunkFileNames: "assets/admin-chunk-[hash].js",
        assetFileNames: "assets/admin-[hash][extname]",
      },
    },
  },
});
