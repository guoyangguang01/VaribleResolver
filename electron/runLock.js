import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const LOCK_FILE = ".program-studio-run.lock";

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "EPERM"
    );
  }
}

async function readLock(lockPath) {
  try {
    const stat = await fs.stat(lockPath);
    const parsed = JSON.parse(await fs.readFile(lockPath, "utf8"));
    return {
      pid: Number(parsed?.pid),
      token: typeof parsed?.token === "string" ? parsed.token : "",
      startedAt:
        typeof parsed?.startedAt === "string" ? parsed.startedAt : "",
      recent: Date.now() - stat.mtimeMs < 10_000,
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return null;
    }
    return { pid: null, token: "", startedAt: "", recent: true };
  }
}

async function createLock(lockPath, metadata) {
  const handle = await fs.open(lockPath, "wx");
  try {
    await handle.writeFile(`${JSON.stringify(metadata)}\n`, "utf8");
  } finally {
    await handle.close();
  }
}

export async function acquireProjectRunLock(projectDirectory, options = {}) {
  const root = path.resolve(projectDirectory);
  const lockPath = path.join(root, LOCK_FILE);
  const token = randomUUID();
  const metadata = {
    pid: process.pid,
    token,
    startedAt: new Date().toISOString(),
    purpose: options.purpose ?? "run",
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await createLock(lockPath, metadata);
      break;
    } catch (error) {
      if (
        !error ||
        typeof error !== "object" ||
        !("code" in error) ||
        error.code !== "EEXIST"
      ) {
        throw error;
      }
      const existing = await readLock(lockPath);
      if (!existing) continue;
      if (existing.recent && existing.pid && isAlive(existing.pid)) {
        throw new Error(
          `该工程正在运行（PID ${existing.pid}），请等待运行结束后再试。`,
        );
      }
      if (existing.recent && !existing.pid) {
        throw new Error("该工程正在运行，请等待运行结束后再试。");
      }
      await fs.rm(lockPath, { force: true });
      if (attempt === 1) {
        throw new Error("该工程正在运行，请等待运行结束后再试。");
      }
    }
  }
  let released = false;
  return {
    token,
    lockPath,
    async release() {
      if (released) return;
      released = true;
      const current = await readLock(lockPath);
      if (current?.token === token) {
        await fs.rm(lockPath, { force: true });
      }
    },
  };
}
