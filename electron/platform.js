import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

function pathTools(platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

function environmentValue(environment, name, platform) {
  if (platform !== "win32") return environment[name];
  const key = Object.keys(environment).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase(),
  );
  return key ? environment[key] : undefined;
}

export function expandEnvironmentVariables(
  value,
  environment = {},
  platform = process.platform,
) {
  const missing = [];
  const pattern =
    platform === "win32"
      ? /%([^%]+)%/g
      : /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;
  const expanded = String(value).replace(
    pattern,
    (match, first, second) => {
      const name = platform === "win32" ? first : first ?? second;
      const replacement = environmentValue(environment, name, platform);
      if (replacement === undefined) {
        missing.push(name);
        return match;
      }
      return String(replacement);
    },
  );
  if (missing.length > 0) {
    throw new Error(
      `环境变量未设置：${[...new Set(missing)].join(", ")}`,
    );
  }
  return expanded;
}

function commandVariants(command, platform, environment) {
  if (platform !== "win32") return [command];
  const extensions = String(
    environmentValue(environment, "PATHEXT", platform) ||
      ".COM;.EXE;.BAT;.CMD",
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

export function programCandidatePaths(
  program,
  options = {},
) {
  const platform = options.platform ?? process.platform;
  const environment = options.environment ?? process.env;
  const pathApi = pathTools(platform);
  const cwd = options.cwd
    ? pathApi.resolve(options.cwd)
    : platform === process.platform
      ? process.cwd()
      : pathApi.resolve(".");
  const hasSeparator =
    platform === "win32"
      ? /[\\/]/.test(program) || /^[A-Za-z]:/.test(program)
      : program.includes("/");
  const variants = commandVariants(program, platform, environment);
  if (hasSeparator) {
    const base = pathApi.isAbsolute(program)
      ? program
      : pathApi.resolve(cwd, program);
    const resolvedBase = pathApi.resolve(base);
    return variants.map(
      (variant) => `${resolvedBase}${variant.slice(program.length)}`,
    );
  }

  const pathEntry = environmentValue(environment, "PATH", platform) ?? "";
  const directories = String(pathEntry)
    .split(platform === "win32" ? ";" : ":")
    .map((value) => value.trim())
    .filter(Boolean);
  return directories.flatMap((directory) =>
    variants.map((variant) => pathApi.resolve(directory, variant)),
  );
}

async function isFile(filePath) {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return false;
    }
    throw error;
  }
}

export async function resolveProgramPath(
  program,
  options = {},
) {
  for (const candidate of programCandidatePaths(program, options)) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

export function resolveSoftwareDirectory(options = {}) {
  const platform = options.platform ?? process.platform;
  const environment = options.environment ?? process.env;
  const execPath = options.execPath ?? process.execPath;
  const pathApi = pathTools(platform);
  if (platform === "win32") {
    const portable = environmentValue(
      environment,
      "PORTABLE_EXECUTABLE_DIR",
      platform,
    )?.trim();
    if (portable) return pathApi.resolve(portable);
  }
  if (platform === "linux") {
    const appImage = environment.APPIMAGE?.trim();
    if (appImage) return pathApi.dirname(pathApi.resolve(appImage));
  }
  return pathApi.dirname(pathApi.resolve(execPath));
}

export function normalizeNativeDirectory(
  directory,
  platform = process.platform,
) {
  return platform === "win32"
    ? String(directory).replace(/\//g, "\\")
    : String(directory);
}

export function terminateProcessTree(
  child,
  platform = process.platform,
) {
  const pid = child?.pid;
  if (!pid) return;
  if (platform === "win32") {
    const killer = spawn(
      "taskkill",
      ["/PID", String(pid), "/T", "/F"],
      { windowsHide: true, stdio: "ignore" },
    );
    const fallback = () => {
      try {
        child.kill();
      } catch {
        // The child may already have exited.
      }
    };
    killer.once("error", fallback);
    killer.once("close", (code) => {
      if (code !== 0) fallback();
    });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
  }
  const forceTimer = setTimeout(() => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        // The child may already have exited.
      }
    }
  }, 750);
  forceTimer.unref?.();
}
