import { expect, test, type Page } from "./electron-fixture";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function writeJson(filePath: string, value: unknown) {
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
}

async function selectInRunner(page: Page, text: string) {
  const host = page.locator(
    "#program-runner .runner-editor-shell .codemirror-host",
  );
  const selected = await host.evaluate((element, input) => {
    const view = (element as HTMLElement & { __cmView?: any }).__cmView;
    if (!view) throw new Error("CodeMirror view not found");
    const source = view.state.doc.toString();
    const start = source.indexOf(input.text);
    if (start < 0) throw new Error(`Text not found: ${input.text}`);
    view.focus();
    view.dispatch({
      selection: { anchor: start, head: start + input.text.length },
      scrollIntoView: true,
    });
    return source.slice(start, start + input.text.length);
  }, { text });

  expect(selected).toBe(text);
  await expect(
    page.locator(".runner-selection-bar strong"),
  ).toContainText(text);
}

async function openEditorContextMenu(page: Page) {
  const host = page.locator(
    "#program-runner .runner-editor-shell .codemirror-host",
  );
  await host.evaluate((element) => {
    const view = (element as HTMLElement & { __cmView?: any }).__cmView;
    if (!view) throw new Error("CodeMirror view not found");
    const position = view.state.selection.main.from;
    const coordinates = view.coordsAtPos(position) ?? {
      left: 160,
      top: 160,
    };
    view.contentDOM.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: coordinates.left + 2,
        clientY: coordinates.top + 8,
      }),
    );
  });
  await expect(
    page.getByRole("menu", { name: "编辑器参数菜单" }),
  ).toBeVisible();
}

async function chooseProjectAction(page: Page, name: string) {
  const runner = page.locator("#program-runner");
  await runner.locator('summary[aria-label="工程菜单"]').click();
  await runner.getByRole("menuitem", { name, exact: true }).click();
}

async function loadExampleProject(page: Page) {
  await chooseProjectAction(page, "打开默认测试工程");
}

async function chooseViewAction(page: Page, name: string) {
  const runner = page.locator("#program-runner");
  await runner.locator('summary[aria-label="视图菜单"]').click();
  await runner
    .locator(".view-menu-popover button")
    .filter({ hasText: name })
    .click();
}

async function addParameterFromContextMenu(
  page: Page,
  direction: "输入" | "输出",
) {
  await openEditorContextMenu(page);
  await page
    .getByRole("menu", { name: "编辑器参数菜单" })
    .getByRole("menuitem", { name: `添加为${direction}参数` })
    .click();
}

test.describe("default fa1 project", () => {
  test.use({ startWithDefaultProject: true });

  test("opens the fa1 test case as an existing project on startup", async ({
    page,
  }) => {
    const runner = page.locator("#program-runner");

    await expect(runner.getByLabel("工程名称")).toHaveValue(
      "fa1 标准执行示例",
    );
    await expect(runner.getByLabel("有未保存的更改")).toHaveCount(0);
    await expect(runner.locator(".runner-project-path")).toContainText(
      path.join(process.cwd(), "default-project"),
    );
    await expect(runner.locator(".runner-binding")).toHaveCount(153);
    await expect(runner.locator(".runner-notice")).toContainText(
      "已打开默认测试工程",
    );

    await runner.getByRole("tab", { name: "资源" }).click();
    await expect(runner.locator(".runner-file-item")).toHaveCount(9);
  });
});

test("opens the default test project from the project menu", async ({ page }) => {
  const runner = page.locator("#program-runner");
  await expect(runner.getByLabel("工程名称")).toHaveValue("未命名工程");

  await chooseProjectAction(page, "打开默认测试工程");

  await expect(runner.getByLabel("工程名称")).toHaveValue("fa1 标准执行示例");
  await expect(runner.locator(".runner-notice")).toContainText(
    "已打开默认测试工程",
  );
});

test("creates input and output bindings from the editor context menu", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await runner.scrollIntoViewIfNeeded();

  await runner.locator("input.file-input").setInputFiles({
    name: "result.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("INPUT: initial\nRESULT: 12.5\nSTATUS: OK\n"),
  });

  const fileButton = runner
    .locator(".runner-file-select")
    .filter({ hasText: "result.txt" });
  await expect(fileButton).toBeVisible();
  await expect(runner.getByRole("button", { name: /下载/ })).toHaveCount(0);
  await fileButton.click();
  await expect(
    runner.locator(".runner-editor-heading strong"),
  ).toHaveText("files/result.txt");

  await selectInRunner(page, "initial");
  await addParameterFromContextMenu(page, "输入");
  await expect(runner.getByLabel("当前输入值")).toHaveCount(0);
  const defaultValue = runner.getByLabel("参数默认值");
  await expect(defaultValue).toHaveValue("initial");
  await defaultValue.fill("changed");
  await runner
    .getByRole("button", { name: "修改 initial 定位" })
    .click();
  await expect(runner.getByLabel("自动定位起始行")).toHaveAttribute(
    "readonly",
    "",
  );
  await expect(runner.getByLabel("自动定位起始列")).toHaveAttribute(
    "readonly",
    "",
  );
  await expect(runner.getByLabel("自动定位 Token 信息")).toContainText(
    "Token 数量",
  );
  await expect(runner.getByLabel("自动定位 Token 信息")).toContainText(
    "起始 Token",
  );
  await runner.getByRole("button", { name: "取消" }).click();
  await expect(
    runner.getByRole("button", { name: "写回输入" }),
  ).toHaveCount(0);
  await expect(
    runner.getByRole("button", { name: "提取输出" }),
  ).toHaveCount(0);

  await selectInRunner(page, "12.5");
  await addParameterFromContextMenu(page, "输出");
  await expect(runner.locator(".runner-binding.is-output")).toHaveCount(1);

  await expect(
    runner.getByRole("button", { name: /恢复默认值/ }),
  ).toHaveCount(0);
});

