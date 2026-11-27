import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createProjectPackageBuffer,
  extractProjectPackage,
  readProjectPackage,
} from "../electron/projectPackage.js";

async function writeFile(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
}

test("packages and extracts a complete project directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "pspkg-test-"));
  const projectDirectory = path.join(root, "source-project");
  await writeFile(
    path.join(projectDirectory, "project.json"),
    JSON.stringify({
      schema: "program-studio-folder-project",
      schemaVersion: 5,
      name: "封装测试",
    }),
  );
  await writeFile(
    path.join(projectDirectory, "launch.json"),
    JSON.stringify({ mode: "direct" }),
  );
  await writeFile(
    path.join(projectDirectory, "parameters.json"),
    JSON.stringify({ bindings: [] }),
  );
  await writeFile(
    path.join(projectDirectory, "outputs.json"),
    JSON.stringify({ outputs: [] }),
  );
  await writeFile(
    path.join(projectDirectory, "files", "sub", "data.ccl"),
    "value = 1\n",
  );
  const binary = Buffer.from([0, 1, 2, 255, 0]);
  await writeFile(
    path.join(projectDirectory, "assets", "mesh.bin"),
    binary,
  );
  await fs.mkdir(path.join(projectDirectory, "empty-directory"));
  await writeFile(
    path.join(projectDirectory, "run", "stale.txt"),
    "runtime only",
  );
  await writeFile(
    path.join(projectDirectory, ".git", "config"),
    "not packaged",
  );

  const packagePath = path.join(root, "封装测试.pspkg");
  const { buffer, metadata } = await createProjectPackageBuffer(
    projectDirectory,
    { packagePath },
  );
  await fs.writeFile(packagePath, buffer);

  const packageData = await readProjectPackage(packagePath);
  assert.equal(packageData.metadata.name, "封装测试");
  assert.equal(packageData.metadata.fileCount, 6);
  assert.ok(
    packageData.entries.some(
      (entry) => entry.path === "files/sub/data.ccl",
    ),
  );
  assert.ok(
    packageData.entries.some(
      (entry) => entry.path === "assets/mesh.bin",
    ),
  );
  assert.ok(
    packageData.entries.some(
      (entry) => entry.path === "empty-directory/",
    ),
  );
  assert.equal(
    packageData.entries.some((entry) => entry.path.startsWith("run/")),
    false,
  );
  assert.equal(
    packageData.entries.some((entry) => entry.path.startsWith(".git/")),
    false,
  );

  const importedParent = path.join(root, "imported");
  const extractedDirectory = await extractProjectPackage(
    packageData,
    importedParent,
  );
  assert.equal(extractedDirectory, path.join(importedParent, "封装测试"));
  assert.equal(
    await fs.readFile(
      path.join(extractedDirectory, "files", "sub", "data.ccl"),
      "utf8",
    ),
    "value = 1\n",
  );
  assert.deepEqual(
    await fs.readFile(path.join(extractedDirectory, "assets", "mesh.bin")),
    binary,
  );
  assert.equal(
    (await fs.stat(path.join(extractedDirectory, "empty-directory"))).isDirectory(),
    true,
  );
  const importedPackage = JSON.parse(
    await fs.readFile(path.join(extractedDirectory, "package.json"), "utf8"),
  );
  assert.equal(importedPackage.schema, "program-studio-project-package");
  assert.equal(importedPackage.name, metadata.name);
});
