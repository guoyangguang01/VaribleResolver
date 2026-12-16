import assert from "node:assert/strict";
import test from "node:test";
import {
  createBindingFromLocator,
  createLaunchFile,
  createLocatorForMode,
} from "./launcher.ts";
import {
  executeProjectWithOverrides,
  mergeInputOverrides,
  type ProjectExecutionAdapter,
  type ProjectExecutionSnapshot,
  type ProjectProgramRequest,
  type ProjectProgramResult,
} from "./projectExecution.ts";

test("runtime input overrides replace default input values", () => {
  const merged = mergeInputOverrides(
    [
      {
        fileName: "input.txt",
        parameterName: "温度",
        value: "20",
      },
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "10",
      },
    ],
    [
      {
        fileName: "input",
        parameterName: "温度",
        value: "42",
      },
    ],
  );

  assert.deepEqual(merged, [
    {
      fileName: "input",
      parameterName: "温度",
      value: "42",
    },
    {
      fileName: "input.txt",
      parameterName: "压力",
      value: "10",
    },
  ]);
});

const INPUT_PATH = "C:\\case\\input.txt";
const OUTPUT_PATH = "C:\\case\\output.txt";
const UNUSED_INPUT_PATH = "C:\\case\\unused.txt";

function buildSnapshot(): ProjectExecutionSnapshot {
  const inputFile = createLaunchFile(
    INPUT_PATH,
    "pressure = 10\n",
  );
  const outputFile = createLaunchFile(
    OUTPUT_PATH,
    "result = 20\n",
  );
  const input = {
    ...createBindingFromLocator(
      inputFile,
      createLocatorForMode("fixedLength", {
        startRowIndex: 1,
        startColumnIndex: 11,
        endRowIndex: 1,
        endColumnIndex: 13,
      }),
      "input",
      "压力",
    ),
    parameterType: "number" as const,
  };
  const output = {
    ...createBindingFromLocator(
      outputFile,
      createLocatorForMode("fixedLength", {
        startRowIndex: 1,
        startColumnIndex: 9,
        endRowIndex: 1,
        endColumnIndex: 11,
      }),
      "output",
      "结果",
    ),
    parameterType: "number" as const,
  };
  return {
    program: "C:\\solver.exe",
    arguments: "--pressure @input[In].压力",
    workingDirectory: "C:\\case",
    files: [inputFile, outputFile],
    bindings: [input, output],
  };
}

class MemoryAdapter implements ProjectExecutionAdapter {
  readonly files = new Map<string, string>();
  readonly requests: ProjectProgramRequest[] = [];
  readonly writtenSnapshots: Array<Map<string, string>> = [];
  readonly prepareSnapshots: Array<Map<string, string>> = [];
  readonly readPaths: string[] = [];
  onPrepare: (() => void) | null = null;
  runResult: ProjectProgramResult = {
    status: "completed",
    exitCode: 0,
    signal: null,
    error: null,
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
    durationMs: 12,
  };
  onRun:
    | ((request: ProjectProgramRequest) => Promise<void> | void)
    | null = (request) => {
    this.files.set(
      OUTPUT_PATH,
      `result = ${request.args.at(-1) === "25" ? "45" : "20"}\n`,
    );
  };

  constructor(files: Array<[string, string]>) {
    for (const [filePath, content] of files) {
      this.files.set(filePath, content);
    }
  }

  async readFile(filePath: string) {
    this.readPaths.push(filePath);
    const normalizedTarget = filePath.replace(/\\/g, "/");
    const entry = [...this.files.entries()].find(
      ([candidate]) => candidate.replace(/\\/g, "/") === normalizedTarget,
    );
    const content = entry?.[1];
    return content === undefined
      ? null
      : { path: filePath, content };
  }

  async writeFiles(
    files: Array<{ path: string; content: string }>,
  ) {
    for (const file of files) this.files.set(file.path, file.content);
    this.writtenSnapshots.push(new Map(this.files));
    return files.map((file) => file.path);
  }

  async prepareRunWorkspace() {
    this.onPrepare?.();
    this.prepareSnapshots.push(new Map(this.files));
    for (const [filePath, content] of this.files) {
      this.files.set(
        filePath,
        content.replaceAll(
          "#UCW_PRJ_DIR#",
          "C:\\generated\\run",
        ),
      );
    }
  }

