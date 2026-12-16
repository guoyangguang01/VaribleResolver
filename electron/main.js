import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
} from "electron";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yauzl from "yauzl";
import { assertInsideRoot } from "./projectPaths.js";
import { checkRunTargets, runProgram } from "./processRunner.js";
import { resolveSoftwareDirectory } from "./platform.js";
import {
  createProjectPackageBuffer,
  extractProjectPackage,
  readProjectPackage,
} from "./projectPackage.js";
import {
  createProjectRunWorkspace,
  prepareProjectRunWorkspace,
} from "./runWorkspace.js";
import {
  restoreProjectBackupTransaction,
  saveProjectTransaction,
} from "./projectSave.js";
import { listFilesRelative } from "./fileListing.js";
import { createDiagnosticsReport } from "./diagnostics.js";
import { acquireProjectRunLock } from "./runLock.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const softwareDirectory = resolveSoftwareDirectory({
  platform: process.platform,
  execPath: process.execPath,
  environment: process.env,
});
const activeProgramRuns = new Map();
const activeProjectRunLocks = new Map();

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_AWC_BYTES = 64 * 1024 * 1024;
const MAX_AWC_ENTRIES = 2000;
const PROJECT_SCHEMA_VERSION = 5;
const AWC_TEXT_EXTENSIONS = new Set([
  ".aw",
  ".ccl",
  ".config",
  ".cse",
  ".csv",
  ".ini",
  ".json",
  ".py",
  ".txt",
  ".wbjn",
]);
const AWC_BINARY_EXTENSIONS = new Set([
  ".bmp",
  ".dll",
  ".exe",
  ".gif",
  ".ico",
  ".jpeg",
  ".jpg",
  ".pdf",
  ".png",
  ".rar",
  ".7z",
  ".zip",
]);

let mainWindow = null;
let hasUnsavedChanges = false;
let forceClose = false;
let closePromptOpen = false;

function wantsProjectCli(arguments_) {
  return arguments_.some(
    (argument) =>
      argument === "--project" ||
      argument.startsWith("--project=") ||
      argument === "--set" ||
      argument.startsWith("--set=") ||
      argument === "--request" ||
      argument.startsWith("--request=") ||
      argument === "--help" ||
      argument === "-h",
  );
}

function projectCliArguments() {
  const arguments_ = process.argv.slice(1);
  if (!app.isPackaged && arguments_[0] === ".") {
    return arguments_.slice(1);
  }
  return arguments_;
}

function projectCliScript() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "cli", "run-project.mjs")
    : path.resolve(currentDirectory, "..", "dist-cli", "run-project.mjs");
}

function writeProcessOutput(stream, method) {
  stream.on("data", (chunk) => {
    try {
      process[method].write(chunk);
    } catch {
      // The external caller may have closed its output pipe.
    }
  });
}

async function runProjectCli(arguments_) {
  const cliScript = projectCliScript();
  await fs.access(cliScript);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cliScript, ...arguments_], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    writeProcessOutput(child.stdout, "stdout");
    writeProcessOutput(child.stderr, "stderr");
    child.once("error", (error) => {
      console.error(`无法启动工程执行工具：${error.message}`);
      resolve(1);
    });
    child.once("close", (exitCode) => {
      resolve(exitCode ?? 1);
    });
  });
}

function windowBackgroundColor() {
  return nativeTheme.shouldUseDarkColors ? "#14171c" : "#f3f5f7";
}

async function readTextFile(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new Error("文件路径不能为空。");
  }
  const absolutePath = path.resolve(filePath);
  const stat = await fs.stat(absolutePath);
  if (!stat.isFile()) throw new Error(`不是文件：${absolutePath}`);
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`文件超过 32 MB：${absolutePath}`);
  }
  const buffer = await fs.readFile(absolutePath);
  if (buffer.includes(0)) {
    throw new Error(`检测到二进制内容：${absolutePath}`);
  }
  return {
    path: absolutePath,
    name: path.basename(absolutePath),
    content: buffer.toString("utf8"),
    size: stat.size,
    modifiedAt: stat.mtimeMs,
  };
}

