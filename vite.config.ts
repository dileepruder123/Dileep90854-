import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Vite only prints the server banner and HMR errors — it never logs individual requests,
 * which makes a stalled page look like nothing is happening. This plugin writes one line
 * per request (status, method, path, duration) to the terminal that runs `npm run dev`,
 * so the dev server can actually be watched. Set `ANIMATE_REQUEST_LOG=0` to silence it.
 */
function requestLog(): Plugin {
  const enabled = process.env.ANIMATE_REQUEST_LOG !== "0";
  const skip = /^\/(@vite\/client|@react-refresh|node_modules\/\.vite|favicon\.ico)/;
  return {
    name: "animate-request-log",
    apply: "serve",
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use((req, res, next) => {
        const started = Date.now();
        const url = (req.url ?? "/").split("?")[0];
        res.on("finish", () => {
          if (skip.test(url)) return;
          const ms = Date.now() - started;
          const type = String(res.getHeader("content-type") ?? "");
          const wanted = /\.(t|j)sx?$|\.css$|\.json$|\.map$/.test(url);
          // Vite answers an unknown module with index.html + 200 through the SPA fallback,
          // which hides broken imports. Say so instead of printing a misleading "200".
          if (wanted && type.startsWith("text/html")) {
            server.config.logger.warn(`404 ${req.method ?? "GET"} ${url} ${ms}ms — no such module (served index.html)`);
            return;
          }
          const line = `${res.statusCode} ${req.method ?? "GET"} ${url} ${ms}ms`;
          if (res.statusCode >= 500) server.config.logger.error(line);
          else if (res.statusCode >= 400) server.config.logger.warn(line);
          else server.config.logger.info(line);
        });
        next();
      });
      server.config.logger.info("request log enabled — every request is printed below");
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [requestLog(), react(), tailwindcss(), viteSingleFile()],
  // The sandbox serves the dev server through a proxied preview host, so accept
  // *.e2b.app origins/hosts as well as localhost.
  server: {
    host: "0.0.0.0",
    allowedHosts: [".e2b.app", "localhost"],
    cors: true,
  },
  preview: {
    host: "0.0.0.0",
    allowedHosts: [".e2b.app", "localhost"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
