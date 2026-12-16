import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  restoreProjectBackupTransaction,
  saveProjectTransaction,
} from "../electron/projectSave.js";

function projectPayload(name, files) {
  const now = "2026-12-16T00:00:00.000Z";
  return {
    folderName: name,
    manifest: {
      schema: "program-studio-folder-project",
      schemaVersion: 5,
      name,
      createdAt: now,
      updatedAt: now,
      launchFile: "launch.json",
      parameterFile: "parameters.json",
      outputFile: "outputs.json",
      files: files.map((file) => ({ path: file.path, roles: ["input"] })),
      modules: files.map((file, index) => ({
        name: file.path,
        files: [file.path],
        order: index + 1,
      })),
    },
    launch: {
      mode: "direct",
      program: process.execPath,
      arguments: "",
      workingDirectory: "files",
    },
    parameters: { bindings: [] },
    outputs: { outputs: [] },
    files,
  };
}

test("saveAs writes a complete project without leaving staging directories", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-save-as-"));
  try {
    const payload = projectPayload("新工程", [
      { path: "files/input.ccl", content: "value = 1\n" },
    ]);
    const saved = await saveProjectTransaction({
      payload,
      mode: "saveAs",
      parentDirectory: root,
      folderName: "新工程",
    });
    assert.equal(saved.path, path.join(root, "新工程"));
    assert.equal(
      await fs.readFile(path.join(saved.path, "files", "input.ccl"), "utf8"),
      "value = 1\n",
    );
    const names = await fs.readdir(root);
    assert.deepEqual(names, ["新工程"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("saveAs preserves source assets and excludes runtime data", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-save-assets-"));
  try {
    const source = await saveProjectTransaction({
      payload: projectPayload("源工程", [
        { path: "files/input.ccl", content: "old\n" },
        { path: "files/removed.ccl", content: "removed\n" },
      ]),
      mode: "saveAs",
      parentDirectory: root,
      folderName: "源工程",
    });
    const binary = Buffer.from([0, 1, 2, 255, 0]);
    await fs.mkdir(path.join(source.path, "assets"), { recursive: true });
    await fs.writeFile(path.join(source.path, "assets", "mesh.bin"), binary);
    await fs.mkdir(path.join(source.path, "run"), { recursive: true });
    await fs.writeFile(path.join(source.path, "run", "stale.txt"), "run");
    await fs.mkdir(path.join(source.path, ".git"), { recursive: true });
    await fs.writeFile(path.join(source.path, ".git", "config"), "git");

    const targetParent = path.join(root, "exports");
    const saved = await saveProjectTransaction({
      payload: projectPayload("另存工程", [
        { path: "files/input.ccl", content: "new\n" },
      ]),
      mode: "saveAs",
      parentDirectory: targetParent,
      folderName: "另存工程",
      sourceDirectory: source.path,
    });
    assert.deepEqual(
      await fs.readFile(path.join(saved.path, "assets", "mesh.bin")),
      binary,
    );
    assert.equal(
      await fs.readFile(path.join(saved.path, "files", "input.ccl"), "utf8"),
      "new\n",
    );
    await assert.rejects(
      fs.access(path.join(saved.path, "files", "removed.ccl")),
      /ENOENT/,
    );
    await assert.rejects(
      fs.access(path.join(saved.path, "run")),
      /ENOENT/,
    );
    await assert.rejects(
      fs.access(path.join(saved.path, ".git")),
      /ENOENT/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("in-place save swaps the project and keeps one previous backup", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-save-swap-"));
  try {
    const initial = projectPayload("事务工程", [
      { path: "files/input.ccl", content: "version = 1\n" },
      { path: "files/removed.ccl", content: "removed\n" },
    ]);
    const saved = await saveProjectTransaction({
      payload: initial,
      mode: "saveAs",
      parentDirectory: root,
      folderName: "事务工程",
    });
    await fs.mkdir(path.join(saved.path, "assets"), { recursive: true });
    await fs.writeFile(path.join(saved.path, "assets", "mesh.bin"), "mesh");

    const next = projectPayload("事务工程", [
      { path: "files/input.ccl", content: "version = 2\n" },
    ]);
    await saveProjectTransaction({
      payload: next,
      mode: "save",
      projectDirectory: saved.path,
    });
    assert.equal(
      await fs.readFile(path.join(saved.path, "files", "input.ccl"), "utf8"),
      "version = 2\n",
    );
    assert.equal(
      await fs.readFile(path.join(saved.path, "assets", "mesh.bin"), "utf8"),
      "mesh",
    );
    await assert.rejects(
      fs.access(path.join(saved.path, "files", "removed.ccl")),
      /ENOENT/,
    );

    const backup = `${saved.path}.program-studio-backup`;
    assert.equal(
      await fs.readFile(path.join(backup, "files", "input.ccl"), "utf8"),
      "version = 1\n",
    );
    assert.equal(
      await fs.readFile(path.join(backup, "assets", "mesh.bin"), "utf8"),
      "mesh",
    );
    const staging = (await fs.readdir(root)).filter((name) =>
      name.startsWith(".program-studio-save-"),
    );
    assert.deepEqual(staging, []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("save failure leaves the existing project and backup intact", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-save-fail-"));
  try {
    const saved = await saveProjectTransaction({
      payload: projectPayload("失败工程", [
        { path: "files/input.ccl", content: "stable\n" },
      ]),
      mode: "saveAs",
      parentDirectory: root,
      folderName: "失败工程",
    });
    const invalid = projectPayload("失败工程", [
      { path: "../escape.txt", content: "escape" },
    ]);
    await assert.rejects(
      saveProjectTransaction({
        payload: invalid,
        mode: "save",
        projectDirectory: saved.path,
      }),
      /路径越界/,
    );
    assert.equal(
      await fs.readFile(path.join(saved.path, "files", "input.ccl"), "utf8"),
      "stable\n",
    );
    await assert.rejects(
      fs.access(path.join(root, "escape.txt")),
      /ENOENT/,
    );
    await assert.rejects(
      fs.access(`${saved.path}.program-studio-backup`),
      /ENOENT/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("saveAs refuses to overwrite an existing project directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-save-exists-"));
  try {
    const target = path.join(root, "已存在工程");
    await fs.mkdir(target);
    await fs.writeFile(path.join(target, "keep.txt"), "keep");
    await assert.rejects(
      saveProjectTransaction({
        payload: projectPayload("已存在工程", []),
        mode: "saveAs",
        parentDirectory: root,
        folderName: "已存在工程",
      }),
      /工程目录已存在/,
    );
    assert.equal(
      await fs.readFile(path.join(target, "keep.txt"), "utf8"),
      "keep",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("restores the previous backup transactionally", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-restore-"));
  try {
    const first = await saveProjectTransaction({
      payload: projectPayload("恢复工程", [
        { path: "files/input.ccl", content: "version = 1\n" },
      ]),
      mode: "saveAs",
      parentDirectory: root,
      folderName: "恢复工程",
    });
    await fs.mkdir(path.join(first.path, "assets"), { recursive: true });
    await fs.writeFile(path.join(first.path, "assets", "mesh.bin"), "mesh");
    await saveProjectTransaction({
      payload: projectPayload("恢复工程", [
        { path: "files/input.ccl", content: "version = 2\n" },
      ]),
      mode: "save",
      projectDirectory: first.path,
    });
    const restored = await restoreProjectBackupTransaction(first.path);
    assert.equal(restored.path, first.path);
    assert.equal(
      await fs.readFile(path.join(first.path, "files", "input.ccl"), "utf8"),
      "version = 1\n",
    );
    assert.equal(
      await fs.readFile(path.join(first.path, "assets", "mesh.bin"), "utf8"),
      "mesh",
    );
    await assert.rejects(
      fs.access(`${first.path}.program-studio-backup`),
      /ENOENT/,
    );
    const leftovers = (await fs.readdir(root)).filter((name) =>
      name.startsWith(".program-studio-"),
    );
    assert.deepEqual(leftovers, []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("restore fails without modifying the project when no backup exists", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-no-backup-"));
  try {
    const saved = await saveProjectTransaction({
      payload: projectPayload("无备份工程", [
        { path: "files/input.ccl", content: "stable\n" },
      ]),
      mode: "saveAs",
      parentDirectory: root,
      folderName: "无备份工程",
    });
    await assert.rejects(
      restoreProjectBackupTransaction(saved.path),
      /没有可恢复/,
    );
    assert.equal(
      await fs.readFile(path.join(saved.path, "files", "input.ccl"), "utf8"),
      "stable\n",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("saveAs into a subdirectory of the source project avoids self-copy", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "project-save-nested-"));
  try {
    const source = await saveProjectTransaction({
      payload: projectPayload("嵌套保存", [
        { path: "files/input.ccl", content: "version = 1\n" },
      ]),
      mode: "saveAs",
      parentDirectory: root,
      folderName: "嵌套保存",
    });
    await fs.mkdir(path.join(source.path, "assets"), { recursive: true });
    await fs.writeFile(path.join(source.path, "assets", "mesh.bin"), "mesh");
    const saved = await saveProjectTransaction({
      payload: projectPayload("副本", [
        { path: "files/input.ccl", content: "version = 2\n" },
      ]),
      mode: "saveAs",
      parentDirectory: source.path,
      folderName: "副本",
      sourceDirectory: source.path,
    });
    assert.equal(saved.path, path.join(source.path, "副本"));
    assert.equal(
      await fs.readFile(path.join(saved.path, "assets", "mesh.bin"), "utf8"),
      "mesh",
    );
    const sourceNames = await fs.readdir(source.path);
    assert.equal(
      sourceNames.some((name) => name.startsWith(".program-studio-save-")),
      false,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
