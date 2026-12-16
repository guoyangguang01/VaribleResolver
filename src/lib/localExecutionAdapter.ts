import fs from "node:fs/promises";
import path from "node:path";
import {
  assertInsideRoot,
} from "../../electron/projectPaths.js";
import {
  checkRunTargets as checkProcessRunTargets,
  runProgram,
} from "../../electron/processRunner.js";
import { prepareProjectRunWorkspace } from "../../electron/runWorkspace.js";
import { listFilesRelative } from "../../electron/fileListing.js";
import type {
  ProjectExecutionAdapter,
  ProjectProgramRequest,
  ProjectProgramResult,
} from "./projectExecution.ts";

export interface LocalExecutionAdapterOptions {
  writableRoot?: string;
  softwareDirectory?: string;
}

function isMissingFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

export function createLocalExecutionAdapter(
  options: LocalExecutionAdapterOptions = {},
): ProjectExecutionAdapter {
  const writableRoot = options.writableRoot
    ? path.resolve(options.writableRoot)
    : null;
  const softwareDirectory = options.softwareDirectory
    ? path.resolve(options.softwareDirectory)
    : null;
  return {
    async readFile(filePath) {
      const targetPath = writableRoot
        ? assertInsideRoot(
            path.resolve(filePath),
            writableRoot,
            `路径不在生成工程内：${filePath}`,
          )
        : path.resolve(filePath);
      try {
        const buffer = await fs.readFile(targetPath);
        if (buffer.includes(0)) {
          throw new Error(`检测到二进制内容：${filePath}`);
        }
        return {
          path: filePath,
          content: buffer.toString("utf8"),
        };
      } catch (error) {
        if (isMissingFileError(error)) return null;
        throw error;
      }
    },
    async writeFiles(files) {
      const written: string[] = [];
      for (const file of files) {
        const targetPath = writableRoot
          ? assertInsideRoot(
              path.resolve(file.path),
              writableRoot,
              `路径不在生成工程内：${file.path}`,
            )
          : path.resolve(file.path);
        await fs.mkdir(path.dirname(targetPath), {
          recursive: true,
        });
        await fs.writeFile(targetPath, file.content, "utf8");
        written.push(targetPath);
      }
      return written;
    },
    async prepareRunWorkspace() {
      if (writableRoot) {
        await prepareProjectRunWorkspace(writableRoot, {
          softwareDirectory: softwareDirectory ?? undefined,
        });
      }
    },
    async checkRunTargets(request) {
      await checkProcessRunTargets(request);
    },
    async listFiles(request) {
      const root = path.resolve(request.root);
      if (writableRoot) {
        assertInsideRoot(
          root,
          writableRoot,
          `路径不在生成工程内：${request.root}`,
        );
      }
      return listFilesRelative(root, {
        recursive: request.recursive === true,
      });
    },
    async runProgram(request) {
      return runProgram(request);
    },
  };
}
