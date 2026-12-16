import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import { assertInsideRoot } from "./projectPaths.js";

export const PROJECT_PACKAGE_SCHEMA = "program-studio-project-package";
export const PROJECT_PACKAGE_VERSION = 1;
export const PROJECT_SCHEMA = "program-studio-folder-project";
export const PROJECT_VERSION = 5;

const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;
const MAX_PACKAGE_ENTRIES = 5000;
const PROJECT_FILE_NAMES = [
  "project.json",
  "launch.json",
  "parameters.json",
  "outputs.json",
];

let crcTable;

function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0
        ? 0xedb88320 ^ (value >>> 1)
        : value >>> 1;
    }
    crcTable[index] = value >>> 0;
  }
  return crcTable;
}

function crc32(buffer) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    date:
      ((Math.max(1980, date.getFullYear()) - 1980) << 9) |
      ((date.getMonth() + 1) << 5) |
      date.getDate(),
  };
}

function storedZipBuffer(entries) {
  if (entries.length > 0xffff) {
    throw new Error("工程包文件数量超过 ZIP 限制。");
  }
  const stamp = dosDateTime(new Date());
  const localChunks = [];
  const centralChunks = [];
  const names = new Set();
  let localOffset = 0;

  for (const entry of entries.sort((left, right) =>
    left.path.localeCompare(right.path),
  )) {
    const normalizedName = entry.path.replace(/\\/g, "/");
    const name = Buffer.from(normalizedName, "utf8");
    if (!normalizedName || name.length > 0xffff) {
      throw new Error(`工程包文件路径无效：${entry.path}`);
    }
    const nameKey = normalizedName.toLowerCase();
    if (names.has(nameKey)) {
      throw new Error(`工程包文件路径重复：${normalizedName}`);
    }
    names.add(nameKey);
    const content = entry.content ?? Buffer.alloc(0);
    if (content.length > 0xffffffff || localOffset > 0xffffffff) {
      throw new Error("工程包超过普通 ZIP 的大小限制。");
    }

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(stamp.time, 10);
    localHeader.writeUInt16LE(stamp.date, 12);
    localHeader.writeUInt32LE(crc32(content), 14);
    localHeader.writeUInt32LE(content.length, 18);
    localHeader.writeUInt32LE(content.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localChunks.push(localHeader, name, content);

    const directory = normalizedName.endsWith("/");
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(stamp.time, 12);
    centralHeader.writeUInt16LE(stamp.date, 14);
    centralHeader.writeUInt32LE(crc32(content), 16);
    centralHeader.writeUInt32LE(content.length, 20);
    centralHeader.writeUInt32LE(content.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(directory ? 0x10 : 0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralChunks.push(centralHeader, name);

    localOffset += localHeader.length + name.length + content.length;
  }

  const centralDirectory = Buffer.concat(centralChunks);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localChunks, centralDirectory, end]);
}

function isSafePackageEntry(value) {
  const normalized = value.replace(/\\/g, "/");
  return (
    Boolean(normalized) &&
    !normalized.startsWith("/") &&
    !/^[A-Za-z]:\//.test(normalized) &&
    !normalized.includes("\u0000") &&
    !normalized.split("/").includes("..")
  );
}

function safeFolderName(value) {
  const safe = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  return safe || "program-studio-project";
}

function projectMetadata(manifest, fileCount) {
  return {
    schema: PROJECT_PACKAGE_SCHEMA,
    schemaVersion: PROJECT_PACKAGE_VERSION,
    name:
      typeof manifest?.name === "string" && manifest.name.trim()
        ? manifest.name.trim()
        : "未命名工程",
    projectSchemaVersion: manifest?.schemaVersion,
    createdAt: new Date().toISOString(),
    fileCount,
  };
}

function assertCurrentProjectManifest(manifest) {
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

async function collectProjectEntries(projectDirectory, packagePath) {
  const root = path.resolve(projectDirectory);
  const excludedPackage = packagePath ? path.resolve(packagePath) : null;
  const entries = [];
  let totalBytes = 0;
  let fileCount = 0;

  async function visit(directory, relativeDirectory = "") {
    const children = await fs.readdir(directory, { withFileTypes: true });
    for (const child of children.sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${child.name}`
        : child.name;
      if (!relativeDirectory && [".git", "run"].includes(child.name)) {
        continue;
      }
      if (!relativeDirectory && child.name === "package.json") {
        continue;
      }
      const absolutePath = path.join(directory, child.name);
      if (excludedPackage && path.resolve(absolutePath) === excludedPackage) {
        continue;
      }
      const stat = await fs.lstat(absolutePath);
      if (stat.isSymbolicLink()) {
        throw new Error(`工程目录包含符号链接：${relativePath}`);
      }
      if (stat.isDirectory()) {
        entries.push({
          path: `${relativePath}/`,
          content: Buffer.alloc(0),
        });
        await visit(absolutePath, relativePath);
        continue;
      }
      if (!stat.isFile()) continue;
      totalBytes += stat.size;
      if (entries.length >= MAX_PACKAGE_ENTRIES) {
        throw new Error("工程包文件数量过多。");
      }
      if (totalBytes > MAX_PACKAGE_BYTES) {
        throw new Error("工程包总大小超过 256 MB。");
      }
      entries.push({
        path: relativePath,
        content: await fs.readFile(absolutePath),
      });
      fileCount += 1;
    }
  }

  const manifest = JSON.parse(
    await fs.readFile(path.join(root, "project.json"), "utf8"),
  );
  assertCurrentProjectManifest(manifest);
  await visit(root);
  return { entries, manifest, fileCount };
}

export async function createProjectPackageBuffer(
  projectDirectory,
  options = {},
) {
  const { entries, manifest, fileCount } = await collectProjectEntries(
    projectDirectory,
    options.packagePath,
  );
  const metadata = projectMetadata(manifest, fileCount);
  return {
    buffer: storedZipBuffer([
      {
        path: "package.json",
        content: Buffer.from(
          `${JSON.stringify(metadata, null, 2)}\n`,
          "utf8",
        ),
      },
      ...entries,
    ]),
    metadata,
  };
}

function readZipEntryStream(archive, entry) {
  return new Promise((resolve, reject) => {
    archive.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error(`无法读取工程包条目：${entry.fileName}`));
        return;
      }
      const chunks = [];
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.once("error", reject);
      stream.once("end", () => resolve(Buffer.concat(chunks)));
    });
  });
}

export async function readProjectPackage(packagePath) {
  const archive = await new Promise((resolve, reject) => {
    yauzl.open(packagePath, { lazyEntries: true }, (error, opened) => {
      if (error || !opened) {
        reject(error ?? new Error("无法打开工程包。"));
        return;
      }
      resolve(opened);
    });
  });

  const entries = [];
  let totalBytes = 0;
  try {
    await new Promise((resolve, reject) => {
      archive.on("error", reject);
      archive.on("entry", async (entry) => {
        try {
          const rawName = entry.fileName.replace(/\\/g, "/");
          if (!isSafePackageEntry(rawName.replace(/\/$/, ""))) {
            throw new Error(`工程包路径越界：${rawName}`);
          }
          const mode = (entry.externalAttributes >>> 16) & 0xffff;
          if ((mode & 0o170000) === 0o120000) {
            throw new Error(`工程包包含符号链接：${rawName}`);
          }
          const directory = rawName.endsWith("/");
          if (entries.length >= MAX_PACKAGE_ENTRIES) {
            throw new Error("工程包文件数量过多。");
          }
          totalBytes += entry.uncompressedSize;
          if (totalBytes > MAX_PACKAGE_BYTES) {
            throw new Error("工程包解压后超过 256 MB。");
          }
          entries.push({
            path: rawName,
            directory,
            content: directory
              ? Buffer.alloc(0)
              : await readZipEntryStream(archive, entry),
          });
          archive.readEntry();
        } catch (error) {
          reject(error);
        }
      });
      archive.once("end", resolve);
      archive.readEntry();
    });
  } finally {
    archive.close();
  }

  const names = new Set(entries.map((entry) => entry.path.toLowerCase()));
  if (names.size !== entries.length) {
    throw new Error("工程包包含重复路径。");
  }
  const packageEntry = entries.find(
    (entry) => entry.path.toLowerCase() === "package.json",
  );
  if (!packageEntry || packageEntry.directory) {
    throw new Error("工程包缺少 package.json。");
  }
  let metadata;
  try {
    metadata = JSON.parse(packageEntry.content.toString("utf8"));
  } catch {
    throw new Error("工程包 package.json 不是有效 JSON。");
  }
  if (
    metadata?.schema !== PROJECT_PACKAGE_SCHEMA ||
    metadata?.schemaVersion !== PROJECT_PACKAGE_VERSION
  ) {
    throw new Error("工程包格式或版本不受支持。");
  }
  if (metadata?.projectSchemaVersion !== PROJECT_VERSION) {
    throw new Error(
      `当前工程格式不受支持，仅支持 Program Studio 工程版本 ${PROJECT_VERSION}。`,
    );
  }
  const missing = PROJECT_FILE_NAMES.filter(
    (name) => !names.has(name),
  );
  if (missing.length > 0) {
    throw new Error(`工程包缺少必要文件：${missing.join("、")}`);
  }
  const projectEntry = entries.find(
    (entry) =>
      entry.path.toLowerCase() === "project.json" && !entry.directory,
  );
  if (!projectEntry) {
    throw new Error("工程包缺少 project.json。");
  }
  let manifest;
  try {
    manifest = JSON.parse(projectEntry.content.toString("utf8"));
  } catch {
    throw new Error("工程包 project.json 不是有效 JSON。");
  }
  assertCurrentProjectManifest(manifest);
  return { entries, metadata };
}

export async function extractProjectPackage(packageData, parentDirectory) {
  const parent = path.resolve(parentDirectory);
  await fs.mkdir(parent, { recursive: true });
  const target = path.join(
    parent,
    safeFolderName(String(packageData.metadata?.name ?? "")),
  );
  try {
    await fs.access(target);
    throw new Error(`工程目录已存在：${target}`);
  } catch (error) {
    if (
      !error ||
      typeof error !== "object" ||
      !("code" in error) ||
      error.code !== "ENOENT"
    ) {
      throw error;
    }
  }

  const temporary = path.join(
    parent,
    `.program-studio-import-${randomUUID()}`,
  );
  try {
    await fs.mkdir(temporary, { recursive: true });
    for (const entry of packageData.entries) {
      const targetPath = path.resolve(temporary, entry.path);
      assertInsideRoot(
        targetPath,
        temporary,
        `工程包路径越界：${entry.path}`,
      );
      if (entry.directory) {
        await fs.mkdir(targetPath, { recursive: true });
      } else {
        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, entry.content);
      }
    }
    await fs.rename(temporary, target);
    return target;
  } catch (error) {
    await fs.rm(temporary, { recursive: true, force: true });
    throw error;
  }
}
