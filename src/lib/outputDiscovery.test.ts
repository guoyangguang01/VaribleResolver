import assert from "node:assert/strict";
import test from "node:test";
import {
  compileOutputGlob,
  discoverOutputContract,
  type ProjectOutputSpec,
} from "./outputDiscovery.ts";

function output(
  overrides: Partial<ProjectOutputSpec> = {},
): ProjectOutputSpec {
  return {
    name: "report",
    runtimePath: "results/report.txt",
    required: true,
    seed: "never",
    discovery: { type: "path" },
    ...overrides,
  };
}

test("compiles the supported glob subset without crossing segments", () => {
  const pattern = compileOutputGlob("results/**/*.csv");
  assert.equal(pattern.test("results/a.csv"), true);
  assert.equal(pattern.test("results/run/a.csv"), true);
  assert.equal(pattern.test("results/a.txt"), false);
  assert.equal(compileOutputGlob("*.csv").test("nested/a.csv"), false);
  assert.equal(compileOutputGlob("a?.txt").test("ab.txt"), true);
  assert.equal(compileOutputGlob("a?.txt").test("abc.txt"), false);
  assert.throws(() => compileOutputGlob("../*.csv"), /无效或越界/);
  assert.throws(() => compileOutputGlob("/tmp/*.csv"), /无效或越界/);
});

test("evaluates fixed paths as required or optional", () => {
  assert.equal(
    discoverOutputContract(output(), ["results/report.txt"]).status,
    "found",
  );
  assert.equal(discoverOutputContract(output(), []).status, "missingRequired");
  assert.equal(
    discoverOutputContract(output({ required: false }), []).status,
    "missingOptional",
  );
});

test("evaluates glob match bounds and deterministic ordering", () => {
  const spec = output({
    runtimePath: "results/**/*.csv",
    discovery: { type: "glob", minMatches: 1, maxMatches: 2 },
  });
  const found = discoverOutputContract(spec, [
    "results/b.csv",
    "results/a.csv",
    "unused.txt",
  ]);
  assert.equal(found.status, "found");
  assert.deepEqual(found.matchedFiles, [
    "results/a.csv",
    "results/b.csv",
  ]);
  assert.equal(
    discoverOutputContract(spec, [
      "results/a.csv",
      "results/b.csv",
      "results/c.csv",
    ]).status,
    "ambiguous",
  );
});

test("supports recursive directory scans with include and exclude filters", () => {
  const spec = output({
    runtimePath: "results",
    discovery: {
      type: "directory",
      recursive: true,
      include: "**/*.csv",
      exclude: "tmp-*",
    },
  });
  const result = discoverOutputContract(spec, [
    "results/root.csv",
    "results/tmp-debug.csv",
    "results/nested/curve.csv",
    "results/nested/debug.txt",
  ]);
  assert.equal(result.status, "found");
  assert.deepEqual(result.matchedFiles, [
    "results/nested/curve.csv",
    "results/root.csv",
  ]);
});

test("reads manifest outputs by output name or explicit key", () => {
  const files = ["results/a.csv", "results/b.csv"];
  const manifest = JSON.stringify({
    outputs: {
      report: ["results/a.csv", "results/b.csv"],
      summary: "results/a.csv",
    },
  });
  const report = discoverOutputContract(
    output({
      runtimePath: "result/manifest.json",
      discovery: { type: "manifest", maxMatches: 2 },
    }),
    files,
    manifest,
  );
  assert.equal(report.status, "found");
  assert.deepEqual(report.matchedFiles, files);

  const summary = discoverOutputContract(
    output({
      runtimePath: "result/manifest.json",
      discovery: { type: "manifest", key: "summary" },
    }),
    files,
    manifest,
  );
  assert.deepEqual(summary.matchedFiles, ["results/a.csv"]);
  assert.equal(
    discoverOutputContract(
      output({
        runtimePath: "result/manifest.json",
        discovery: { type: "manifest", key: "missing" },
      }),
      files,
      manifest,
    ).status,
    "missingRequired",
  );
  assert.equal(
    discoverOutputContract(
      output({
        runtimePath: "result/manifest.json",
        discovery: { type: "manifest" },
      }),
      files,
      "not-json",
    ).status,
    "error",
  );
});
