import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createProjectRunWorkspace,
  prepareProjectRunWorkspace,
} from "../electron/runWorkspace.js";
import {
  checkRunTargets,
  expandEnvironmentVariables,
  runProgram,
} from "../electron/processRunner.js";

test("expands environment variables in runtime commands", () => {
  assert.equal(
    expandEnvironmentVariables(
      "%AWP_ROOT195%/Framework/bin/Win64/RunWB2.exe",
      { AWP_ROOT195: "D:\\ANSYS" },
    ),
    "D:\\ANSYS/Framework/bin/Win64/RunWB2.exe",
  );
  assert.throws(
    () => expandEnvironmentVariables("%MISSING_ROOT%/runner.exe", {}),
    /环境变量未设置：MISSING_ROOT/,
  );
});

test("checks only that the configured program and working directory exist", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-run-targets-"),
  );
  try {
    await checkRunTargets({
      program: process.execPath,
      cwd: root,
    });
    await assert.rejects(
      () =>
        checkRunTargets({
          program: path.join(root, "missing-program"),
          cwd: root,
        }),
      /程序不存在/,
    );
    await assert.rejects(
      () =>
        checkRunTargets({
          program: process.execPath,
          cwd: path.join(root, "missing-directory"),
        }),
      /工作目录不存在/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("marks stdout and stderr when output exceeds the capture limit", async () => {
  const result = await runProgram({
    mode: "direct",
    program: process.execPath,
    args: [
      "-e",
      [
        "const limit = 1024 * 1024;",
        "process.stdout.write('x'.repeat(limit + 16));",
        "process.stderr.write('y'.repeat(limit + 16));",
      ].join(""),
    ],
  });
  assert.equal(result.status, "completed");
  assert.equal(Buffer.byteLength(result.stdout), 1024 * 1024);
  assert.equal(Buffer.byteLength(result.stderr), 1024 * 1024);
  assert.equal(result.stdoutTruncated, true);
  assert.equal(result.stderrTruncated, true);
});

test("terminates a program that exceeds its timeout", async () => {
  const result = await runProgram({
    mode: "direct",
    program: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000);"],
    timeoutMs: 100,
  });
  assert.equal(result.status, "timedOut");
  assert.match(result.error, /超过 100 毫秒/);
});

test("cancels a running program through AbortSignal", async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  const result = await runProgram({
    mode: "direct",
    program: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000);"],
    signal: controller.signal,
  });
  assert.equal(result.status, "cancelled");
  assert.match(result.error, /已取消/);
});

test("terminates child processes when the process tree times out", async () => {
  const script = [
    'const { spawn } = require("node:child_process");',
    'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
    "process.stdout.write(String(child.pid));",
    "setInterval(() => {}, 1000);",
  ].join("");
  const result = await runProgram({
    mode: "direct",
    program: process.execPath,
    args: ["-e", script],
    timeoutMs: 200,
  });
  assert.equal(result.status, "timedOut");
  const childPid = Number(result.stdout);
  assert.ok(Number.isInteger(childPid) && childPid > 0);
  let alive = true;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      process.kill(childPid, 0);
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch {
      alive = false;
      break;
    }
  }
  assert.equal(alive, false);
});

async function writeJson(filePath, value) {
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
}

