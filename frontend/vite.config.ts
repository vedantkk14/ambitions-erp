import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import tailwindConfig from "./tailwind.config";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "VITE_");
  return {
    plugins: [react()],
    css: { postcss: { plugins: [tailwindcss(tailwindConfig), autoprefixer()] } },
    server: { proxy: { "/api": { target: env.VITE_API_URL || "http://127.0.0.1:8000", changeOrigin: false } } },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (/[\\/]node_modules[\\/](recharts|d3-|victory-vendor)/.test(id)) return "charts";
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react";
            if (/[\\/]node_modules[\\/]@radix-ui[\\/]/.test(id)) return "primitives";
            return undefined;
          },
        },
      },
    },
  };
});