  async listFiles(request: { root: string; recursive?: boolean }) {
    const root = request.root.replace(/\\/g, "/").replace(/\/+$/, "");
    return [...this.files.keys()]
      .map((filePath) => filePath.replace(/\\/g, "/"))
      .filter((filePath) => filePath.startsWith(`${root}/`))
      .map((filePath) => filePath.slice(root.length + 1))
      .filter(
        (relativePath) =>
          request.recursive === true || !relativePath.includes("/"),
      )
      .sort();
  }

  async runProgram(request: ProjectProgramRequest) {
    this.requests.push(request);
    await this.onRun?.(request);
    return this.runResult;
  }
}

test("passes timeout and cancellation signal to the program adapter", async () => {
  const adapter = new MemoryAdapter([[INPUT_PATH, "pressure = 10\n"]]);
  const controller = new AbortController();
  await executeProjectWithOverrides({
    snapshot: {
      ...buildSnapshot(),
      timeoutMs: 2500,
    },
    projectDirectory: "/run",
    signal: controller.signal,
    adapter,
  });
  assert.equal(adapter.requests[0].timeoutMs, 2500);
  assert.equal(adapter.requests[0].signal, controller.signal);
});

test("marks missing required and optional outputs differently", async () => {
  const adapter = new MemoryAdapter([[INPUT_PATH, "pressure = 10\n"]]);
  adapter.onRun = null;
  const base = buildSnapshot();
  const outputBinding = base.bindings.find(
    (binding) => binding.direction === "output",
  );
  assert.ok(outputBinding);
  outputBinding.outputName = "结果";
  const required = await executeProjectWithOverrides({
    snapshot: {
      ...base,
      outputs: [
        {
          name: "结果",
          runtimePath: "output.txt",
          required: true,
          seed: "never",
          discovery: { type: "path" },
        },
      ],
    },
    projectDirectory: "C:\\case",
    adapter,
  });
  assert.equal(required.outputContracts[0].status, "missingRequired");
  assert.equal(required.outputStatus, "failed");

  const optional = await executeProjectWithOverrides({
    snapshot: {
      ...base,
      outputs: [
        {
          name: "结果",
          runtimePath: "output.txt",
          required: false,
          seed: "never",
          discovery: { type: "path" },
        },
      ],
    },
    projectDirectory: "C:\\case",
    adapter,
  });
  assert.equal(optional.outputContracts[0].status, "missingOptional");
  assert.equal(optional.outputStatus, "ok");
});

test("extracts a single glob result and rejects ambiguous parameter sources", async () => {
  const base = buildSnapshot();
  const output = base.bindings.find(
    (binding) => binding.direction === "output",
  );
  assert.ok(output);
  output.outputName = "结果";
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    ["C:\\case\\results\\a.csv", "result = 33\n"],
  ]);
  adapter.onRun = null;
  const single = await executeProjectWithOverrides({
    snapshot: {
      ...base,
      outputs: [
        {
          name: "结果",
          runtimePath: "results/**/*.csv",
          required: true,
          seed: "never",
          discovery: { type: "glob", maxMatches: 1 },
        },
      ],
    },
    projectDirectory: "C:\\case",
    adapter,
  });
  assert.equal(single.outputContracts[0].status, "found");
  assert.equal(single.outputs[0].value, "33");
  assert.equal(single.outputStatus, "ok");

  adapter.files.set("C:\\case\\results\\b.csv", "result = 44\n");
  const ambiguous = await executeProjectWithOverrides({
    snapshot: {
      ...base,
      outputs: [
        {
          name: "结果",
          runtimePath: "results/**/*.csv",
          required: true,
          seed: "never",
          discovery: { type: "glob" },
        },
      ],
    },
    projectDirectory: "C:\\case",
    adapter,
  });
  assert.equal(ambiguous.outputContracts[0].status, "found");
  assert.match(ambiguous.outputs[0].error ?? "", /匹配多个文件/);
  assert.equal(ambiguous.outputStatus, "failed");
});

