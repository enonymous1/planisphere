import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// GitHub Pages project site: https://enonymous1.github.io/planisphere/
// The base must match the repository name or built asset URLs 404.
export default defineConfig({
  base: "/planisphere/",
  plugins: [react()],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
