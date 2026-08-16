import type { Express } from "express";
import { storageGetSignedUrl } from "../storage";
function isSafeKey(key: string) {
  return key.length > 0 && key.length <= 512 && !key.startsWith("/") && !key.includes("\\") && !key.includes("..") && /^[A-Za-z0-9/_-]+(\.[A-Za-z0-9_-]+)?$/.test(key);
}
function isSafeSignedUrl(value: string) {
  try { const url = new URL(value); return url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname)); } catch { return false; }
}
export function registerStorageProxy(app: Express) {
  app.get("/manus-storage/:key(*)", async (req, res) => {
    const key = String(req.params.key || "");
    if (!isSafeKey(key)) return res.status(400).json({ error: "Invalid storage key" });
    try {
      const url = await storageGetSignedUrl(key);
      if (!url || !isSafeSignedUrl(url)) return res.status(502).json({ error: "Storage unavailable" });
      return res.redirect(307, url);
    } catch {
      return res.status(404).json({ error: "Storage object unavailable" });
    }
  });
}