test("relocates parameter rows and keeps undo valid past initial history", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await runner.locator("input.file-input").setInputFiles({
    name: "relocation.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("HEADER\nVALUE: 42\n"),
  });

  await selectInRunner(page, "42");
  await addParameterFromContextMenu(page, "输入");
  await expect(runner.getByLabel("参数默认值")).toHaveValue("42");
  await expect(runner.getByLabel("当前输入值")).toHaveCount(0);

  const editor = runner.locator(
    ".runner-editor-shell .codemirror-host",
  );
  await editor.evaluate((element) => {
    const view = (element as HTMLElement & { __cmView?: any }).__cmView;
    if (!view) throw new Error("CodeMirror view not found");
    view.dispatch({
      changes: { from: 0, to: 0, insert: "EXTRA\n" },
    });
    const source = view.state.doc.toString();
    const from = source.indexOf("42");
    view.dispatch({
      changes: { from, to: from + 2, insert: "43" },
    });
  });
  await expect(
    runner.locator(
      ".runner-property-locator-summary .runner-binding-meta",
    ),
  ).toContainText("R3");
  await expect(runner.getByLabel("参数默认值")).toHaveValue("43");

  await editor.evaluate((element) => {
    const view = (element as HTMLElement & { __cmView?: any }).__cmView;
    if (!view) throw new Error("CodeMirror view not found");
    const source = view.state.doc.toString();
    const from = source.indexOf("43");
    view.dispatch({
      changes: { from, to: from + 2, insert: "" },
    });
  });
  await expect(
    runner.locator(
      ".runner-property-locator-summary .runner-binding-meta",
    ),
  ).toHaveText("定位失效");
  await expect(
    runner.locator(".runner-binding.has-locator-error"),
  ).toBeVisible();

  await editor.evaluate((element) => {
    const view = (element as HTMLElement & { __cmView?: any }).__cmView;
    if (!view) throw new Error("CodeMirror view not found");
    view.focus();
  });
  await page.keyboard.press("Control+z");
  await expect(
    runner.locator(
      ".runner-property-locator-summary .runner-binding-meta",
    ),
  ).toContainText("R3");
  await expect(
    runner.locator(".runner-binding.has-locator-error"),
  ).toHaveCount(0);
  await expect(runner.getByLabel("参数默认值")).toHaveValue("42");

  await page.keyboard.press("Control+z");
  await expect(
    runner.locator(
      ".runner-property-locator-summary .runner-binding-meta",
    ),
  ).toContainText("R2");
  await page.keyboard.press("Control+z");
  await expect(
    runner.locator(
      ".runner-property-locator-summary .runner-binding-meta",
    ),
  ).toContainText("R2");
  await expect(
    runner.locator(".runner-binding.has-locator-error"),
  ).toHaveCount(0);
  await expect(runner.getByLabel("参数默认值")).toHaveValue("42");
});

test("builds a quoted launch command from the program profile", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await runner.scrollIntoViewIfNeeded();

  const programField = runner
    .locator(".runner-field")
    .filter({ hasText: "程序路径" })
    .locator("input");
  const argumentsField = runner
    .locator(".runner-field")
    .filter({ hasText: "参数" })
    .locator("textarea");

  await programField.fill("C:\\Tools\\solver.exe");
  await argumentsField.fill('--input "case one.ccl"');

  await expect(runner.locator(".runner-command-area pre")).toHaveText(
    'C:\\Tools\\solver.exe --input "case one.ccl"',
  );
});

test("uses an editable file path as the file identity", async ({ page }) => {
  const runner = page.locator("#program-runner");
  await runner.locator("input.file-input").setInputFiles({
    name: "result.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("RESULT: 42\n"),
  });

  const pathInput = runner.locator(".runner-file-path-field input");
  await pathInput.fill("C:\\cases\\fa1\\result.txt");
  await pathInput.press("Enter");

  await expect(
    runner.locator(".runner-editor-heading strong"),
  ).toHaveText("C:\\cases\\fa1\\result.txt");
  await expect(
    runner.locator(".runner-file-select").filter({
      hasText: "C:\\cases\\fa1\\result.txt",
    }),
  ).toBeVisible();
});

