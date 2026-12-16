import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_OUTPUT_BYTES = 1024 * 1024;

export function expandEnvironmentVariables(value, environment) {
  const missing = [];
  const expanded = String(value).replace(/%([^%]+)%/g, (match, name) => {
    const key = Object.keys(environment).find(
      (candidate) => candidate.toLowerCase() === name.toLowerCase(),
    );
    const replacement = key ? environment[key] : undefined;
    if (replacement === undefined) {
      missing.push(name);
      return match;
    }
    return replacement;
  });
  if (missing.length > 0) {
    throw new Error(
      `环境变量未设置：${[...new Set(missing)].join(", ")}`,
    );
  }
  return expanded;
}

function isMissingPathError(error) {
  return (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

async function isFile(filePath) {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw error;
  }
}

function commandVariants(command, platform, environment) {
  if (platform !== "win32") return [command];
  const extensions = String(
    environment.PATHEXT || ".COM;.EXE;.BAT;.CMD",
  )
    .split(";")
    .map((value) => value.trim())
    .filter(Boolean);
  const currentExtension = path.win32.extname(command).toLowerCase();
  if (
    currentExtension &&
    extensions.some(
      (extension) => extension.toLowerCase() === currentExtension,
    )
  ) {
    return [command];
  }
  return [command, ...extensions.map((extension) => `${command}${extension}`)];
}

export async function resolveProgramPath(
  program,
  options = {},
) {
  const platform = options.platform ?? process.platform;
  const environment = options.environment ?? process.env;
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const hasSeparator =
    platform === "win32"
      ? /[\\/]/.test(program) || /^[A-Za-z]:/.test(program)
      : program.includes("/");
  if (hasSeparator) {
    const base = path.isAbsolute(program)
      ? program
      : path.resolve(cwd, program);
    for (const candidate of commandVariants(base, platform, environment)) {
      if (await isFile(candidate)) return candidate;
    }
    return null;
  }

  const pathKey =
    platform === "win32"
      ? Object.keys(environment).find(
          (key) => key.toLowerCase() === "path",
        )
      : "PATH";
  const directories = String(pathKey ? environment[pathKey] ?? "" : "")
    .split(platform === "win32" ? ";" : ":")
    .map((value) => value.trim())
    .filter(Boolean);
  const variants = commandVariants(program, platform, environment);
  for (const directory of directories) {
    for (const variant of variants) {
      const candidate = path.resolve(directory, variant);
      if (await isFile(candidate)) return candidate;
    }
  }
  return null;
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
    const child = spawn(program, expandedArgs, {
      cwd,
      shell: request.mode === "shell",
      windowsHide: true,
      env: environment,
    });

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({
        ...result,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        stdoutTruncated: stdoutState.truncated,
        stderrTruncated: stderrState.truncated,
        durationMs: Date.now() - startedAt,
      });
    };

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
