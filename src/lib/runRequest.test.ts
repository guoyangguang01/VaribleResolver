import assert from "node:assert/strict";
import test from "node:test";
import {
  parseRunRequest,
  RUN_REQUEST_SCHEMA,
  RUN_REQUEST_VERSION,
} from "./runRequest.ts";

test("parses fully qualified input parameter overrides", () => {
  const overrides = parseRunRequest({
    schema: RUN_REQUEST_SCHEMA,
    schemaVersion: RUN_REQUEST_VERSION,
    overrides: {
      "case.ccl.温度": "20",
      "CFX1.入口温度": "550",
      "自由参数.材料": "steel",
    },
  });

  assert.deepEqual(overrides, [
    {
      fileName: "case.ccl",
      parameterName: "温度",
      value: "20",
    },
    {
      fileName: "CFX1",
      parameterName: "入口温度",
      value: "550",
    },
    {
      fileName: "自由参数",
      parameterName: "材料",
      value: "steel",
    },
  ]);
});

test("rejects old run request versions", () => {
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: 2,
        overrides: [
          {
            selector: {
              type: "parameter",
              fileName: "case.ccl",
              parameterName: "温度",
            },
            value: "20",
          },
        ],
      }),
    /v3 JSON/,
  );
});

test("rejects invalid fully qualified overrides", () => {
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: RUN_REQUEST_VERSION,
        overrides: {
          "CFX1": "20",
        },
      }),
    /应为 文件名\.参数名/,
  );
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: RUN_REQUEST_VERSION,
        overrides: {
          "CFX1.入口温度": 20,
        },
      }),
    /必须是字符串/,
  );
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: RUN_REQUEST_VERSION,
        overrides: [],
      }),
    /overrides 必须是对象/,
  );
});