test("loads the fa1 standard example with path files and row-column parameters", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await loadExampleProject(page);

  await runner.getByRole("tab", { name: "资源" }).click();
  await expect(runner.locator(".runner-file-item")).toHaveCount(9);
  await runner
    .locator(".runner-sidebar-tabs")
    .getByRole("tab", { name: /^参数/ })
    .click();
  await expect(runner.locator(".runner-binding")).toHaveCount(153);
  await expect(runner.locator(".runner-binding.is-input")).toHaveCount(139);
  await expect(runner.locator(".runner-binding.is-output")).toHaveCount(14);
  await expect(runner.locator(".runner-parameter-reference")).toHaveCount(24);
  await expect(
    runner.getByRole("treeitem", {
      name: "输入参数 阀体材料，引用参数",
    }),
  ).toBeVisible();
  await expect(
    runner.locator(".runner-files .runner-parameter-tree-body"),
  ).toBeVisible();
  await expect(
    runner.locator(".runner-controls .runner-property-form"),
  ).toBeVisible();
  await expect(runner.locator(".runner-parameter-panel")).toHaveCount(0);
  await expect(
    runner
      .locator(".runner-editor-shell .cm-variable-highlight")
      .first(),
  ).toBeVisible();
  await runner.getByRole("tab", { name: "资源" }).click();
  await expect(
    runner.locator(".runner-file-select").filter({
      hasText: "files/Stress_Envelope_Summary.txt",
    }),
  ).toBeVisible();
  await runner
    .locator(".runner-sidebar-tabs")
    .getByRole("tab", { name: /^参数/ })
    .click();
  await runner.getByRole("tab", { name: "启动配置" }).click();
  await expect(runner.getByLabel("启动方式")).toHaveValue("direct");
  await expect(
    runner
      .locator(".runner-field")
      .filter({ hasText: "程序路径" })
      .locator("input"),
  ).toHaveValue(
    "%AWP_ROOT195%/Framework/bin/Win64/RunWB2.exe",
  );
  await expect(
    runner
      .locator(".runner-field")
      .filter({ hasText: "工作目录" })
      .locator("input"),
  ).toHaveValue("#UCW_PRJ_DIR#");
  await expect(
    runner.locator(".runner-inspector-scroll textarea"),
  ).toHaveValue('-X -R "#UCW_PRJ_DIR#/files/workbench.wbjn"');
  await expect(runner.locator(".runner-notice")).toContainText(
    "9 个路径文件，153 个标准参数",
  );

  await runner
    .getByRole("treeitem", {
      name: "输出参数 CFX速度云图",
    })
    .click();
  await runner.getByRole("tab", { name: "参数属性" }).click();
  const freeLocatorInfo = runner.getByLabel("参数定位信息");
  await expect(freeLocatorInfo).toContainText("不关联文件");
  await expect(runner.getByLabel("参数默认值")).toHaveValue(
    "#UCW_PRJ_DIR#\\files\\V1.png",
  );

  await runner
    .locator(".runner-binding.is-output")
    .filter({ hasText: "全局最大应力" })
    .click();
  await runner.getByRole("tab", { name: "参数属性" }).click();
  const fixedLocatorInfo = runner.getByLabel("参数定位信息");
  await expect(fixedLocatorInfo).toContainText("固定长度");
  await expect(fixedLocatorInfo).toContainText("起始行");
  await expect(fixedLocatorInfo).toContainText("结束列");
  await expect(runner.getByLabel("参数名")).toHaveValue(/全局最大应力/);
});

test("highlights Python syntax in the light theme", async ({ page }) => {
  const runner = page.locator("#program-runner");
  await loadExampleProject(page);
  await runner.locator('summary[aria-label="视图菜单"]').click();
  await runner.getByRole("menuitemradio", { name: "亮色" }).click();
  await runner
    .locator(".runner-sidebar-tabs")
    .getByRole("tab", { name: "资源" })
    .click();
  await runner
    .locator(".runner-file-select")
    .filter({ hasText: "Mechanical_Thermal.py" })
    .click();

  await expect(runner.locator(".cm-line span").first()).toBeVisible();
});

test("creates a JSON path binding without using the file extension", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await runner.locator("input.file-input").setInputFiles({
    name: "results.data",
    mimeType: "text/plain",
    buffer: Buffer.from(
      '{"results":[{"maximum":12.5,"minimum":3.2}]}',
    ),
  });
  await runner
    .locator(".runner-file-select")
    .filter({ hasText: "results.data" })
    .click();

  await selectInRunner(page, "12.5");
  await addParameterFromContextMenu(page, "输出");
  await runner.getByRole("button", { name: "修改 12.5 定位" }).click();
  await runner.getByLabel("识别模式").selectOption("jsonPath");
  await runner.getByLabel("JSON 路径").fill("$.results[0].maximum");
  await runner.getByRole("button", { name: "应用定位" }).click();

  await expect(runner.locator(".runner-binding-meta")).toContainText(
    "JSON · $.results[0].maximum",
  );
});

test("locates and highlights the matching parameter row from an editor selection", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await loadExampleProject(page);

  await selectInRunner(
    page,
    "Maximum Number of Coefficient Loops = 10",
  );

  await expect(runner.locator(".runner-binding.is-located")).toHaveCount(1);
  await expect(
    runner.getByLabel("参数名"),
  ).toHaveValue("最大迭代步数");
  await expect(
    runner
      .locator(".runner-editor-shell .cm-variable-highlight")
      .filter({ hasText: /^10$/ }),
  ).toHaveCount(1);
  await expect(runner.locator(".runner-selection-bar > small")).toContainText(
    "已定位 · 最大迭代步数",
  );
});

