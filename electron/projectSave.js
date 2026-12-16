import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { assertInsideRoot, isInsideRoot } from "./projectPaths.js";
import {
  PROJECT_SCHEMA,
  PROJECT_VERSION,
} from "./projectPackage.js";

function isMissingError(error) {
  return (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch (error) {
    if (isMissingError(error)) return false;
    throw error;
  }
}

function assertCurrentManifest(manifest) {
  if (
    !manifest ||
    typeof manifest !== "object" ||
    manifest.schema !== PROJECT_SCHEMA ||
    manifest.schemaVersion !== PROJECT_VERSION
  ) {
    throw new Error(
      `当前工程格式不受支持，仅支持 Program Studio 工程版本 ${PROJECT_VERSION}。`,
    );
  }
  return manifest;
}

async function readManifest(directory) {
  let manifest;
  try {
    manifest = JSON.parse(
      await fs.readFile(path.join(directory, "project.json"), "utf8"),
    );
  } catch {
    throw new Error(`不是有效的 Program Studio 工程目录：${directory}`);
  }
  return assertCurrentManifest(manifest);
}

function copyFilter(sourceRoot) {
  return (sourcePath) => {
    const relative = path.relative(sourceRoot, sourcePath);
    if (!relative) return true;
    const parts = relative.split(path.sep);
    if (
      parts.length === 1 &&
      (parts[0] === "run" ||
        parts[0] === ".git" ||
        parts[0].startsWith(".program-studio-"))
    ) {
      return false;
    }
    const stat = lstatSync(sourcePath);
    if (stat.isSymbolicLink()) {
      throw new Error(`工程目录包含符号链接：${relative}`);
    }
    return true;
  };
}

async function copyProjectDirectory(sourceDirectory, stageDirectory) {
  const source = path.resolve(sourceDirectory);
  const manifest = await readManifest(source);
  await fs.cp(source, stageDirectory, {
    recursive: true,
    filter: copyFilter(source),
  });
  return manifest;
}

async function removeStaleTrackedFiles(
  stageDirectory,
  previousManifest,
  payload,
) {
  if (!previousManifest || !Array.isArray(previousManifest.files)) {
    return;
  }
  const nextPaths = new Set(
    payload.manifest.files.map((entry) =>
      typeof entry?.path === "string" ? entry.path : null,
    ),
  );
  for (const entry of previousManifest.files) {
    const previousPath = entry?.path;
    if (typeof previousPath !== "string" || nextPaths.has(previousPath)) {
      continue;
    }
    const stalePath = assertInsideRoot(
      path.resolve(stageDirectory, previousPath),
      stageDirectory,
      `工程文件路径越界：${previousPath}`,
    );
    await fs.rm(stalePath, { force: true });
  }
}

async function writeProjectPayload(stageDirectory, payload) {
  await fs.mkdir(path.join(stageDirectory, "files"), { recursive: true });
  await fs.writeFile(
    path.join(stageDirectory, "project.json"),
    JSON.stringify(payload.manifest, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(stageDirectory, "launch.json"),
    JSON.stringify(payload.launch, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(stageDirectory, "parameters.json"),
    JSON.stringify(payload.parameters, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(stageDirectory, "outputs.json"),
    JSON.stringify(payload.outputs, null, 2),
    "utf8",
  );
  for (const file of payload.files) {
    if (
      !file ||
      typeof file.path !== "string" ||
      typeof file.content !== "string"
    ) {
      throw new Error("工程封装文件参数无效。");
    }
    const targetPath = assertInsideRoot(
      path.resolve(stageDirectory, file.path),
      stageDirectory,
      `工程文件路径越界：${file.path}`,
    );
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, file.content, "utf8");
  }
}

export async function saveProjectTransaction({
  payload,
  mode,
  projectDirectory,
  parentDirectory,
  folderName,
  sourceDirectory,
}) {
  if (!payload?.manifest || !Array.isArray(payload.files)) {
    throw new Error("工程目录数据无效。");
  }
  assertCurrentManifest(payload.manifest);

  const target =
    mode === "save"
      ? path.resolve(projectDirectory)
      : path.resolve(parentDirectory, folderName);
  const parent = path.dirname(target);
  const resolvedSource = sourceDirectory
    ? path.resolve(sourceDirectory)
    : null;
  const stageParent =
    mode === "saveAs" &&
    resolvedSource &&
    (parent === resolvedSource || isInsideRoot(parent, resolvedSource))
      ? path.dirname(resolvedSource)
      : parent;
  const stage = path.join(
    stageParent,
    `.program-studio-save-${randomUUID()}`,
  );

  try {
    if (mode === "save") {
      if (!(await pathExists(target))) {
        throw new Error(`工程目录不存在：${target}`);
      }
      await fs.rm(stage, { recursive: true, force: true });
      const previousManifest = await copyProjectDirectory(target, stage);
      await removeStaleTrackedFiles(stage, previousManifest, payload);
      await writeProjectPayload(stage, payload);

      const backup = `${target}.program-studio-backup`;
      await fs.rm(backup, { recursive: true, force: true });
      await fs.rename(target, backup);
      try {
        await fs.rename(stage, target);
      } catch (error) {
        await fs.rename(backup, target);
        throw error;
      }
    } else {
      if (await pathExists(target)) {
        throw new Error(`工程目录已存在：${target}`);
      }
      await fs.mkdir(parent, { recursive: true });
      await fs.rm(stage, { recursive: true, force: true });
      const previousManifest = sourceDirectory
        ? await copyProjectDirectory(resolvedSource, stage)
        : null;
      if (!previousManifest) {
        await fs.mkdir(stage, { recursive: true });
      }
      await removeStaleTrackedFiles(stage, previousManifest, payload);
      await writeProjectPayload(stage, payload);
      await fs.rename(stage, target);
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }

  return {
    path: target,
    name: payload.manifest.name,
  };
}

export async function restoreProjectBackupTransaction(
  projectDirectory,
) {
  const target = path.resolve(projectDirectory);
  const backup = `${target}.program-studio-backup`;
  if (!(await pathExists(backup))) {
    throw new Error(`没有可恢复的上一版本备份：${backup}`);
  }
  const manifest = await readManifest(backup);
  const displaced = `${target}.program-studio-restore-${randomUUID()}`;
  const hasTarget = await pathExists(target);
  if (hasTarget) {
    await fs.rename(target, displaced);
  }
  try {
    await fs.rename(backup, target);
  } catch (error) {
    if (hasTarget && (await pathExists(displaced))) {
      await fs.rename(displaced, target);
    }
    throw error;
  }
  if (hasTarget) {
    await fs.rm(displaced, { recursive: true, force: true });
  }
  return {
    path: target,
    name: manifest.name,
  };
}
