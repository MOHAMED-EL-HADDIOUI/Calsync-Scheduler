const { app, BrowserWindow, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");

const PORT = Number(process.env.CALSYNC_PORT || 3000);
const explicitTargetUrl = process.env.CALSYNC_DESKTOP_URL;
let runtimePort = PORT;
let targetUrl = explicitTargetUrl || `http://localhost:${runtimePort}`;
function normalizeDesktopUrl(value) {
  try {
    const url = new URL(value);
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return value;
  }
}
let serverProcess = null;

async function selectLocalPort() {
  if (explicitTargetUrl) return;
  for (let port = PORT; port < PORT + 50; port += 1) {
    const available = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (available) { runtimePort = port; targetUrl = `http://localhost:${runtimePort}`; return; }
  }
  throw new Error("No available CalSync port");
}

function isLocalUrl(value) {
  try {
    const url = new URL(value);
    return ["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

function waitForServer(url, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const probe = () => {
      const request = http.get(url, response => {
        response.resume();
        if (response.statusCode && response.statusCode >= 200 && response.statusCode < 400) return resolve();
        setTimeout(probe, 250);
      });
      request.on("error", () => {
        if (Date.now() - started >= timeoutMs) reject(new Error("ERR_CONNECTION_REFUSED"));
        else setTimeout(probe, 250);
      });
      request.setTimeout(1500, () => request.destroy());
    };
    probe();
  });
}

function startLocalServer() {
  if (!isLocalUrl(targetUrl)) return null;
  const serverLogPath = path.join(app.getPath("userData"), "server.log");
  const serverLogFd = fs.openSync(serverLogPath, "a");
  const projectRoot = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "..");
  const bundledServer = path.join(projectRoot, "dist", "index.js");
  if (app.isPackaged && fs.existsSync(bundledServer)) {
    serverProcess = spawn(process.execPath, [bundledServer], {
      cwd: projectRoot,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production", PORT: String(runtimePort) },
      windowsHide: true,
      stdio: ["ignore", serverLogFd, serverLogFd],
    });
  } else if (!app.isPackaged) {
    const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
    serverProcess = spawn(command, ["dev"], {
      cwd: projectRoot,
      env: { ...process.env, NODE_ENV: "development", PORT: String(runtimePort) },
      windowsHide: true,
      stdio: ["ignore", serverLogFd, serverLogFd],
    });
  }
  return serverProcess;
}

function showError(win, code, description) {
  const html = `<html><body style="font-family:system-ui;padding:40px;background:#f6f0e6;color:#26353b"><h1>CalSync ne peut pas charger l’interface</h1><p>Le serveur local est indisponible.</p><pre>${String(code)}: ${String(description)}</pre><button onclick="location.reload()">Réessayer</button></body></html>`;
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

async function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#f6f0e6",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  try {
    targetUrl = normalizeDesktopUrl(targetUrl);
    startLocalServer();
    await waitForServer(targetUrl);
    await win.loadURL(targetUrl);
  } catch (error) {
    const localIndex = app.isPackaged
      ? path.join(process.resourcesPath, "dist", "public", "index.html")
      : path.resolve(__dirname, "..", "dist", "public", "index.html");
    if (fs.existsSync(localIndex)) await win.loadFile(localIndex);
    else showError(win, "LOAD_FAILED", error instanceof Error ? error.message : "Unknown startup error");
  }
  return win;
}

app.whenReady().then(() => createMainWindow()).catch(error => console.error("CalSync startup failed", error));
app.on("before-quit", () => {
  if (serverProcess && !serverProcess.killed) serverProcess.kill();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});

module.exports = { isLocalUrl, waitForServer };