function isAwcTextEntry(fileName) {
  const normalized = fileName.replace(/\\/g, "/").toLowerCase();
  const baseName = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (baseName === "hdc.xml" || baseName === "gsp.xml") return true;
  if (normalized.includes("/resources/") || normalized.startsWith("resources/")) {
    return !AWC_BINARY_EXTENSIONS.has(path.extname(baseName));
  }
  if (/(^|\/)gsp\/[^/]+$/.test(normalized)) {
    return !AWC_BINARY_EXTENSIONS.has(path.extname(baseName));
  }
  return AWC_TEXT_EXTENSIONS.has(path.extname(baseName));
}

function readAwcEntries(archivePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(
      archivePath,
      { lazyEntries: true },
      (openError, archive) => {
        if (openError || !archive) {
          reject(openError ?? new Error("无法打开 ZIP 中央目录。"));
          return;
        }
        const entries = [];
        const ignoredEntries = [];
        let totalBytes = 0;
        let settled = false;
        const fail = (error) => {
          if (settled) return;
          settled = true;
          archive.close();
          reject(error);
        };
        archive.on("error", fail);
        archive.on("entry", (entry) => {
          const normalizedPath = entry.fileName.replace(/\\/g, "/");
          if (normalizedPath.endsWith("/")) {
            archive.readEntry();
            return;
          }
          if (normalizedPath.split("/").includes("..")) {
            ignoredEntries.push({
              archivePath: normalizedPath,
              reason: "unsupported",
              detail: "路径包含父目录跳转，已跳过。",
            });
            archive.readEntry();
            return;
          }
          if (!isAwcTextEntry(normalizedPath)) {
            const baseName =
              normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1);
            const binary = AWC_BINARY_EXTENSIONS.has(
              path.extname(baseName).toLowerCase(),
            );
            ignoredEntries.push({
              archivePath: normalizedPath,
              reason: binary ? "binary" : "unsupported",
              detail: binary ? "二进制或预览资源未导入工程。" : "文件类型未纳入转换。",
            });
            archive.readEntry();
            return;
          }
          if (entries.length >= MAX_AWC_ENTRIES) {
            fail(new Error(`AWC 文本条目过多：${entries.length}`));
            return;
          }
          if (entry.uncompressedSize > MAX_FILE_BYTES) {
            fail(new Error(`AWC 条目超过 32 MB：${normalizedPath}`));
            return;
          }
          totalBytes += entry.uncompressedSize;
          if (totalBytes > MAX_AWC_BYTES) {
            fail(new Error("AWC 解压后文本超过 64 MB。"));
            return;
          }
          archive.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) {
              fail(
                streamError ??
                  new Error(`无法读取 AWC 条目：${normalizedPath}`),
              );
              return;
            }
            const chunks = [];
            stream.on("data", (chunk) => chunks.push(chunk));
            stream.once("error", fail);
            stream.once("end", () => {
              if (settled) return;
              const buffer = Buffer.concat(chunks);
              if (!buffer.includes(0)) {
                entries.push({
                  path: normalizedPath,
                  content: buffer.toString("utf8"),
                  size: buffer.length,
                });
              } else {
                ignoredEntries.push({
                  archivePath: normalizedPath,
                  reason: "binary",
                  detail: "检测到二进制内容，已跳过。",
                });
              }
              archive.readEntry();
            });
          });
        });
        archive.once("end", () => {
          if (settled) return;
          settled = true;
          archive.close();
          if (entries.length === 0) {
            reject(new Error("AWC 压缩包中没有可读取的文本文件。"));
            return;
          }
          resolve({ entries, ignoredEntries });
        });
        archive.readEntry();
      },
    );
  });
}