test("double-clicking a highlighted value locates its parameter row", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await loadExampleProject(page);

  const highlight = runner
    .locator(".runner-editor-shell .cm-variable-highlight")
    .filter({ hasText: /^zhengqi$/ })
    .first();
  await expect(highlight).toBeVisible();
  await highlight.dblclick();

  await expect(runner.locator(".runner-binding.is-located")).toHaveCount(1);
  await expect(
    runner.getByLabel("参数名"),
  ).toHaveValue("CFX材料名");
});

test("edits an existing parameter locator and applies the new range", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await runner.locator("input.file-input").setInputFiles({
    name: "edit-locator.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("VALUE: 42\nSTATUS: OK\n"),
  });
  await runner
    .locator(".runner-file-select")
    .filter({ hasText: "edit-locator.txt" })
    .click();
  await selectInRunner(page, "42");
  await addParameterFromContextMenu(page, "输入");

  await runner.getByRole("button", { name: "修改 42 定位" }).click();
  await expect(runner.locator(".runner-locator-mode")).toHaveClass(
    /is-editing/,
  );
  await runner.getByLabel("识别模式").selectOption("fixedLength");
  await selectInRunner(page, "STATUS: OK");
  await expect(runner.getByLabel("识别模式")).toHaveValue("fixedLength");
  await expect(runner.getByLabel("起始行")).toHaveValue("2");
  await expect(runner.getByLabel("起始列")).toHaveValue("0");
  await expect(runner.getByLabel("结束行")).toHaveValue("2");
  await expect(runner.getByLabel("结束列")).toHaveValue("10");
  await runner.getByRole("button", { name: "应用定位" }).click();

  await expect(runner.locator(".runner-binding-meta")).toHaveText(
    "固定长度 · R2:C0",
  );
  await runner.getByRole("tab", { name: "参数属性" }).click();
  await expect(runner.getByLabel("参数文件")).toHaveCount(0);
  await expect(runner.getByLabel("参数定位信息")).toContainText(
    "起始行",
  );
  await expect(runner.getByLabel("参数定位信息")).toContainText(
    "起始列",
  );
  await expect(runner.getByLabel("参数默认值")).toHaveValue("STATUS: OK");
  await expect(runner.getByLabel("当前输入值")).toHaveCount(0);

  await runner.getByRole("button", { name: "修改 42 定位" }).click();
  await expect(runner.getByLabel("识别模式")).toHaveValue("fixedLength");
  await selectInRunner(page, "VALUE: 42");
  await expect(runner.getByLabel("识别模式")).toHaveValue("fixedLength");
});

