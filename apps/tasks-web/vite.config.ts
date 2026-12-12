import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// In development the same split as production's Caddy: Tasks' own API for records and
// files, the shared account service for everything about the account.
const TASKS_API = "http://127.0.0.1:8083";
export default defineConfig(({ mode }) => {
  const ACCOUNTS = loadEnv(mode, ".", "ACCOUNTS_").ACCOUNTS_DEV_URL || "http://127.0.0.1:8090";
  return {
  plugins: [react(), tailwindcss()],
  worker: { format: "es" },
  server: {
    port: 5183,
    proxy: {
      "/api/records": TASKS_API,
      "/api/blobs": TASKS_API,
      "/api/reminders": TASKS_API,
      "/api/push": TASKS_API,
      "/api/health": TASKS_API,
      "/api": ACCOUNTS,
    },
  },
  };
});