function createWindow() {
  hasUnsavedChanges = false;
  forceClose = false;
  closePromptOpen = false;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 680,
    show: false,
    backgroundColor: windowBackgroundColor(),
    title: "Program Studio",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(currentDirectory, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(
      path.join(currentDirectory, "..", "dist", "index.html"),
    );
  }

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on("close", async (event) => {
    if (!hasUnsavedChanges || forceClose) return;
    event.preventDefault();
    if (closePromptOpen) return;
    closePromptOpen = true;
    const result = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      title: "未保存的更改",
      message: "当前工程包含未保存的更改。",
      detail: "关闭客户端将丢失这些更改。",
      buttons: ["返回应用", "放弃更改并退出"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    closePromptOpen = false;
    if (result.response === 1 && mainWindow && !mainWindow.isDestroyed()) {
      forceClose = true;
      mainWindow.close();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

ipcMain.on("client:set-dirty", (_event, dirty) => {
  hasUnsavedChanges = Boolean(dirty);
});

ipcMain.on("client:set-theme", (_event, preference) => {
  if (
    preference !== "system" &&
    preference !== "light" &&
    preference !== "dark"
  ) {
    return;
  }
  nativeTheme.themeSource = preference;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(windowBackgroundColor());
  }
});

ipcMain.handle("client:select-files", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "选择程序输入文件",
    properties: ["openFile", "multiSelections"],
  });
  if (result.canceled) return [];
  return Promise.all(result.filePaths.map(readTextFile));
});

ipcMain.handle("client:read-files", async (_event, filePaths) => {
  if (!Array.isArray(filePaths)) throw new Error("文件路径列表无效。");
  return Promise.all(filePaths.map(readTextFile));
});

ipcMain.handle("client:open-awc-project", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "导入 AWC 工程包",
    buttonLabel: "导入",
    filters: [
      { name: "AWC 工程包", extensions: ["awc"] },
      { name: "ZIP 压缩包", extensions: ["zip"] },
    ],
    properties: ["openFile"],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const archivePath = path.resolve(result.filePaths[0]);
  let archive;
  try {
    archive = await readAwcEntries(archivePath);
  } catch (error) {
    throw new Error(
      `无法读取 AWC 压缩包：${
        error instanceof Error ? error.message : archivePath
      }`,
    );
  }
  return {
    sourcePath: archivePath,
    name: path.basename(archivePath),
    entries: archive.entries,
    ignoredEntries: archive.ignoredEntries,
  };
});

ipcMain.handle("client:import-project-package", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "导入 Program Studio 工程包",
    buttonLabel: "导入",
    filters: [
      { name: "Program Studio 工程包", extensions: ["pspkg"] },
    ],
    properties: ["openFile"],
  });
  if (result.canceled || !result.filePaths[0]) return null;

  const packageData = await readProjectPackage(
    path.resolve(result.filePaths[0]),
  );
  const destination = await dialog.showOpenDialog(mainWindow, {
    title: "选择工程解包位置",
    buttonLabel: "解包到此目录",
    properties: ["openDirectory", "createDirectory"],
  });
  if (destination.canceled || !destination.filePaths[0]) return null;

  const projectDirectory = await extractProjectPackage(
    packageData,
    path.resolve(destination.filePaths[0]),
  );
  return readProjectDirectory(projectDirectory);
});