test("loads and saves a folder project with files and launch configuration", async ({
  page,
  electronApp,
}) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-project-"),
  );
  const projectDirectory = path.join(root, "工程 A");
  const sourceFile = path.join(root, "data.txt");
  const binaryAsset = Buffer.from([0, 1, 2, 255, 0]);
  await fs.mkdir(path.join(projectDirectory, "files"), { recursive: true });
  await fs.writeFile(sourceFile, "VALUE: 42\n", "utf8");
  await fs.writeFile(
    path.join(projectDirectory, "files", "001-data.txt"),
    "VALUE: 42\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(projectDirectory, "files", "mesh.bin"),
    binaryAsset,
  );
  await writeJson(path.join(projectDirectory, "project.json"), {
    schema: "program-studio-folder-project",
    schemaVersion: 5,
    name: "工程 A",
    createdAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:00.000Z",
    launchFile: "launch.json",
    parameterFile: "parameters.json",
    outputFile: "outputs.json",
    modules: [
      {
        name: "001-data",
        files: ["files/001-data.txt"],
        order: 1,
      },
    ],
    files: [
      {
        path: "files/001-data.txt",
        roles: ["input"],
      },
    ],
  });
  await writeJson(path.join(projectDirectory, "launch.json"), {
    mode: "direct",
    program: "C:\\Tools\\runner.exe",
    arguments: "--input data.txt",
    workingDirectory: root,
  });
  await writeJson(path.join(projectDirectory, "parameters.json"), {
    bindings: [
      {
        name: "VALUE",
        direction: "input",
        filePath: "files/001-data.txt",
        locator: {
          kind: "autoPosition",
          startRowIndex: 1,
          startColumnIndex: 7,
          endRowIndex: 1,
          endColumnIndex: 9,
        },
        value: "42",
        parameterType: "number",
        defaultValue: "40",
        unit: "MPa",
        description: "示例输入",
      },
    ],
  });
  await writeJson(path.join(projectDirectory, "outputs.json"), {
    outputs: [],
  });
  await electronApp.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [directory],
    });
  }, projectDirectory);
  const runner = page.locator("#program-runner");
  await chooseProjectAction(page, "打开工程");

  await expect(runner.getByLabel("工程名称")).toHaveValue("工程 A");
  await runner.getByRole("tab", { name: "资源" }).click();
  await expect(runner.locator(".runner-file-item")).toHaveCount(1);
  await runner
    .locator(".runner-sidebar-tabs")
    .getByRole("tab", { name: /^参数/ })
    .click();
  await expect(runner.locator(".runner-binding")).toHaveCount(1);
  await runner.getByRole("tab", { name: "启动配置" }).click();
  await expect(
    runner
      .locator(".runner-field")
      .filter({ hasText: "程序路径" })
      .locator("input"),
  ).toHaveValue("C:\\Tools\\runner.exe");
  await runner.getByLabel("启动方式").selectOption("shell");
  await expect(runner.locator(".runner-project-path")).toContainText(
    projectDirectory,
  );
  await runner.getByRole("tab", { name: "参数属性" }).click();
  await expect(runner.getByLabel("参数类型")).toHaveValue("number");
  await expect(runner.getByLabel("参数默认值")).toHaveValue("40");
  await expect(runner.getByLabel("当前输入值")).toHaveCount(0);
  await expect(runner.getByLabel("参数单位")).toHaveValue("MPa");
  await expect(runner.getByLabel("参数备注")).toHaveValue("示例输入");

  await runner.getByLabel("参数类型").selectOption("boolean");
  await runner.getByLabel("参数默认值").fill("false");
  await runner.getByLabel("参数单位").fill("bar");
  await runner.getByLabel("参数备注").fill("压力开关");
  await runner
    .locator(".runner-editor-shell .codemirror-host")
    .evaluate((element) => {
      const view = (element as HTMLElement & { __cmView?: any }).__cmView;
      if (!view) throw new Error("CodeMirror view not found");
      const source = view.state.doc.toString();
      const from = source.indexOf("42");
      if (from < 0) throw new Error("Target value not found");
      view.dispatch({
        changes: {
          from,
          to: from + 2,
          insert: "43",
        },
      });
    });

  await runner
    .getByText("添加自由参数", { exact: true })
    .click();
  await runner.getByRole("menuitem", { name: "自由输入" }).click();
  await runner.getByLabel("参数名").fill("材料");
  await runner.getByLabel("参数默认值").fill("steel");
  await runner
    .getByText("添加自由参数", { exact: true })
    .click();
  await runner.getByRole("menuitem", { name: "自由输出" }).click();
  await runner.getByLabel("参数名").fill("最终状态");
  await runner.getByLabel("参数默认值").fill("ok");

  await runner.getByRole("button", { name: "保存工程" }).click();
  await expect(runner.locator(".runner-notice")).toContainText("工程已保存");
  const saved = JSON.parse(
    await fs.readFile(path.join(projectDirectory, "parameters.json"), "utf8"),
  );
  const savedLaunch = JSON.parse(
    await fs.readFile(path.join(projectDirectory, "launch.json"), "utf8"),
  );
  const savedManifest = JSON.parse(
    await fs.readFile(path.join(projectDirectory, "project.json"), "utf8"),
  );
  expect(savedManifest.name).toBe("工程 A");
  expect(savedLaunch.mode).toBe("shell");
  expect(savedLaunch.arguments).toBe("--input data.txt");
  expect(savedLaunch.workingDirectory).toBe(root);
  expect(saved.bindings).toHaveLength(3);
  expect(saved.bindings[0]).toMatchObject({
    parameterType: "boolean",
    defaultValue: "43",
    unit: "bar",
    description: "压力开关",
  });
  expect(saved.bindings[0]).not.toHaveProperty("value");
  expect(saved.bindings[1]).toMatchObject({
    scope: "free",
    name: "材料",
    direction: "input",
    defaultValue: "steel",
    parameterType: "text",
  });
  expect(saved.bindings[1]).not.toHaveProperty("value");
  expect(saved.bindings[1]).not.toHaveProperty("filePath");
  expect(saved.bindings[1]).not.toHaveProperty("locator");
  expect(saved.bindings[2]).toMatchObject({
    scope: "free",
    name: "最终状态",
    direction: "output",
    defaultValue: "ok",
    parameterType: "text",
  });
  expect(saved.bindings[2]).not.toHaveProperty("value");
  expect(saved.bindings[2]).not.toHaveProperty("filePath");
  expect(saved.bindings[2]).not.toHaveProperty("locator");
  expect(
    await fs.readFile(
      path.join(projectDirectory, "files", "001-data.txt"),
      "utf8",
    ),
  ).toContain("VALUE: 43");
  expect(
    await fs.readFile(path.join(projectDirectory, "files", "mesh.bin")),
  ).toEqual(binaryAsset);
  expect(await fs.readFile(sourceFile, "utf8")).toBe("VALUE: 42\n");

  await runner
    .locator(".runner-editor-shell .codemirror-host")
    .evaluate((element) => {
      const view = (element as HTMLElement & { __cmView?: any }).__cmView;
      if (!view) throw new Error("CodeMirror view not found");
      view.dispatch({
        changes: {
          from: 0,
          to: view.state.doc.length,
          insert: "VALUE: 44\n",
        },
      });
    });
  await chooseProjectAction(page, "另存为");
  await expect(runner.locator(".runner-notice")).toContainText("工程已另存为");
  expect(await fs.readFile(sourceFile, "utf8")).toBe("VALUE: 42\n");
});