test("expands parameter paths before locator writes and before validation", async () => {
  const inputPath = "C:\\generated\\run\\files\\input.txt";
  const inputFile = createLaunchFile(
    inputPath,
    "script = old\n",
  );
  const binding = {
    ...createBindingFromLocator(
      inputFile,
      createLocatorForMode("fixedLength", {
        startRowIndex: 1,
        startColumnIndex: 9,
        endRowIndex: 1,
        endColumnIndex: 12,
      }),
      "input",
      "脚本",
    ),
    parameterType: "path" as const,
  };
  const adapter = new MemoryAdapter([
    [inputPath, "script = old\n"],
  ]);
  const events: string[] = [];
  adapter.onPrepare = () => {
    events.push("prepare");
  };
  adapter.onRun = () => {
    events.push("run");
  };

  await executeProjectWithOverrides({
    snapshot: {
      program: "C:\\solver.exe",
      arguments: '--script "@input[In].脚本"',
      workingDirectory: "C:\\generated\\run",
      files: [inputFile],
      bindings: [binding],
    },
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "脚本",
        value: "#UCW_PRJ_DIR#\\files\\case.ccl",
      },
    ],
    projectDirectory: "C:\\generated\\run",
    onBeforeRun: ({ inputs }) => {
      events.push("before");
      assert.equal(adapter.requests.length, 0);
      assert.equal(
        adapter.files.get(inputPath),
        "script = C:\\generated\\run\\files\\case.ccl\n",
      );
      assert.equal(inputs[0].effectiveValue, "C:\\generated\\run\\files\\case.ccl");
    },
    adapter,
  });

  assert.deepEqual(events, ["prepare", "before", "run"]);
  assert.equal(adapter.prepareSnapshots.length, 1);
  assert.equal(
    adapter.prepareSnapshots[0].get(inputPath),
    "script = old\n",
  );
  assert.equal(
    adapter.files.get(inputPath),
    "script = C:\\generated\\run\\files\\case.ccl\n",
  );
  assert.deepEqual(adapter.requests[0].args, [
    "--script",
    "C:\\generated\\run\\files\\case.ccl",
  ]);
});

test("expands software and project directory macros to different roots", async () => {
  const snapshot = buildSnapshot();
  snapshot.program = "#UCW_EXE_DIR#\\bin\\solver.exe";
  snapshot.arguments =
    '--config @input[In].压力 --tool "#UCW_EXE_DIR#\\tools\\helper.exe" --case "#UCW_PRJ_DIR#\\files\\case.ccl"';
  snapshot.workingDirectory = "#UCW_EXE_DIR#\\work";
  snapshot.bindings[0] = {
    ...snapshot.bindings[0],
    parameterType: "path",
  };
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  await executeProjectWithOverrides({
    snapshot,
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "#UCW_EXE_DIR#\\configs\\case.ccl",
      },
    ],
    projectDirectory: "C:\\generated\\run",
    softwareDirectory: "D:\\Program Studio",
    adapter,
  });

  assert.equal(
    adapter.requests[0].program,
    "D:\\Program Studio\\bin\\solver.exe",
  );
  assert.equal(
    adapter.requests[0].cwd,
    "D:\\Program Studio\\work",
  );
  assert.deepEqual(adapter.requests[0].args, [
    "--config",
    "D:\\Program Studio\\configs\\case.ccl",
    "--tool",
    "D:\\Program Studio\\tools\\helper.exe",
    "--case",
    "C:\\generated\\run\\files\\case.ccl",
  ]);
});

test("applies an input override by file and parameter name", async () => {
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);
  const result = await executeProjectWithOverrides({
    snapshot: buildSnapshot(),
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "25",
      },
    ],
    adapter,
  });

  assert.equal(adapter.requests.length, 1);
  assert.deepEqual(adapter.requests[0].args, [
    "--pressure",
    "25",
  ]);
  assert.equal(adapter.requests[0].cwd, "C:\\case");
  assert.equal(result.runtime.status, "completed");
  assert.equal(result.inputs[0].originalValue, "10");
  assert.equal(result.inputs[0].requestedValue, "25");
  assert.equal(result.inputs[0].effectiveValue, "25");
  assert.equal(result.outputs[0].value, "45");
  assert.equal("comparisons" in result, false);
  assert.equal("restoreErrors" in result, false);
  assert.equal(adapter.files.get(INPUT_PATH), "pressure = 25\n");
  assert.equal(adapter.files.get(OUTPUT_PATH), "result = 45\n");
});

test("preserves each input file's line ending when writing overrides", async () => {
  for (const lineEnding of ["\n", "\r\n", "\r"] as const) {
    const adapter = new MemoryAdapter([
      [INPUT_PATH, `pressure = 10${lineEnding}`],
      [OUTPUT_PATH, `result = 20${lineEnding}`],
    ]);
    adapter.onRun = (request) => {
      const value = request.args.at(-1) === "25" ? "45" : "20";
      adapter.files.set(OUTPUT_PATH, `result = ${value}${lineEnding}`);
    };

    const result = await executeProjectWithOverrides({
      snapshot: buildSnapshot(),
      overrides: [
        {
          fileName: "input.txt",
          parameterName: "压力",
          value: "25",
        },
      ],
      adapter,
    });

    assert.equal(
      adapter.files.get(INPUT_PATH),
      `pressure = 25${lineEnding}`,
    );
    assert.equal(
      adapter.files.get(OUTPUT_PATH),
      `result = 45${lineEnding}`,
    );
    assert.equal(result.outputs[0].value, "45");
  }
});

