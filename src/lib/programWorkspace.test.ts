import assert from "node:assert/strict";
import test from "node:test";
import {
  projectRevision,
  projectRevisionEquals,
  remapReferenceFile,
} from "./programWorkspace.ts";

test("remaps only extensionless file references after a file rename", () => {
  assert.equal(
    remapReferenceFile(
      "@old[In].pressure",
      "C:\\case\\old.ccl",
      "C:\\case\\new.cse",
    ),
    "@new[In].pressure",
  );
  assert.equal(
    remapReferenceFile(
      "@old[Out].pressure",
      "C:\\case\\old.ccl",
      "C:\\case\\new.cse",
    ),
    "@new[Out].pressure",
  );
  assert.equal(
    remapReferenceFile(
      "@old.ccl[In].pressure",
      "C:\\case\\old.ccl",
      "C:\\case\\new.cse",
    ),
    "@old.ccl[In].pressure",
  );
});

test("compares project revisions without serializing unchanged file bodies", () => {
  const file = {
    path: "files/input.ccl",
    name: "input.ccl",
    content: "value = 1\n",
    lineEnding: "\n" as const,
    size: 10,
    roles: ["input" as const],
  };
  const snapshot = {
    name: "工程",
    program: "/opt/solver",
    arguments: "",
    workingDirectory: "files",
    files: [file],
    bindings: [],
  };
  const first = projectRevision(snapshot);
  const same = projectRevision({ ...snapshot, files: [file] });
  assert.equal(projectRevisionEquals(first, same), true);

  const changed = projectRevision({
    ...snapshot,
    files: [{ ...file, content: "value = 2\n" }],
  });
  assert.equal(projectRevisionEquals(first, changed), false);
});
