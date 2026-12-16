import fs from "node:fs/promises";
import path from "node:path";

export async function verifyWindowsReleaseArtifacts(options) {
  const outputDirectory = path.resolve(options.outputDirectory);
  const version = options.version;
  const minimumBytes = options.minimumBytes ?? 1024 * 1024;
  const relativePaths = [
    "win-unpacked/Program Studio.exe",
    `Program Studio Setup ${version}.exe`,
    `Program Studio ${version}.exe`,
    "latest.yml",
  ];
  const files = [];
  for (const relativePath of relativePaths) {
    const absolutePath = path.join(outputDirectory, relativePath);
    let stat;
    try {
      stat = await fs.stat(absolutePath);
    } catch {
      throw new Error(`发布产物缺失：${relativePath}`);
    }
    if (!stat.isFile()) {
      throw new Error(`发布产物不是文件：${relativePath}`);
    }
    const requiredBytes = relativePath === "latest.yml" ? 1 : minimumBytes;
    if (stat.size < requiredBytes) {
      throw new Error(
        `发布产物大小异常：${relativePath}（${stat.size} 字节）`,
      );
    }
    files.push({
      path: absolutePath,
      relativePath,
      size: stat.size,
    });
  }
  return { version, files };
}