ipcMain.handle("client:export-project-package", async (_event, projectPath) => {
  if (typeof projectPath !== "string" || !projectPath.trim()) {
    throw new Error("只有已保存工程可以导出工程包。");
  }
  const projectDirectory = path.resolve(projectPath);
  const manifest = JSON.parse(
    await fs.readFile(path.join(projectDirectory, "project.json"), "utf8"),
  );
  const safeName = String(manifest?.name ?? path.basename(projectDirectory))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "导出 Program Studio 工程包",
    buttonLabel: "导出",
    defaultPath: path.join(
      path.dirname(projectDirectory),
      `${safeName || "program-studio-project"}.pspkg`,
    ),
    filters: [
      { name: "Program Studio 工程包", extensions: ["pspkg"] },
    ],
  });
  if (result.canceled || !result.filePath) return null;

  const packagePath = result.filePath.toLowerCase().endsWith(".pspkg")
    ? result.filePath
    : `${result.filePath}.pspkg`;
  const { buffer, metadata } = await createProjectPackageBuffer(
    projectDirectory,
    { packagePath },
  );
  await fs.writeFile(packagePath, buffer);
  return {
    path: packagePath,
    name: metadata.name,
    size: buffer.length,
  };
});

ipcMain.handle("client:write-files", async (_event, files) => {
  if (!Array.isArray(files)) throw new Error("文件列表无效。");
  const written = [];
  for (const file of files) {
    if (
      !file ||
      typeof file.path !== "string" ||
      typeof file.content !== "string"
    ) {
      throw new Error("文件写入参数无效。");
    }
    const absolutePath = path.resolve(file.path);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, file.content, "utf8");
    written.push(absolutePath);
  }
  return written;
});

ipcMain.handle("client:save-project", async (_event, payload, options) => {
  if (
    !payload ||
    typeof payload.folderName !== "string" ||
    !payload.manifest ||
    !payload.launch ||
    !payload.parameters ||
    !payload.outputs ||
    !Array.isArray(payload.files)
  ) {
    throw new Error("工程目录数据无效。");
  }
  const safeFolderName = payload.folderName
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  if (!safeFolderName) throw new Error("工程目录名称无效。");

  const mode = options?.mode === "save" ? "save" : "saveAs";
  const sourceDirectory =
    typeof options?.sourcePath === "string" && options.sourcePath.trim()
      ? path.resolve(options.sourcePath)
      : undefined;
  if (mode === "save") {
    if (typeof options.path !== "string" || !options.path.trim()) {
      throw new Error("原位保存需要有效的工程目录路径。");
    }
    return saveProjectTransaction({
      payload,
      mode: "save",
      projectDirectory: path.resolve(options.path),
      sourceDirectory,
    });
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: "选择工程保存位置",
    buttonLabel: "保存到此目录",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return saveProjectTransaction({
    payload,
    mode: "saveAs",
    parentDirectory: path.resolve(result.filePaths[0]),
    folderName: safeFolderName,
    sourceDirectory,
  });
});

ipcMain.handle("client:restore-project-backup", async (_event, projectPath) => {
  if (typeof projectPath !== "string" || !projectPath.trim()) {
    throw new Error("只有已保存工程可以恢复上一版本备份。");
  }
  const directory = path.resolve(projectPath);
  await restoreProjectBackupTransaction(directory);
  return readProjectDirectory(directory);
});

async function readProjectDirectory(projectDirectory) {
  const manifestPath = path.join(projectDirectory, "project.json");
  const launchPath = path.join(projectDirectory, "launch.json");
  const parametersPath = path.join(projectDirectory, "parameters.json");
  const outputsPath = path.join(projectDirectory, "outputs.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  if (
    manifest?.schema !== "program-studio-folder-project" ||
    manifest?.schemaVersion !== PROJECT_SCHEMA_VERSION
  ) {
    throw new Error(
      `当前工程格式不受支持，仅支持 Program Studio 工程版本 ${PROJECT_SCHEMA_VERSION}。`,
    );
  }
  if (!Array.isArray(manifest.files)) {
    throw new Error("project.json 缺少 files 文件清单。");
  }
  const [launchSource, parametersSource, outputsSource] = await Promise.all([
    fs.readFile(launchPath, "utf8"),
    fs.readFile(parametersPath, "utf8"),
    fs.readFile(outputsPath, "utf8"),
  ]);
  const files = await Promise.all(
    manifest.files.map(async (entry) => {
      const storedPath = entry?.path;
      if (!entry || typeof storedPath !== "string") {
        throw new Error("工程文件清单条目无效。");
      }
      const filePath = path.resolve(projectDirectory, storedPath);
      assertInsideRoot(
        filePath,
        projectDirectory,
        `工程文件路径越界：${storedPath}`,
      );
      return {
        path: storedPath,
        content: (await fs.readFile(filePath)).toString("utf8"),
      };
    }),
  );
  return {
    folderPath: projectDirectory,
    manifest,
    launch: JSON.parse(launchSource),
    parameters: JSON.parse(parametersSource),
    outputs: JSON.parse(outputsSource),
    files,
  };
}

function defaultProjectDirectory() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "default-project")
    : path.resolve(currentDirectory, "..", "default-project");
}