test("exports and imports a project package as a normal project directory", async ({
  page,
  electronApp,
}) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-package-"),
  );
  const saveParent = path.join(root, "saved");
  const importParent = path.join(root, "imported");
  const packagePath = path.join(root, "sample.pspkg");
  await fs.mkdir(saveParent, { recursive: true });
  await fs.mkdir(importParent, { recursive: true });
  await electronApp.evaluate(
    ({ dialog }, { saveParent, importParent, packagePath }) => {
      dialog.showOpenDialog = async (...args) => {
        const options = args.at(-1);
        if (options?.title === "选择工程保存位置") {
          return { canceled: false, filePaths: [saveParent] };
        }
        if (
          options?.filters?.some((filter) =>
            filter.extensions?.includes("pspkg")
          )
        ) {
          return { canceled: false, filePaths: [packagePath] };
        }
        if (options?.title === "选择工程解包位置") {
          return { canceled: false, filePaths: [importParent] };
        }
        throw new Error(`Unexpected dialog: ${options?.title ?? ""}`);
      };
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: packagePath,
      });
    },
    { saveParent, importParent, packagePath },
  );

  const runner = page.locator("#program-runner");
  await loadExampleProject(page);
  await expect(runner.getByLabel("工程名称")).toHaveValue(
    "fa1 标准执行示例",
  );
  await chooseProjectAction(page, "导出工程包");
  await expect(runner.locator(".runner-notice")).toContainText(
    "工程包已导出",
  );
  expect((await fs.stat(packagePath)).size).toBeGreaterThan(0);

  await chooseProjectAction(page, "导入工程包");
  const importedDirectory = path.join(importParent, "fa1 标准执行示例");
  await expect(runner.locator(".runner-project-path")).toContainText(
    importedDirectory,
  );
  await expect(runner.getByLabel("工程名称")).toHaveValue(
    "fa1 标准执行示例",
  );
  const metadata = JSON.parse(
    await fs.readFile(path.join(importedDirectory, "package.json"), "utf8"),
  );
  expect(metadata).toMatchObject({
    schema: "program-studio-project-package",
    schemaVersion: 1,
    name: "fa1 标准执行示例",
    projectSchemaVersion: 5,
  });
  await runner
    .locator(".runner-sidebar-tabs")
    .getByRole("tab", { name: /^参数/ })
    .click();
  await expect(runner.locator(".runner-binding")).toHaveCount(153);
});

