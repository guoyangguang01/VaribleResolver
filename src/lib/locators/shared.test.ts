import assert from "node:assert/strict";
import test from "node:test";
import { sourceLines } from "./shared.ts";

test("reuses source line parsing until the source text changes", () => {
  const source = "first = 1\nsecond = 2\n";
  const first = sourceLines(source);
  assert.equal(sourceLines(source), first);
  assert.equal(first.length, 3);

  const changed = sourceLines(`${source}third = 3\n`);
  assert.notEqual(changed, first);
  assert.equal(changed.length, 4);
  assert.equal(changed[2].text, "third = 3");
});
