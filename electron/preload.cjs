const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("programStudio", {
  isDesktop: true,
  platform: process.platform,
  selectFiles: () => ipcRenderer.invoke("client:select-files"),
  readFiles: (filePaths) =>
    ipcRenderer.invoke("client:read-files", filePaths),
  openAwcProject: () =>
    ipcRenderer.invoke("client:open-awc-project"),
  importProjectPackage: () =>
    ipcRenderer.invoke("client:import-project-package"),
  exportProjectPackage: (projectPath) =>
    ipcRenderer.invoke("client:export-project-package", projectPath),
  writeFiles: (files) => ipcRenderer.invoke("client:write-files", files),
  saveProject: (payload, options) =>
    ipcRenderer.invoke("client:save-project", payload, options),
  openProject: () => ipcRenderer.invoke("client:open-project"),
  openDefaultProject: () =>
    ipcRenderer.invoke("client:open-default-project"),
  createRunWorkspace: (projectPath) =>
    ipcRenderer.invoke("client:create-run-workspace", projectPath),
  prepareRunWorkspace: (runPath) =>
    ipcRenderer.invoke("client:prepare-run-workspace", runPath),
  checkRunTargets: (request) =>
    ipcRenderer.invoke("client:check-run-targets", request),
  runProgram: (request) =>
    ipcRenderer.invoke("client:run-program", request),
  cancelProgram: (requestId) =>
    ipcRenderer.invoke("client:cancel-program", requestId),
  listFiles: (request) => ipcRenderer.invoke("client:list-files", request),
  restoreProjectBackup: (projectPath) =>
    ipcRenderer.invoke("client:restore-project-backup", projectPath),
  exportDiagnostics: (projectPath) =>
    ipcRenderer.invoke("client:export-diagnostics", projectPath),
  acquireRunLock: (projectPath) =>
    ipcRenderer.invoke("client:acquire-run-lock", projectPath),
  releaseRunLock: (token) =>
    ipcRenderer.invoke("client:release-run-lock", token),
  setDirty: (dirty) => ipcRenderer.send("client:set-dirty", Boolean(dirty)),
  setTheme: (preference) =>
    ipcRenderer.send("client:set-theme", preference),
});
