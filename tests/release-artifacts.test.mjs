import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { verifyWindowsReleaseArtifacts } from "../electron/releaseArtifacts.js";

test("verifies all required Windows release artifacts", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ps-release-"));
  try {
    const files = [
      "win-unpacked/Program Studio.exe",
      "Program Studio Setup 1.2.3.exe",
      "Program Studio 1.2.3.exe",
      "latest.yml",
    ];
    for (const relativePath of files) {
      const target = path.join(root, relativePath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, "artifact");
    }
    const result = await verifyWindowsReleaseArtifacts({
      outputDirectory: root,
      version: "1.2.3",
      minimumBytes: 1,
    });
    assert.equal(result.files.length, 4);
    assert.equal(result.files[0].relativePath, files[0]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("rejects a missing or unexpectedly small release artifact", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ps-release-bad-"));
  try {
    await fs.mkdir(path.join(root, "win-unpacked"), { recursive: true });
    await fs.writeFile(
      path.join(root, "win-unpacked", "Program Studio.exe"),
      "small",
    );
    await fs.writeFile(path.join(root, "Program Studio Setup 1.0.0.exe"), "x");
    await fs.writeFile(path.join(root, "Program Studio 1.0.0.exe"), "x");
    await fs.writeFile(path.join(root, "latest.yml"), "x");
    await assert.rejects(
      verifyWindowsReleaseArtifacts({
        outputDirectory: root,
        version: "1.0.0",
        minimumBytes: 10,
      }),
      /大小异常/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