test("matches an input override by the file stem", async () => {
  const snapshot = buildSnapshot();
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  const result = await executeProjectWithOverrides({
    snapshot,
    overrides: [
      {
        fileName: "input",
        parameterName: "压力",
        value: "25",
      },
    ],
    adapter,
  });

  assert.equal(result.inputs[0].parameterKey, "input.txt.压力");
  assert.equal(result.inputs[0].effectiveValue, "25");
  assert.equal(result.outputs[0].value, "45");
});

test("writes a primary input value to every referencing file", async () => {
  const snapshot = buildSnapshot();
  const aliasFile = createLaunchFile(
    "C:\\case\\alias.txt",
    "pressure = 10\n",
  );
  const alias = {
    ...snapshot.bindings[0],
    name: "副本压力",
    filePath: aliasFile.path,
    inputReference: "@input[In].压力",
  };
  snapshot.files.push(aliasFile);
  snapshot.bindings.push(alias);
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [aliasFile.path, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  const result = await executeProjectWithOverrides({
    snapshot,
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "25",
      },
    ],
    adapter,
  });

  assert.equal(adapter.files.get(INPUT_PATH), "pressure = 25\n");
  assert.equal(adapter.files.get(aliasFile.path), "pressure = 25\n");
  assert.equal(result.inputs.length, 2);
  assert.deepEqual(
    result.inputs.map((input) => input.effectiveValue),
    ["25", "25"],
  );
});

test("rejects assigning a referencing input directly", async () => {
  const snapshot = buildSnapshot();
  const mainFile = createLaunchFile(
    "C:\\case\\main.txt",
    "pressure = 10\n",
  );
  const primary = {
    ...snapshot.bindings[0],
    name: "主压力",
    filePath: mainFile.path,
  };
  const alias = {
    ...snapshot.bindings[0],
    inputReference: "@main[In].主压力",
  };
  snapshot.files.push(mainFile);
  snapshot.bindings = [primary, alias, snapshot.bindings[1]];
  const adapter = new MemoryAdapter([
    [mainFile.path, "pressure = 10\n"],
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  await assert.rejects(
    () =>
      executeProjectWithOverrides({
        snapshot,
        overrides: [
          {
            fileName: "input.txt",
            parameterName: "压力",
            value: "25",
          },
        ],
        adapter,
      }),
    /请改为覆盖主参数/,
  );
  assert.equal(adapter.requests.length, 0);
});

test("does not read or write input files outside the override targets", async () => {
  const snapshot = buildSnapshot();
  const unusedFile = createLaunchFile(
    UNUSED_INPUT_PATH,
    "unused = 7\n",
  );
  const unusedBinding = {
    ...createBindingFromLocator(
      unusedFile,
      createLocatorForMode("fixedLength", {
        startRowIndex: 1,
        startColumnIndex: 10,
        endRowIndex: 1,
        endColumnIndex: 11,
      }),
      "input",
      "未覆盖参数",
    ),
    parameterType: "number" as const,
  };
  snapshot.files.push(unusedFile);
  snapshot.bindings.splice(1, 0, unusedBinding);
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [UNUSED_INPUT_PATH, "unused = 7\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  await executeProjectWithOverrides({
    snapshot,
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "25",
      },
    ],
    adapter,
  });

  assert.equal(adapter.readPaths.includes(UNUSED_INPUT_PATH), false);
  assert.equal(adapter.files.get(UNUSED_INPUT_PATH), "unused = 7\n");
});

test("rejects unknown and output parameter overrides before writing files", async () => {
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  await assert.rejects(
    () =>
      executeProjectWithOverrides({
        snapshot: buildSnapshot(),
        overrides: [
          {
            fileName: "input.txt",
            parameterName: "unknown",
            value: "1",
          },
        ],
        adapter,
      }),
    /未找到可覆盖的输入参数/,
  );
  assert.equal(adapter.requests.length, 0);

  await assert.rejects(
    () =>
      executeProjectWithOverrides({
        snapshot: buildSnapshot(),
        overrides: [
          {
            fileName: "output.txt",
            parameterName: "结果",
            value: "99",
          },
        ],
        adapter,
      }),
    /输出参数，不能覆盖/,
  );
  assert.equal(adapter.requests.length, 0);
});

