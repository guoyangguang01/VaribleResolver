/// <reference types="vite/client" />

interface DesktopFilePayload {
  path: string;
  name: string;
  content: string;
  size: number;
  modifiedAt: number;
}

interface DesktopAwcArchivePayload {
  sourcePath: string;
  name: string;
  entries: Array<{
    path: string;
    content: string;
    size: number;
  }>;
  ignoredEntries?: Array<{
    archivePath: string;
    reason: "binary" | "unsupported" | "unselected";
    detail: string;
  }>;
}

interface DesktopRunResult {
  status: "completed" | "failed" | "timedOut" | "cancelled";
  exitCode: number | null;
  signal: string | null;
  error: string | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
}

interface ProgramStudioApi {
  isDesktop: true;
  platform: string;
  selectFiles: () => Promise<DesktopFilePayload[]>;
  readFiles: (filePaths: string[]) => Promise<DesktopFilePayload[]>;
  openAwcProject: () => Promise<DesktopAwcArchivePayload | null>;
  importProjectPackage: () => Promise<unknown | null>;
  exportProjectPackage: (
    projectPath: string,
  ) => Promise<{ path: string; name: string; size: number } | null>;
  writeFiles: (
    files: Array<{ path: string; content: string }>,
  ) => Promise<string[]>;
  saveProject: (
    payload: unknown,
    options?: {
      mode?: "save" | "saveAs";
      path?: string;
      sourcePath?: string;
    },
  ) => Promise<{ path: string; name: string } | null>;
  openProject: () => Promise<unknown | null>;
  openDefaultProject: () => Promise<unknown>;
  createRunWorkspace: (
    projectPath: string,
  ) => Promise<{ path: string; softwareDirectory?: string }>;
  prepareRunWorkspace: (
    runPath: string,
  ) => Promise<{ path: string; softwareDirectory?: string }>;
  checkRunTargets: (request: {
    program: string;
    cwd?: string;
    environment?: Record<string, string>;
  }) => Promise<void>;
  runProgram: (request: {
    mode?: "direct" | "shell";
    program: string;
    args: string[];
    cwd?: string;
    environment?: Record<string, string>;
    timeoutMs?: number;
    requestId?: string;
  }) => Promise<DesktopRunResult>;
  cancelProgram: (requestId: string) => Promise<boolean>;
  listFiles: (request: {
    root: string;
    recursive?: boolean;
  }) => Promise<string[]>;
  restoreProjectBackup: (projectPath: string) => Promise<unknown>;
  exportDiagnostics: (
    projectPath: string | null,
  ) => Promise<{ path: string; name: string } | null>;
  acquireRunLock: (projectPath: string) => Promise<string>;
  releaseRunLock: (token: string) => Promise<boolean>;
  setDirty: (dirty: boolean) => void;
  setTheme: (preference: "system" | "light" | "dark") => void;
}

interface Window {
  programStudio?: ProgramStudioApi;
}
