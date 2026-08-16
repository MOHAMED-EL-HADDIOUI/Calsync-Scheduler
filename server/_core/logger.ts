import fs from "fs";
import path from "path";

type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

const minimumLevel: LogLevel = (process.env.LOG_LEVEL as LogLevel) || "info";

const logDir = (process.env.LOG_DIR ?? path.join(process.cwd(), "logs")).trim();

let fileStream: fs.WriteStream | null = null;

function ensureStream(): fs.WriteStream | null {
  if (fileStream) return fileStream;
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fileStream = fs.createWriteStream(path.join(logDir, "server.log"), { flags: "a" });
    fileStream.on("error", () => {
      fileStream = null;
    });
    return fileStream;
  } catch {
    // Never let logging take down the server; fall back to stdout only.
    return null;
  }
}

export interface LogEvent {
  level: LogLevel;
  message: string;
  [key: string]: unknown;
}

export function log(level: LogLevel, message: string, fields: Record<string, unknown> = {}) {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[minimumLevel]) return;
  const event: LogEvent = { ts: new Date().toISOString(), level, message, ...fields };
  const line = JSON.stringify(event);
  // stdout keeps dev ergonomics; the file stream gives ops a persistent audit trail.
  // eslint-disable-next-line no-console
  console.log(line);
  ensureStream()?.write(`${line}\n`);
}

export const logger = {
  debug: (message: string, fields?: Record<string, unknown>) => log("debug", message, fields),
  info: (message: string, fields?: Record<string, unknown>) => log("info", message, fields),
  warn: (message: string, fields?: Record<string, unknown>) => log("warn", message, fields),
  error: (message: string, fields?: Record<string, unknown>) => log("error", message, fields),
};
