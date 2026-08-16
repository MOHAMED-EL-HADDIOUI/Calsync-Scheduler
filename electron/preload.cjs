const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("calsyncDesktop", {
  platform: process.platform,
  isDesktop: true,
});
