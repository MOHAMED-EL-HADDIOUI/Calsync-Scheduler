import path from "node:path";
import express from "express";
import type { Express } from "express";
import type { Server } from "node:http";
import { createServer as createViteServer } from "vite";
export async function setupVite(app: Express, server: Server) {
  const vite = await createViteServer({ server: { middlewareMode: true, hmr: { server } }, appType: "spa", configFile: path.resolve(process.cwd(), "vite.config.ts") });
  app.use(vite.middlewares);
  return vite;
}
export function serveStatic(app: Express) {
  const staticPath = path.resolve(process.cwd(), "dist", "public");
  app.use(express.static(staticPath));
  app.get("*", (_req, res) => res.sendFile(path.join(staticPath, "index.html")));
}
