import assert from "node:assert/strict";
import test from "node:test";
import { createDiagnosticsReport } from "../electron/diagnostics.js";

test("builds a local diagnostics report without project file contents", () => {
  const report = createDiagnosticsReport({
    generatedAt: "2026-12-16T00:00:00.000Z",
    appVersion: "0.2.0",
    isPackaged: true,
    platform: "win32",
    arch: "x64",
    osRelease: "10.0.26200",
    electronVersion: "31.7.7",
    chromeVersion: "126.0.0.0",
    nodeVersion: "20.18.0",
    softwareDirectory: "C:\\Program Files\\Program Studio",
    projectDirectory: "D:\\Cases\\fa1",
    project: {
      schemaVersion: 5,
      fileCount: 9,
      backupAvailable: true,
      lastRun: {
        status: "completed",
        exitCode: 0,
        durationMs: 1200,
        outputStatus: "ok",
      },
    },
  });
  assert.equal(report.schema, "program-studio-diagnostics");
  assert.equal(report.schemaVersion, 1);
  assert.deepEqual(report.runtime, {
    platform: "win32",
    arch: "x64",
    osRelease: "10.0.26200",
    electron: "31.7.7",
    chrome: "126.0.0.0",
    node: "20.18.0",
  });
  assert.equal(report.project.backupAvailable, true);
  assert.equal(JSON.stringify(report).includes("content"), false);
});
