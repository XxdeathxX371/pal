const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('palforgeDesktop', {
  isDesktop: true,
  platform: process.platform,
});
