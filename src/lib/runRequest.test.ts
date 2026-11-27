import assert from "node:assert/strict";
import test from "node:test";
import {
  LEGACY_RUN_REQUEST_VERSION,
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

test("still parses legacy selector input overrides", () => {
  const overrides = parseRunRequest({
    schema: RUN_REQUEST_SCHEMA,
    schemaVersion: LEGACY_RUN_REQUEST_VERSION,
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
  });

  assert.deepEqual(overrides, [
    {
      fileName: "case.ccl",
      parameterName: "温度",
      value: "20",
    },
  ]);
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

test("rejects invalid legacy run request selectors and values", () => {
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: LEGACY_RUN_REQUEST_VERSION,
        overrides: [
          {
            selector: { type: "path", value: "x" },
            value: "1",
          },
        ],
      }),
    /选择器类型无效/,
  );
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: LEGACY_RUN_REQUEST_VERSION,
        overrides: [
          {
            selector: { type: "bindingId", id: "legacy-id" },
            value: "1",
          },
        ],
      }),
    /选择器类型无效/,
  );
  assert.throws(
    () =>
      parseRunRequest({
        schema: RUN_REQUEST_SCHEMA,
        schemaVersion: LEGACY_RUN_REQUEST_VERSION,
        overrides: [
          {
            selector: {
              type: "parameter",
              fileName: "case.ccl",
              parameterName: "温度",
            },
            value: 1,
          },
        ],
      }),
    /覆盖项结构无效/,
  );
});