ipcMain.handle("client:open-project", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "打开 Program Studio 工程",
    buttonLabel: "打开工程",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  return readProjectDirectory(path.resolve(result.filePaths[0]));
});

ipcMain.handle("client:open-default-project", async () => {
  return readProjectDirectory(defaultProjectDirectory());
});

ipcMain.handle("client:create-run-workspace", async (_event, projectPath) => {
  if (typeof projectPath !== "string" || !projectPath.trim()) {
    throw new Error("工程目录不能为空。");
  }
  const workspace = await createProjectRunWorkspace(
    path.resolve(projectPath),
  );
  return { ...workspace, softwareDirectory };
});

ipcMain.handle("client:prepare-run-workspace", async (_event, runPath) => {
  if (typeof runPath !== "string" || !runPath.trim()) {
    throw new Error("运行工作区不能为空。");
  }
  const workspace = await prepareProjectRunWorkspace(
    path.resolve(runPath),
    { softwareDirectory },
  );
  return { ...workspace, softwareDirectory };
});

function normalizeProgramRequest(request) {
  if (!request || typeof request.program !== "string" || !request.program.trim()) {
    throw new Error("程序路径不能为空。");
  }
  const args = Array.isArray(request.args)
    ? request.args.map((argument) => String(argument))
    : [];
  const cwd =
    typeof request.cwd === "string" && request.cwd.trim()
      ? path.resolve(request.cwd)
      : undefined;
  const mode =
    request.mode === "shell" ? "shell" : "direct";
  const requestId =
    typeof request.requestId === "string" && request.requestId.trim()
      ? request.requestId.trim()
      : undefined;
  let timeoutMs;
  if (request.timeoutMs !== undefined) {
    if (
      typeof request.timeoutMs !== "number" ||
      !Number.isFinite(request.timeoutMs) ||
      request.timeoutMs < 1
    ) {
      throw new Error("超时时间必须是大于 0 的毫秒数。");
    }
    timeoutMs = request.timeoutMs;
  }
  const environment =
    request.environment &&
    typeof request.environment === "object" &&
    !Array.isArray(request.environment)
      ? Object.fromEntries(
          Object.entries(request.environment).map(([key, value]) => [
            key,
            String(value),
          ]),
        )
      : {};
  return {
    mode,
    program: request.program.trim(),
    args,
    cwd,
    environment,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(requestId ? { requestId } : {}),
  };
}

ipcMain.handle("client:check-run-targets", async (_event, request) => {
  await checkRunTargets(normalizeProgramRequest(request));
});

ipcMain.handle("client:run-program", async (_event, request) => {
  const normalized = normalizeProgramRequest(request);
  const { requestId, ...programRequest } = normalized;
  const controller = new AbortController();
  if (requestId) {
    if (activeProgramRuns.has(requestId)) {
      throw new Error(`运行请求标识重复：${requestId}`);
    }
    activeProgramRuns.set(requestId, controller);
  }
  try {
    return await runProgram({
      ...programRequest,
      signal: controller.signal,
    });
  } finally {
    if (requestId && activeProgramRuns.get(requestId) === controller) {
      activeProgramRuns.delete(requestId);
    }
  }
});

