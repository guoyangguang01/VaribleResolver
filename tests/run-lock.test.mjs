import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { acquireProjectRunLock } from "../electron/runLock.js";

test("rejects a second active run and releases the lock", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ps-run-lock-"));
  try {
    const first = await acquireProjectRunLock(root, { purpose: "test" });
    await assert.rejects(
      acquireProjectRunLock(root, { purpose: "test" }),
      /该工程正在运行/,
    );
    await first.release();
    const second = await acquireProjectRunLock(root);
    await second.release();
    await assert.rejects(
      fs.access(path.join(root, ".program-studio-run.lock")),
      /ENOENT/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("cleans up a stale lock left by a dead process", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ps-run-stale-"));
  try {
    const lockPath = path.join(root, ".program-studio-run.lock");
    await fs.writeFile(
      lockPath,
      JSON.stringify({
        pid: 999999,
        token: "stale",
        startedAt: new Date(0).toISOString(),
      }),
    );
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(lockPath, old, old);
    const lock = await acquireProjectRunLock(root);
    const content = JSON.parse(await fs.readFile(lockPath, "utf8"));
    assert.equal(content.token, lock.token);
    await lock.release();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