test("rejects ambiguous names and duplicate binding selectors", async () => {
  const snapshot = buildSnapshot();
  snapshot.bindings.push({
    ...snapshot.bindings[0],
  });
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  await assert.rejects(
    () =>
      executeProjectWithOverrides({
        snapshot,
        overrides: [
          {
            fileName: "input.txt",
            parameterName: "压力",
            value: "25",
          },
        ],
        adapter,
      }),
    /对应多个输入绑定/,
  );

  const stableSnapshot = buildSnapshot();
  await assert.rejects(
    () =>
      executeProjectWithOverrides({
        snapshot: stableSnapshot,
        overrides: [
          {
            fileName: "input.txt",
            parameterName: "压力",
            value: "25",
          },
          {
            fileName: "input.txt",
            parameterName: "压力",
            value: "30",
          },
        ],
        adapter,
      }),
    /重复覆盖/,
  );
  assert.equal(adapter.requests.length, 0);
});

test("returns extracted outputs even when the program fails", async () => {
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);
  adapter.runResult = {
    status: "failed",
    exitCode: 2,
    signal: null,
    error: null,
    stdout: "partial",
    stderr: "failed",
    stdoutTruncated: false,
    stderrTruncated: false,
    durationMs: 30,
  };
  adapter.onRun = () => {
    adapter.files.set(OUTPUT_PATH, "result = 33\n");
  };

  const result = await executeProjectWithOverrides({
    snapshot: buildSnapshot(),
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "15",
      },
    ],
    adapter,
  });

  assert.equal(result.runtime.status, "failed");
  assert.equal(result.outputs[0].value, "33");
  assert.equal("comparisons" in result, false);
  assert.equal(adapter.files.get(INPUT_PATH), "pressure = 15\n");
  assert.equal(adapter.files.get(OUTPUT_PATH), "result = 33\n");
});

test("passes a free input parameter without touching any input file", async () => {
  const snapshot = buildSnapshot();
  snapshot.arguments =
    "--material @自由参数[In].材料 --pressure @input[In].压力";
  snapshot.bindings.unshift({
    scope: "free",
    name: "材料",
    direction: "input",
    value: "steel",
    parameterType: "text",
    defaultValue: "steel",
    unit: "",
    description: "",
  });
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  const result = await executeProjectWithOverrides({
    snapshot,
    overrides: [
      {
        fileName: "自由参数",
        parameterName: "材料",
        value: "aluminum",
      },
    ],
    adapter,
  });

  assert.deepEqual(adapter.requests[0].args, [
    "--material",
    "aluminum",
    "--pressure",
    "10",
  ]);
  assert.equal(adapter.readPaths.includes(INPUT_PATH), false);
  assert.equal(result.inputs[0].parameterKey, "自由参数.材料");
  assert.equal(result.inputs[0].filePath, undefined);
  assert.equal(result.inputs[0].effectiveValue, "aluminum");
});

test("returns referenced and manual free output values", async () => {
  const snapshot = buildSnapshot();
  snapshot.bindings.push(
    {
      scope: "free",
      name: "引用结果",
      direction: "output",
      outputReference: "@output[Out].结果",
      value: "",
      parameterType: "number",
      defaultValue: "",
      unit: "",
      description: "",
    },
    {
      scope: "free",
      name: "手动结果",
      direction: "output",
      value: "manual",
      parameterType: "text",
      defaultValue: "",
      unit: "",
      description: "",
    },
  );
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  const result = await executeProjectWithOverrides({
    snapshot,
    overrides: [
      {
        fileName: "input.txt",
        parameterName: "压力",
        value: "25",
      },
    ],
    adapter,
  });

  assert.equal(
    result.outputs.find(
      (output) => output.parameterKey === "自由参数.引用结果",
    )?.value,
    "45",
  );
  assert.equal(
    result.outputs.find(
      (output) => output.parameterKey === "自由参数.手动结果",
    )?.value,
    "manual",
  );
});

test("does not write any input when an input value is invalid", async () => {
  const adapter = new MemoryAdapter([
    [INPUT_PATH, "pressure = 10\n"],
    [OUTPUT_PATH, "result = 20\n"],
  ]);

  await assert.rejects(
    () =>
      executeProjectWithOverrides({
        snapshot: buildSnapshot(),
        overrides: [
          {
            fileName: "input.txt",
            parameterName: "压力",
            value: "not-a-number",
          },
        ],
        adapter,
      }),
    /有效数值/,
  );
  assert.equal(adapter.writtenSnapshots.length, 0);
  assert.equal(adapter.requests.length, 0);
});