test("shows runtime parameters and records before and after values", async ({
  page,
  electronApp,
}) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-run-parameters-"),
  );
  const projectDirectory = path.join(root, "RunParameters");
  const filesDirectory = path.join(projectDirectory, "files");
  await fs.mkdir(filesDirectory, { recursive: true });
  await fs.writeFile(
    path.join(filesDirectory, "input.txt"),
    "temperature = 10\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(filesDirectory, "report.txt"),
    "maximum = 0\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(filesDirectory, "alias.txt"),
    "temperature = 10\n",
    "utf8",
  );
  await fs.writeFile(
    path.join(filesDirectory, "runner.cjs"),
    [
      'const fs = require("node:fs");',
      'const input = fs.readFileSync("input.txt", "utf8");',
      "const value = Number(input.match(/([0-9.]+)/)[1]) + 5;",
      'fs.writeFileSync("report.txt", `maximum = ${value}\\n`, "utf8");',
      'fs.writeFileSync("input.txt", "temperature = 99\\n", "utf8");',
    ].join("\n"),
    "utf8",
  );
  await writeJson(path.join(projectDirectory, "project.json"), {
    schema: "program-studio-folder-project",
    schemaVersion: 5,
    name: "运行参数记录",
    createdAt: "2026-11-12T00:00:00.000Z",
    updatedAt: "2026-11-12T00:00:00.000Z",
    launchFile: "launch.json",
    parameterFile: "parameters.json",
    outputFile: "outputs.json",
    modules: [
      {
        name: "input",
        files: ["files/input.txt", "files/alias.txt"],
        order: 1,
      },
      {
        name: "report",
        files: ["files/report.txt"],
        order: 2,
      },
      {
        name: "runner",
        files: ["files/runner.cjs"],
        order: 3,
      },
    ],
    files: [
      { path: "files/input.txt", roles: ["input"] },
      { path: "files/alias.txt", roles: ["input"] },
      { path: "files/report.txt", roles: ["output-reference"] },
      { path: "files/runner.cjs", roles: ["program-entry"] },
    ],
  });
  await writeJson(path.join(projectDirectory, "launch.json"), {
    mode: "direct",
    program: process.execPath,
    arguments: "runner.cjs",
    workingDirectory: "files",
  });
  await writeJson(path.join(projectDirectory, "parameters.json"), {
    bindings: [
      {
        name: "温度",
        module: "input",
        direction: "input",
        filePath: "files/input.txt",
        locator: {
          kind: "pattern",
          pattern: "temperature\\s*=\\s*([0-9.]+)",
          flags: "",
          captureGroup: 1,
          occurrence: 0,
        },
        parameterType: "number",
        defaultValue: "10",
        unit: "",
        description: "",
      },
      {
        name: "温度引用",
        module: "input",
        direction: "input",
        filePath: "files/alias.txt",
        inputReference: "@input[In].温度",
        locator: {
          kind: "pattern",
          pattern: "temperature\\s*=\\s*([0-9.]+)",
          flags: "",
          captureGroup: 1,
          occurrence: 0,
        },
        parameterType: "number",
        defaultValue: "@input[In].温度",
        unit: "",
        description: "",
      },
      {
        name: "最大值",
        module: "report",
        direction: "output",
        filePath: "files/report.txt",
        outputName: "report",
        locator: {
          kind: "pattern",
          pattern: "maximum\\s*=\\s*([0-9.]+)",
          flags: "",
          captureGroup: 1,
          occurrence: 0,
        },
        parameterType: "number",
        defaultValue: "0",
        unit: "",
        description: "",
      },
    ],
  });
  await writeJson(path.join(projectDirectory, "outputs.json"), {
    outputs: [
      {
        name: "report",
        referenceFile: "files/report.txt",
        runtimePath: "files/report.txt",
        required: true,
        seed: "never",
        discovery: { type: "path" },
      },
    ],
  });
  await electronApp.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [directory],
    });
  }, projectDirectory);

  const runner = page.locator("#program-runner");
  await chooseProjectAction(page, "打开工程");
  await runner.getByRole("button", { name: "运行程序" }).click();

  const dialog = page.getByRole("dialog", { name: "运行参数" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("准备运行");
  await expect(dialog.getByRole("tab", { name: "输入 1" })).toBeVisible();
  await expect(dialog).not.toContainText("温度引用");
  await expect(dialog).toContainText("input");
  await expect(dialog).toContainText("report");
  await expect(dialog).toContainText("温度");
  await expect(dialog).toContainText("最大值");
  await expect(dialog.getByLabel("当前值 温度")).toHaveValue("10");
  await dialog.getByLabel("当前值 温度").fill("12");
  await dialog.getByRole("button", { name: "开始运行" }).click();
  await expect(dialog).toContainText("本次运行完成", {
    timeout: 15_000,
  });
  await expect(dialog).toContainText("17");
  await expect(dialog.getByLabel("当前值 温度")).toHaveValue("12");
  const execution = dialog.getByLabel("运行执行信息");
  await expect(execution).toContainText("启动命令");
  await expect(execution).toContainText("退出码");
  await expect(execution).toContainText("耗时");
  await expect(execution).toContainText("标准输出");
  await expect(execution).toContainText("标准错误");
  await dialog
    .getByRole("button", { name: "关闭", exact: true })
    .click();

  const runDirectory = path.join(projectDirectory, "run");
  const before = JSON.parse(
    await fs.readFile(
      path.join(runDirectory, "parameter-values-before.json"),
      "utf8",
    ),
  );
  const after = JSON.parse(
    await fs.readFile(
      path.join(runDirectory, "parameter-values-after.json"),
      "utf8",
    ),
  );
  expect(before.parameters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "温度", value: "12" }),
      expect.objectContaining({ name: "最大值", value: "0" }),
    ]),
  );
  expect(after.parameters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "温度", value: "12" }),
      expect.objectContaining({ name: "最大值", value: "17" }),
    ]),
  );
  await fs.rm(root, { recursive: true, force: true });
});

test("switches themes and persists the preference", async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem("program-studio-theme"));
  await page.reload();

  await page.locator('summary[aria-label="视图菜单"]').click();
  await page.getByRole("menuitemradio", { name: "暗色" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(
    page.locator(".runner-editor-empty, .codemirror-host").first(),
  ).toBeVisible();
});

test("confirms before replacing a project with unsaved changes", async ({
  page,
  electronApp,
}) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "program-studio-unsaved-"),
  );
  const projectDirectory = path.join(root, "Unsaved");
  await fs.mkdir(projectDirectory);
  await writeJson(path.join(projectDirectory, "project.json"), {
    schema: "program-studio-folder-project",
    schemaVersion: 5,
    modules: [],
    name: "未保存测试",
    createdAt: "2026-11-05T00:00:00.000Z",
    updatedAt: "2026-11-05T00:00:00.000Z",
    launchFile: "launch.json",
    parameterFile: "parameters.json",
    outputFile: "outputs.json",
    files: [],
  });
  await writeJson(path.join(projectDirectory, "launch.json"), {
    mode: "direct",
    program: "C:\\Tools\\runner.exe",
    arguments: "",
    workingDirectory: root,
  });
  await writeJson(path.join(projectDirectory, "parameters.json"), {
    bindings: [],
  });
  await writeJson(path.join(projectDirectory, "outputs.json"), {
    outputs: [],
  });
  await electronApp.evaluate(({ dialog }, directory) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [directory],
    });
  }, projectDirectory);
  const runner = page.locator("#program-runner");
  await chooseProjectAction(page, "打开工程");
  await expect(runner.getByLabel("工程名称")).toHaveValue("未保存测试");
  await expect(runner.getByLabel("有未保存的更改")).toHaveCount(0);

  await runner.getByLabel("工程名称").fill("修改后的工程");
  await expect(runner.getByLabel("有未保存的更改")).toBeVisible();
  await chooseProjectAction(page, "打开工程");

  await expect(
    page.getByRole("dialog", { name: "打开其他工程？" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "返回编辑" }).click();
  await expect(runner.getByLabel("工程名称")).toHaveValue("修改后的工程");
});

