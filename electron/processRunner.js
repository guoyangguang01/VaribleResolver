import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {
  expandEnvironmentVariables,
  resolveProgramPath,
  terminateProcessTree,
} from "./platform.js";

export { expandEnvironmentVariables, resolveProgramPath };

const MAX_OUTPUT_BYTES = 1024 * 1024;

function isMissingPathError(error) {
  return (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

export async function checkRunTargets(request) {
  if (
    !request ||
    typeof request.program !== "string" ||
    !request.program.trim()
  ) {
    throw new Error("程序路径不能为空。");
  }
  const environment = { ...process.env, ...request.environment };
  const program = expandEnvironmentVariables(
    request.program.trim(),
    environment,
  );
  const cwd =
    typeof request.cwd === "string" && request.cwd.trim()
      ? path.resolve(
          expandEnvironmentVariables(request.cwd.trim(), environment),
        )
      : undefined;
  if (cwd) {
    let stat;
    try {
      stat = await fs.stat(cwd);
    } catch (error) {
      if (isMissingPathError(error)) {
        throw new Error(`工作目录不存在：${cwd}`);
      }
      throw error;
    }
    if (!stat.isDirectory()) {
      throw new Error(`工作目录不是文件夹：${cwd}`);
    }
  }
  const resolved = await resolveProgramPath(program, {
    cwd,
    environment,
  });
  if (!resolved) {
    throw new Error(`程序不存在：${program}`);
  }
}

function captureChunk(chunks, state, chunk) {
  if (chunk.length === 0) return;
  if (state.bytes >= MAX_OUTPUT_BYTES) {
    state.truncated = true;
    return;
  }
  const remaining = MAX_OUTPUT_BYTES - state.bytes;
  if (chunk.length > remaining) {
    state.truncated = true;
  }
  const captured =
    chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
  chunks.push(captured);
  state.bytes += captured.length;
}

export async function runProgram(request) {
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
    };
  }
  if (
    request.timeoutMs !== undefined &&
    (!Number.isFinite(request.timeoutMs) || request.timeoutMs < 1)
  ) {
    throw new Error("超时时间必须是大于 0 的毫秒数。");
  }
  await checkRunTargets(request);
  const args = Array.isArray(request.args)
    ? request.args.map((argument) => String(argument))
    : [];
  const environment = { ...process.env, ...request.environment };
  let program;
  let expandedArgs;
  let cwd;
  try {
    program = expandEnvironmentVariables(
      request.program.trim(),
      environment,
    );
    expandedArgs = args.map((argument) =>
      expandEnvironmentVariables(argument, environment),
    );
    cwd = request.cwd
      ? expandEnvironmentVariables(request.cwd, environment)
      : undefined;
  } catch (error) {
    throw error;
  }
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const stdoutChunks = [];
    const stderrChunks = [];
    const stdoutState = { bytes: 0, truncated: false };
    const stderrState = { bytes: 0, truncated: false };
    let settled = false;
    let terminationReason = null;
    let timeoutTimer = null;
    let forceTimer = null;
    let abortHandler = null;
    const child = spawn(program, expandedArgs, {
      cwd,
      shell: request.mode === "shell",
      windowsHide: true,
      env: environment,
      detached: process.platform !== "win32",
    });

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (forceTimer) clearTimeout(forceTimer);
      if (abortHandler) {
        request.signal?.removeEventListener("abort", abortHandler);
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      const status = terminationReason ?? result.status;
      const error =
        terminationReason === "timedOut"
          ? `程序运行超过 ${request.timeoutMs} 毫秒，已终止。`
          : terminationReason === "cancelled"
            ? "程序运行已取消。"
            : result.error;
      resolve({
        ...result,
        status,
        error,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        stdoutTruncated: stdoutState.truncated,
        stderrTruncated: stderrState.truncated,
        durationMs: Date.now() - startedAt,
      });
    };

    const terminate = (reason) => {
      if (
        settled ||
        terminationReason ||
        child.exitCode !== null ||
        child.signalCode !== null
      ) {
        return;
      }
      terminationReason = reason;
      terminateProcessTree(child, process.platform);
      forceTimer = setTimeout(() => {
        finish({
          status: reason,
          exitCode: null,
          signal: null,
          error: null,
        });
      }, 3000);
      forceTimer.unref?.();
    };

    if (request.timeoutMs !== undefined) {
      timeoutTimer = setTimeout(
        () => terminate("timedOut"),
        request.timeoutMs,
      );
      timeoutTimer.unref?.();
    }
    if (request.signal) {
      abortHandler = () => terminate("cancelled");
      request.signal.addEventListener("abort", abortHandler, { once: true });
      if (request.signal.aborted) abortHandler();
    }

    child.stdout.on("data", (chunk) => {
      captureChunk(stdoutChunks, stdoutState, chunk);
    });
    child.stderr.on("data", (chunk) => {
      captureChunk(stderrChunks, stderrState, chunk);
    });
    child.once("error", (error) => {
      finish({
        status: "failed",
        exitCode: null,
        signal: null,
        error: error.message,
      });
    });
    child.once("close", (exitCode, signal) => {
      finish({
        status: exitCode === 0 ? "completed" : "failed",
        exitCode,
        signal,
        error: null,
      });
    });
  });
}