ipcMain.handle("client:cancel-program", async (_event, requestId) => {
  if (typeof requestId !== "string") return false;
  const controller = activeProgramRuns.get(requestId);
  if (!controller) return false;
  controller.abort();
  return true;
});

ipcMain.handle("client:list-files", async (_event, request) => {
  if (!request || typeof request.root !== "string" || !request.root.trim()) {
    throw new Error("文件枚举目录不能为空。");
  }
  return listFilesRelative(path.resolve(request.root), {
    recursive: request.recursive === true,
  });
});

ipcMain.handle("client:acquire-run-lock", async (_event, projectPath) => {
  if (typeof projectPath !== "string" || !projectPath.trim()) {
    throw new Error("运行锁需要有效的工程目录。");
  }
  const lock = await acquireProjectRunLock(path.resolve(projectPath), {
    purpose: "desktop",
  });
  activeProjectRunLocks.set(lock.token, lock);
  return lock.token;
});

ipcMain.handle("client:release-run-lock", async (_event, token) => {
  if (typeof token !== "string") return false;
  const lock = activeProjectRunLocks.get(token);
  if (!lock) return false;
  activeProjectRunLocks.delete(token);
  await lock.release();
  return true;
});

ipcMain.handle("client:export-diagnostics", async (_event, projectPath) => {
  const projectDirectory =
    typeof projectPath === "string" && projectPath.trim()
      ? path.resolve(projectPath)
      : null;
  let project = null;
  if (projectDirectory) {
    const readJson = async (name) => {
      try {
        return JSON.parse(
          await fs.readFile(path.join(projectDirectory, name), "utf8"),
        );
      } catch {
        return null;
      }
    };
    const manifest = await readJson("project.json");
    const before = await readJson("run/parameter-values-before.json");
    const after = await readJson("run/parameter-values-after.json");
    let backupAvailable = false;
    try {
      await fs.access(`${projectDirectory}.program-studio-backup`);
      backupAvailable = true;
    } catch {
      backupAvailable = false;
    }
    const runtime = after?.runtime ?? null;
    project = {
      schemaVersion:
        typeof manifest?.schemaVersion === "number"
          ? manifest.schemaVersion
          : undefined,
      fileCount: Array.isArray(manifest?.files)
        ? manifest.files.length
        : undefined,
      backupAvailable,
      lastRun: runtime
        ? {
            status: runtime.status,
            exitCode: runtime.exitCode ?? null,
            durationMs: runtime.durationMs,
            outputStatus:
              typeof after?.outputStatus === "string"
                ? after.outputStatus
                : undefined,
            outputContracts: Array.isArray(after?.outputContracts)
              ? after.outputContracts.length
              : undefined,
          }
        : before
          ? { status: "notFinished" }
          : null,
    };
  }
  const report = createDiagnosticsReport({
    appVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    electronVersion: process.versions.electron,
    chromeVersion: process.versions.chrome,
    nodeVersion: process.versions.node,
    softwareDirectory,
    projectDirectory,
    project,
  });
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);
  const result = await dialog.showSaveDialog(mainWindow, {
    title: "导出 Program Studio 诊断信息",
    buttonLabel: "导出",
    defaultPath: path.join(
      app.getPath("documents"),
      `program-studio-diagnostics-${stamp}.json`,
    ),
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (result.canceled || !result.filePath) return null;
  await fs.writeFile(
    result.filePath,
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );
  return {
    path: result.filePath,
    name: path.basename(result.filePath),
  };
});

const cliArguments = projectCliArguments();

app.whenReady().then(async () => {
  if (wantsProjectCli(cliArguments)) {
    const exitCode = await runProjectCli(cliArguments).catch((error) => {
      console.error(
        error instanceof Error ? error.stack ?? error.message : error,
      );
      return 1;
    });
    app.exit(exitCode);
    return;
  }

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