test("creates a new empty project after confirming unsaved changes", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await loadExampleProject(page);
  await runner.getByLabel("工程名称").fill("修改后的默认工程");
  await expect(runner.getByLabel("有未保存的更改")).toBeVisible();

  await page.keyboard.press("Control+n");
  const dialog = page.getByRole("dialog", { name: "新建空白工程？" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "返回编辑" }).click();
  await expect(runner.getByLabel("工程名称")).toHaveValue("修改后的默认工程");

  await chooseProjectAction(page, "新建工程");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "放弃并新建" }).click();

  await expect(runner.getByLabel("工程名称")).toHaveValue("未命名工程");
  await expect(runner.getByLabel("有未保存的更改")).toHaveCount(0);
  await expect(runner.locator(".runner-project-path")).toHaveText(
    "尚未保存到工程目录",
  );
  await expect(runner.locator(".runner-file-item")).toHaveCount(0);
  await expect(runner.locator(".runner-editor-empty")).toBeVisible();
  await expect(runner.locator(".runner-notice")).toContainText(
    "已新建空白工程",
  );

  await runner.getByRole("tab", { name: "启动配置" }).click();
  await expect(
    runner
      .locator(".runner-field")
      .filter({ hasText: "程序路径" })
      .locator("input"),
  ).toHaveValue("");
});

test("edits an output discovery contract from the inspector", async ({ page }) => {
  const runner = page.locator("#program-runner");
  await loadExampleProject(page);
  await runner.getByRole("tab", { name: "输出契约" }).click();

  await expect(runner.getByLabel("输出 1 发现方式")).toHaveValue("path");
  await runner.getByLabel("输出 1 发现方式").selectOption("glob");
  await runner.getByLabel("输出 1 路径或模式").fill("results/**/*.csv");
  await runner.getByLabel("输出 1 最少匹配").fill("1");
  await runner.getByLabel("输出 1 最多匹配").fill("5");

  await expect(runner.locator(".output-contract-card")).toHaveCount(1);
  await expect(runner.getByLabel("有未保存的更改")).toBeVisible();
});

test("keeps the editor visible when the file panel is collapsed", async ({
  page,
}) => {
  const runner = page.locator("#program-runner");
  await chooseProjectAction(page, "打开默认测试工程");
  await chooseViewAction(page, "文件面板");

  await expect(runner).toHaveClass(/is-explorer-collapsed/);
  await expect(
    runner.getByRole("button", { name: "展开文件面板" }),
  ).toBeVisible();
  await expect(runner.getByText("当前文件", { exact: true })).toBeVisible();
  const editorBox = await runner.locator(".runner-editor-panel").boundingBox();
  expect(editorBox?.width).toBeGreaterThan(500);
});

test("toggles the inspector from the view menu", async ({ page }) => {
  const runner = page.locator("#program-runner");

  await chooseViewAction(page, "检查器");
  await expect(runner).toHaveClass(/is-inspector-collapsed/);
  const collapsedBox = await runner.locator(".runner-controls").boundingBox();
  expect(collapsedBox === null || collapsedBox.width === 0).toBe(true);

  await chooseViewAction(page, "检查器");
  await expect(runner).not.toHaveClass(/is-inspector-collapsed/);
  await expect(
    runner.getByRole("complementary", { name: "检查器" }),
  ).toBeVisible();
});

test("toggles and resets panel layout from the view menu", async ({ page }) => {
  const runner = page.locator("#program-runner");

  await chooseViewAction(page, "恢复默认布局");
  await expect(runner).toHaveClass(/is-dock-collapsed/);

  await chooseViewAction(page, "运行输出");
  await expect(runner).not.toHaveClass(/is-dock-collapsed/);

  await chooseViewAction(page, "运行输出");
  await expect(runner).toHaveClass(/is-dock-collapsed/);
});

test("adapts the workspace controls at the minimum desktop width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 980, height: 680 });

  const runner = page.locator("#program-runner");
  await expect(runner.locator(".runner-files")).toBeVisible();
  await chooseViewAction(page, "检查器");
  await expect(runner).toHaveClass(/is-inspector-open/);
  await expect(
    runner.getByRole("complementary", { name: "检查器" }),
  ).toBeVisible();

  if (await runner.getByLabel("展开底部面板").count()) {
    await runner.getByLabel("展开底部面板").click();
  }
  await runner.getByLabel("收起底部面板").click();
  await expect(runner).toHaveClass(/is-dock-collapsed/);
  await runner.getByLabel("展开底部面板").click();
  await expect(runner).not.toHaveClass(/is-dock-collapsed/);

  const explorerResizer = runner.getByRole("separator", {
    name: "调整文件面板宽度",
  });
  const widthBefore = await runner.evaluate((element) =>
    getComputedStyle(element).getPropertyValue("--explorer-width").trim(),
  );
  await explorerResizer.focus();
  await explorerResizer.press(
    Number.parseFloat(widthBefore) >= 360
      ? "ArrowLeft"
      : "ArrowRight",
  );
  await expect
    .poll(() =>
      runner.evaluate((element) =>
        getComputedStyle(element).getPropertyValue("--explorer-width").trim(),
      ),
    )
    .not.toBe(widthBefore);
});

