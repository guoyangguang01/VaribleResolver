import fs from "node:fs/promises";
import path from "node:path";

export async function listFilesRelative(root, options = {}) {
  const base = path.resolve(root);
  const recursive = options.recursive === true;
  const files = [];

  async function visit(directory, relativeDirectory = "") {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error.code === "ENOENT" || error.code === "ENOTDIR")
      ) {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.join(directory, entry.name);
      const relative = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;
      if (entry.isDirectory()) {
        if (recursive) await visit(absolute, relative);
        continue;
      }
      if (entry.isFile()) files.push(relative);
    }
  }

  await visit(base);
  return files.sort();
}
