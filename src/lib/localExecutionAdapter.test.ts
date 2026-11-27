import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createLocalExecutionAdapter } from "./localExecutionAdapter.ts";

test("local executor refuses file access outside the generated project", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "regparser-adapter-"),
  );
  const outside = await fs.mkdtemp(
    path.join(os.tmpdir(), "regparser-outside-"),
  );
  try {
    const adapter = createLocalExecutionAdapter({
      writableRoot: root,
    });
    const outsideFile = path.join(outside, "input.txt");
    await fs.writeFile(outsideFile, "outside", "utf8");
    const insideFile = path.join(root, "input.txt");
    await fs.writeFile(insideFile, "first\r\nsecond\r", "utf8");

    assert.deepEqual(await adapter.readFile(insideFile), {
      path: insideFile,
      content: "first\r\nsecond\r",
    });

    await assert.rejects(
      () => adapter.readFile(outsideFile),
      /路径不在生成工程内/,
    );
    await assert.rejects(
      () =>
        adapter.writeFiles([
          { path: outsideFile, content: "changed" },
        ]),
      /路径不在生成工程内/,
    );
    assert.equal(await fs.readFile(outsideFile, "utf8"), "outside");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test("local executor expands software paths and allows software as cwd", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "regparser-adapter-"),
  );
  const software = await fs.mkdtemp(
    path.join(os.tmpdir(), "regparser-software-"),
  );
  try {
    await fs.mkdir(path.join(root, "files"), { recursive: true });
    await fs.writeFile(
      path.join(root, "project.json"),
      "{}",
      "utf8",
    );
    await fs.writeFile(
      path.join(root, "files", "macro.txt"),
      "#UCW_PRJ_DIR#\\files\\case.ccl\n#UCW_EXE_DIR#\\bin\\tool.exe\n",
      "utf8",
    );
    const adapter = createLocalExecutionAdapter({
      writableRoot: root,
      softwareDirectory: software,
    });

    await adapter.prepareRunWorkspace?.();
    assert.equal(
      await fs.readFile(path.join(root, "files", "macro.txt"), "utf8"),
      `${root}\\files\\case.ccl\n${software}\\bin\\tool.exe\n`,
    );

    const result = await adapter.runProgram({
      mode: "direct",
      program: process.execPath,
      args: ["-e", "process.exit(0)"],
      cwd: software,
    });
    assert.equal(result.status, "completed");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(software, { recursive: true, force: true });
  }
});
