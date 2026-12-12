import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The landing page and the app share one host. The app owns /assets, so the page keeps its own folder.
  build: { assetsDir: "landing-assets" },
  server: {
    port: 5187,
  },
});
