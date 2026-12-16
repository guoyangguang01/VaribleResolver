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
    await fs.mkdir(path.join(root, "nested"), { recursive: true });
    await fs.writeFile(
      path.join(root, "nested", "result.csv"),
      "value\n",
      "utf8",
    );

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
    assert.deepEqual(
      await adapter.listFiles?.({ root, recursive: true }),
      ["input.txt", "nested/result.csv"],
    );
    await assert.rejects(
      () => adapter.listFiles?.({ root: outside, recursive: true }) ?? Promise.resolve([]),
      /路径不在生成工程内/,
    );
    assert.equal(await fs.readFile(outsideFile, "utf8"), "outside");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test("local executor checks targets and allows a configured external cwd", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "regparser-adapter-"),
  );
  const software = await fs.mkdtemp(
    path.join(os.tmpdir(), "regparser-software-"),
  );
    const external = await fs.mkdtemp(
      path.join(os.tmpdir(), "regparser-external-cwd-"),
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
      "#UCW_PRJ_DIR#/files/case.ccl\n#UCW_EXE_DIR#/bin/tool.exe\n",
      "utf8",
    );
    const adapter = createLocalExecutionAdapter({
      writableRoot: root,
      softwareDirectory: software,
    });

    await adapter.prepareRunWorkspace?.();
    assert.equal(
      await fs.readFile(path.join(root, "files", "macro.txt"), "utf8"),
      `${root}/files/case.ccl\n${software}/bin/tool.exe\n`,
    );

    await adapter.checkRunTargets?.({
      program: process.execPath,
      cwd: external,
    });
    await assert.rejects(
      () =>
        adapter.checkRunTargets?.({
          program: path.join(software, "missing-program.exe"),
          cwd: external,
        }),
      /程序不存在/,
    );
    await assert.rejects(
      () =>
        adapter.checkRunTargets?.({
          program: process.execPath,
          cwd: path.join(external, "missing-directory"),
        }),
      /工作目录不存在/,
    );

    const result = await adapter.runProgram({
      mode: "direct",
      program: process.execPath,
      args: ["-e", "process.exit(0)"],
      cwd: external,
    });
    assert.equal(result.status, "completed");
    assert.equal(result.stdoutTruncated, false);
    assert.equal(result.stderrTruncated, false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(software, { recursive: true, force: true });
    await fs.rm(external, { recursive: true, force: true });
  }
});
