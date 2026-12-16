import type {
  ProjectExecutionAdapter,
  ProjectProgramRequest,
  ProjectProgramResult,
} from "./projectExecution.ts";
import {
  assertInsideRoot,
} from "../../electron/projectPaths.js";

export interface DesktopExecutionAdapterOptions {
  writableRoot?: string;
}

export function createDesktopExecutionAdapter(
  api: ProgramStudioApi,
  options: DesktopExecutionAdapterOptions = {},
): ProjectExecutionAdapter {
  const writableRoot = options.writableRoot
    ? options.writableRoot
    : null;
  return {
    async readFile(filePath) {
      if (writableRoot) {
        assertInsideRoot(
          filePath,
          writableRoot,
          `路径不在生成工程内：${filePath}`,
        );
      }
      const [file] = await api.readFiles([filePath]);
      return file
        ? { path: file.path, content: file.content }
        : null;
    },
    writeFiles(files) {
      if (writableRoot) {
        for (const file of files) {
          assertInsideRoot(
            file.path,
            writableRoot,
            `路径不在生成工程内：${file.path}`,
          );
        }
      }
      return api.writeFiles(files);
    },
    async prepareRunWorkspace() {
      if (writableRoot) {
        await api.prepareRunWorkspace(writableRoot);
      }
    },
    async checkRunTargets(request) {
      await api.checkRunTargets({
        program: request.program,
        cwd: request.cwd,
        environment: request.environment,
      });
    },
    async listFiles(request) {
      if (writableRoot) {
        assertInsideRoot(
          request.root,
          writableRoot,
          `路径不在生成工程内：${request.root}`,
        );
      }
      return api.listFiles({
        root: request.root,
        recursive: request.recursive,
      });
    },
    async runProgram(request: ProjectProgramRequest) {
      if (request.signal?.aborted) {
        return {
          status: "cancelled",
          exitCode: null,
          signal: null,
          error: "程序运行已取消。",
          stdout: "",
          stderr: "",
          stdoutTruncated: false,
          stderrTruncated: false,
          durationMs: 0,
        } satisfies ProjectProgramResult;
      }
      const requestId = `program-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
      const cancel = () => {
        void api.cancelProgram(requestId);
      };
      request.signal?.addEventListener("abort", cancel, { once: true });
      try {
        return (await api.runProgram({
          mode: request.mode,
          program: request.program,
          args: request.args,
          cwd: request.cwd,
          environment: request.environment,
          timeoutMs: request.timeoutMs,
          requestId,
        })) as ProjectProgramResult;
      } finally {
        request.signal?.removeEventListener("abort", cancel);
      }
    },
  };
}