test("creates an isolated run workspace without stale reference outputs", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-run-workspace-"),
  );
  const project = path.join(root, "project");
  try {
    await fs.mkdir(path.join(project, "files"), { recursive: true });
    await fs.writeFile(
      path.join(project, "files", "input.ccl"),
      "temperature = 20\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(project, "files", "report.txt"),
      "maximum = 10\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(project, "files", "macro.txt"),
      "#UCW_PRJ_DIR#/files/report.txt\n#UCW_EXE_DIR#/bin/helper.exe\n",
      "utf8",
    );
    await writeJson(path.join(project, "project.json"), {
      schema: "program-studio-folder-project",
      schemaVersion: 5,
      modules: [],
      files: [
        {
          path: "files/input.ccl",
          roles: ["input"],
        },
        {
          path: "files/report.txt",
          roles: ["output-reference"],
        },
      ],
    });
    await writeJson(path.join(project, "outputs.json"), {
      outputs: [
        {
          name: "report",
          referenceFile: "files/report.txt",
          runtimePath: "files/report.txt",
          required: true,
          seed: "never",
          discovery: { type: "path" },
        },
      ],
    });

    const run = await createProjectRunWorkspace(project);
    assert.equal(run.path, path.join(project, "run"));
    assert.equal(
      await fs.readFile(
        path.join(run.path, "files", "macro.txt"),
        "utf8",
      ),
      "#UCW_PRJ_DIR#/files/report.txt\n#UCW_EXE_DIR#/bin/helper.exe\n",
    );
    assert.equal(
      await fs.readFile(
        path.join(run.path, "files", "input.ccl"),
        "utf8",
      ),
      "temperature = 20\n",
    );
    await assert.rejects(
      () => fs.access(path.join(run.path, "files", "report.txt")),
      /ENOENT/,
    );
    const softwareDirectory = path.join(root, "Program Studio");
    await prepareProjectRunWorkspace(run.path, { softwareDirectory });
    assert.equal(
      await fs.readFile(
        path.join(run.path, "files", "macro.txt"),
        "utf8",
      ),
      `${run.path}/files/report.txt\n${softwareDirectory}/bin/helper.exe\n`,
    );
    await fs.writeFile(
      path.join(run.path, "files", "input.ccl"),
      `temperature = ${run.path}/files/report.txt\n`,
      "utf8",
    );
    assert.equal(
      await fs.readFile(
        path.join(run.path, "files", "input.ccl"),
        "utf8",
      ),
      `temperature = ${run.path}/files/report.txt\n`,
    );
    assert.equal(
      await fs.readFile(
        path.join(project, "files", "report.txt"),
        "utf8",
      ),
      "maximum = 10\n",
    );
    await fs.writeFile(
      path.join(run.path, "files", "stale.txt"),
      "stale\n",
      "utf8",
    );
    const rerun = await createProjectRunWorkspace(project);
    assert.equal(rerun.path, run.path);
    await assert.rejects(
      () => fs.access(path.join(rerun.path, "files", "stale.txt")),
      /ENOENT/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("keeps a seeded output when the output contract requests a reference copy", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-seeded-output-"),
  );
  const project = path.join(root, "project");
  try {
    await fs.mkdir(path.join(project, "files"), { recursive: true });
    await fs.writeFile(
      path.join(project, "files", "report.txt"),
      "maximum = 10\n",
      "utf8",
    );
    await writeJson(path.join(project, "project.json"), {
      schema: "program-studio-folder-project",
      schemaVersion: 5,
      modules: [],
      files: [
        {
          path: "files/report.txt",
          roles: ["output-reference"],
        },
      ],
    });
    await writeJson(path.join(project, "outputs.json"), {
      outputs: [
        {
          name: "report",
          referenceFile: "files/report.txt",
          runtimePath: "files/report.txt",
          required: true,
          seed: "copy-reference",
          discovery: { type: "path" },
        },
      ],
    });

    const run = await createProjectRunWorkspace(project);
    assert.equal(
      await fs.readFile(
        path.join(run.path, "files", "report.txt"),
        "utf8",
      ),
      "maximum = 10\n",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("removes reference outputs without treating a glob as a file path", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-glob-seed-"),
  );
  const project = path.join(root, "project");
  try {
    await fs.mkdir(path.join(project, "files"), { recursive: true });
    await fs.writeFile(
      path.join(project, "files", "reference.csv"),
      "reference\n",
      "utf8",
    );
    await writeJson(path.join(project, "project.json"), {
      schema: "program-studio-folder-project",
      schemaVersion: 5,
      modules: [],
      files: [
        {
          path: "files/reference.csv",
          roles: ["output-reference"],
        },
      ],
    });
    await writeJson(path.join(project, "outputs.json"), {
      outputs: [
        {
          name: "curves",
          referenceFile: "files/reference.csv",
          runtimePath: "results/**/*.csv",
          required: true,
          seed: "never",
          discovery: { type: "glob" },
        },
      ],
    });

    const run = await createProjectRunWorkspace(project);
    await assert.rejects(
      fs.access(path.join(run.path, "files", "reference.csv")),
      /ENOENT/,
    );
    assert.equal(await fs.stat(run.path).then((stat) => stat.isDirectory()), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
