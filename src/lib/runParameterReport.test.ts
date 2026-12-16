import assert from "node:assert/strict";
import test from "node:test";
import {
  createBindingFromLocator,
  createLaunchFile,
} from "./launcher.ts";
import {
  buildRunParameterAfterReport,
  buildRunParameterBeforeReport,
  buildRunParameterReport,
  splitRunParameterReport,
} from "./runParameterReport.ts";

test("records input and output parameter values before and after a run", () => {
  const inputPath = "C:\\run\\files\\input.txt";
  const outputPath = "C:\\run\\files\\output.txt";
  const inputFile = createLaunchFile(inputPath, "pressure = 10\n");
  const outputFile = createLaunchFile(outputPath, "maximum = 1\n");
  const input = createBindingFromLocator(
    inputFile,
    {
      kind: "rowColumn",
      startRowIndex: 1,
      startColumnIndex: 11,
      endRowIndex: 1,
      endColumnIndex: 13,
    },
    "input",
    "压力",
  );
  const output = createBindingFromLocator(
    outputFile,
    {
      kind: "rowColumn",
      startRowIndex: 1,
      startColumnIndex: 10,
      endRowIndex: 1,
      endColumnIndex: 11,
    },
    "output",
    "最大值",
  );

  const report = buildRunParameterReport({
    bindings: [input, output],
    inputsBefore: [
      {
        parameterKey: "input.txt.压力",
        name: "压力",
        filePath: inputPath,
        originalValue: "10",
        requestedValue: "20",
        effectiveValue: "20",
        changed: true,
      },
    ],
    outputsBefore: [
      {
        parameterKey: "output.txt.最大值",
        fileName: "output.txt",
        name: "最大值",
        filePath: outputPath,
        value: "1",
        range: { start: 10, end: 11 },
        error: null,
      },
    ],
    outputsAfter: [
      {
        parameterKey: "output.txt.最大值",
        fileName: "output.txt",
        name: "最大值",
        filePath: outputPath,
        value: "2",
        range: { start: 10, end: 11 },
        error: null,
      },
    ],
    runtime: {
      status: "completed",
      exitCode: 0,
      signal: null,
      error: null,
      stdout: "",
      stderr: "",
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 100,
    },
    runPath: "C:\\run",
    startedAt: "2026-11-12T00:00:00.000Z",
    finishedAt: "2026-11-12T00:00:01.000Z",
    outputStatus: "failed",
    outputContracts: [
      {
        outputName: "最大值",
        discovery: { type: "path" },
        required: true,
        expected: "files/output.txt",
        status: "ambiguous",
        matchedFiles: ["files/a.txt", "files/b.txt"],
        message: "匹配多个文件",
      },
    ],
  });

  assert.deepEqual(
    report.parameters.map((parameter) => ({
      name: parameter.name,
      before: parameter.beforeValue,
      after: parameter.afterValue,
    })),
    [
      { name: "压力", before: "20", after: "20" },
      { name: "最大值", before: "1", after: "2" },
    ],
  );

  const phases = splitRunParameterReport(report);
  assert.equal(phases.before.phase, "before");
  assert.equal(phases.after.phase, "after");
  assert.deepEqual(
    phases.before.parameters.map((parameter) => parameter.value),
    ["20", "1"],
  );
  assert.deepEqual(
    phases.after.parameters.map((parameter) => parameter.value),
    ["20", "2"],
  );
  assert.equal(phases.after.runtime?.exitCode, 0);
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.outputStatus, "failed");
  assert.equal(phases.after.outputStatus, "failed");
  assert.equal(phases.after.outputContracts?.length, 1);

  const before = buildRunParameterBeforeReport({
    bindings: [input, output],
    inputsBefore: [
      {
        parameterKey: "input.txt.压力",
        name: "压力",
        filePath: inputPath,
        originalValue: "10",
        requestedValue: "20",
        effectiveValue: "20",
        changed: true,
      },
    ],
    outputsBefore: [
      {
        parameterKey: "output.txt.最大值",
        fileName: "output.txt",
        name: "最大值",
        filePath: outputPath,
        value: "1",
        range: { start: 10, end: 11 },
        error: null,
      },
    ],
    runPath: "C:\\run",
    capturedAt: "2026-11-12T00:00:00.000Z",
  });
  assert.equal(before.phase, "before");
  assert.deepEqual(
    before.parameters.map((parameter) => parameter.value),
    ["20", "1"],
  );
  assert.equal("runtime" in before, false);

  const after = buildRunParameterAfterReport({
    bindings: [input, output],
    inputsBefore: [
      {
        parameterKey: "input.txt.压力",
        name: "压力",
        filePath: inputPath,
        originalValue: "10",
        requestedValue: "20",
        effectiveValue: "20",
        changed: true,
      },
    ],
    outputsAfter: [
      {
        parameterKey: "output.txt.最大值",
        fileName: "output.txt",
        name: "最大值",
        filePath: outputPath,
        value: "2",
        range: { start: 10, end: 11 },
        error: null,
      },
    ],
    runtime: {
      status: "completed",
      exitCode: 0,
      signal: null,
      error: null,
      stdout: "",
      stderr: "",
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 100,
    },
    runPath: "C:\\run",
    capturedAt: "2026-11-12T00:00:01.000Z",
    outputStatus: "ok",
    outputContracts: [],
  });
  assert.equal(after.phase, "after");
  assert.deepEqual(
    after.parameters.map((parameter) => parameter.value),
    ["20", "2"],
  );
  assert.equal(after.runtime?.exitCode, 0);
  assert.equal(after.schemaVersion, 2);
  assert.equal(after.outputStatus, "ok");
});
