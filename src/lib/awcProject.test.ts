import assert from "node:assert/strict";
import test from "node:test";
import { convertAwcArchive } from "./awcProject.ts";
import {
  parameterKey,
  resolveLaunchBinding,
  type FileLaunchBinding,
} from "./launcher.ts";
import { parseProjectFolder } from "./projectFolder.ts";

function locationOf(
  source: string,
  lineIndex: number,
  needle: string,
): {
  startRowIndex: number;
  startColumnIndex: number;
  endRowIndex: number;
  endColumnIndex: number;
} {
  const lines = source.split("\n");
  const line = lines[lineIndex];
  const startColumnIndex = line.indexOf(needle);
  assert.notEqual(startColumnIndex, -1);
  return {
    startRowIndex: lineIndex + 1,
    startColumnIndex,
    endRowIndex: lineIndex + 1,
    endColumnIndex: startColumnIndex + needle.length,
  };
}

function sampleArchive() {
  const mainContent = [
    "title = old",
    "script = C:\\old\\GSP\\run.ccl",
    "linked = C:\\old\\GSP\\run.ccl",
    "count = 10",
  ].join("\n");
  const reportContent = "value = 5";
  const mainConfig = {
    configFileName: "main[In].config",
    generateFileName: "main.ccl",
    parameters: [
      {
        name: "title",
        direction: 0,
        dataType: 0,
        defaultText: "new",
        originText: "old",
        ...locationOf(mainContent, 0, "old"),
      },
      {
        name: "script",
        direction: 0,
        dataType: 3,
        defaultText: "#UCW_PRJ_DIR#\\GSP\\run.ccl",
        originText: "C:\\old\\GSP\\run.ccl",
        ...locationOf(mainContent, 1, "C:\\old\\GSP\\run.ccl"),
      },
      {
        name: "linked",
        direction: 0,
        dataType: 3,
        defaultText: "@main[In].script",
        originText: "C:\\old\\GSP\\run.ccl",
        ...locationOf(mainContent, 2, "C:\\old\\GSP\\run.ccl"),
      },
      {
        name: "count",
        direction: 0,
        dataType: 1,
        defaultText: "10",
        originText: "10",
        ...locationOf(mainContent, 3, "10"),
      },
    ],
  };
  const reportConfig = {
    configFileName: "report[Out].config",
    generateFileName: "report.txt",
    parameters: [
      {
        name: "value",
        direction: 1,
        dataType: 1,
        defaultText: "5",
        originText: "5",
        ...locationOf(reportContent, 0, "5"),
      },
    ],
  };
  const hdc = `<?xml version="1.0" encoding="UTF-8"?>
<Component Name="sample">
  <Parameters>
    <Parameter Type="String" Name="main[In].title" DefaultValue="new" Direction="Input"/>
    <Parameter Type="File" Name="main[In].script" DefaultValue="#UCW_PRJ_DIR#\\GSP\\run.ccl" Direction="Input"/>
    <Parameter Type="File" Name="main[In].linked" DefaultValue="@main[In].script" Direction="Input"/>
    <Parameter Type="Int64" Name="main[In].count" DefaultValue="10" Direction="Input"/>
    <Parameter Type="Int64" Name="report[Out].value" DefaultValue="5" Direction="Output"/>
    <Parameter Type="String" Name="自由参数.plot" DefaultValue="#UCW_PRJ_DIR#\\result\\plot.png" Direction="Output"/>
  </Parameters>
</Component>`;
  const gsp = `<?xml version="1.0" encoding="UTF-8"?>
<GSP>
  <ProgramWrap
    ProgramPath="%AWP_ROOT195%/Framework/bin/Win64/RunWB2.exe"
    ProgramArgument="-X -R #UCW_PRJ_DIR#/GSP/main.ccl"
    WorkingDir="#UCW_PRJ_DIR#"/>
  <TemplateFiles>
    <TemplateFile templateType="0" generateFileName="main.ccl" templateFileName="main[In].template" configFileName="main[In].config"/>
    <TemplateFile templateType="1" generateFileName="report.txt" templateFileName="report[Out].template" configFileName="report[Out].config"/>
  </TemplateFiles>
</GSP>`;
  return {
    name: "sample.awc",
    entries: [
      { path: "package/hdc.xml", content: hdc },
      { path: "package/GSP/GSP.xml", content: gsp },
      {
        path: "package/GSP/main[In].config",
        content: JSON.stringify(mainConfig),
      },
      {
        path: "package/GSP/report[Out].config",
        content: JSON.stringify(reportConfig),
      },
      { path: "package/GSP/main.ccl", content: mainContent },
      { path: "package/GSP/report.txt", content: reportContent },
      {
        path: "package/GSP/run.ccl",
        content: "COMMAND FILE:\n  Option = run\nEND\n",
      },
      {
        path: "package/Resources/31acc.txt",
        content: "0 1\n1 2\n",
      },
      {
        path: "package/result/plot.png",
        content: "\u0000binary",
      },
    ],
  };
}

test("converts an AWC package into a portable Program Studio project", () => {
  const converted = convertAwcArchive(sampleArchive());
  const { project } = converted;
  const main = project.files.find((file) => file.path === "files/main.ccl");
  assert.ok(main);
  assert.match(
    main.content,
    /script = #UCW_PRJ_DIR#\\files\\run\.ccl/,
  );
  assert.equal(
    project.launch.arguments,
    "-X -R #UCW_PRJ_DIR#/files/main.ccl",
  );
  assert.equal(
    project.launch.program,
    "%AWP_ROOT195%/Framework/bin/Win64/RunWB2.exe",
  );
  assert.equal(project.launch.workingDirectory, "#UCW_PRJ_DIR#");
  assert.deepEqual(
    project.files.map((file) => file.path).sort(),
    [
      "files/31acc.txt",
      "files/main.ccl",
      "files/report.txt",
      "files/run.ccl",
    ],
  );
  assert.deepEqual(project.outputs.outputs, [
    {
      name: "report",
      referenceFile: "files/report.txt",
      runtimePath: "files/report.txt",
      required: true,
      seed: "never",
      discovery: { type: "path" },
    },
  ]);
  const linked = project.parameters.bindings.find(
    (binding) => binding.name === "linked",
  );
  assert.equal(linked?.inputReference, "@main[In].script");
  assert.equal(
    linked?.defaultValue,
    "#UCW_PRJ_DIR#\\files\\run.ccl",
  );
  assert.equal(
    project.parameters.bindings.find(
      (binding) => binding.name === "plot",
    )?.scope,
    "free",
  );
  assert.equal(
    project.parameters.bindings.find(
      (binding) => binding.name === "plot",
    )?.defaultValue,
    "#UCW_PRJ_DIR#\\files\\plot.png",
  );
  assert.equal(converted.warnings.length, 0);
  assert.equal(converted.report.summary.convertedFiles, 4);
  assert.equal(
    converted.report.summary.convertedParameters,
    project.parameters.bindings.length,
  );
  assert.ok(
    converted.report.ignoredEntries.some(
      (entry) => entry.archivePath.endsWith("result/plot.png"),
    ),
  );
  assert.ok(
    converted.report.pathRewrites.some(
      (rewrite) =>
        rewrite.location === "launch.arguments" &&
        rewrite.before.includes("GSP/main.ccl") &&
        rewrite.after.includes("files/main.ccl"),
    ),
  );
});

test("parses converted AWC bindings against the transformed source", () => {
  const converted = convertAwcArchive(sampleArchive());
  const parsed = parseProjectFolder(converted.project);
  const script = parsed.bindings.find(
    (binding): binding is FileLaunchBinding =>
      binding.direction === "input" && binding.name === "script",
  );
  assert.ok(script);
  assert.equal(
    parameterKey(script),
    "main.ccl.script",
  );
  const main = parsed.files.find((file) => file.path.endsWith("/main.ccl"));
  assert.ok(main);
  const location = resolveLaunchBinding(main.content, script.locator);
  assert.equal(location.value, "#UCW_PRJ_DIR#\\files\\run.ccl");

  const runtime = parseProjectFolder(
    {
      ...converted.project,
      folderPath: "C:\\Runs\\sample",
    },
    {
      mode: "run",
      softwareDirectory: "D:\\Program Studio",
    },
  );
  const runtimeScript = runtime.bindings.find(
    (binding): binding is FileLaunchBinding =>
      binding.direction === "input" && binding.name === "script",
  );
  assert.equal(
    runtimeScript?.defaultValue,
    "C:\\Runs\\sample\\files\\run.ccl",
  );
  assert.equal(
    runtime.launch.arguments,
    "-X -R C:\\Runs\\sample/files/main.ccl",
  );
});

test("rejects an AWC package without GSP launch metadata", () => {
  assert.throws(
    () =>
      convertAwcArchive({
        name: "invalid.awc",
        entries: [{ path: "hdc.xml", content: "<Component/>" }],
      }),
    /GSP\.xml/,
  );
});

test("reports invalid HDC, template, and config entries with stable warning codes", () => {
  const archive = sampleArchive();
  const hdc = archive.entries.find((entry) =>
    entry.path.endsWith("hdc.xml"),
  );
  const gsp = archive.entries.find((entry) =>
    entry.path.endsWith("GSP/GSP.xml"),
  );
  const config = archive.entries.find((entry) =>
    entry.path.endsWith("main[In].config"),
  );
  assert.ok(hdc && gsp && config);
  hdc.content +=
    '<Parameter Name="main[In].missing-direction" Direction="Unknown"/>';
  gsp.content = gsp.content.replace(
    "</TemplateFiles>",
    '<TemplateFile generateFileName="" configFileName="broken.config"/></TemplateFiles>',
  );
  const parsedConfig = JSON.parse(config.content);
  parsedConfig.parameters.push({
    name: "out-of-range",
    direction: 0,
    dataType: 1,
    defaultText: "1",
    originText: "1",
    startRowIndex: 999,
    startColumnIndex: -1,
    endRowIndex: 999,
    endColumnIndex: 1,
  });
  config.content = JSON.stringify(parsedConfig);

  const converted = convertAwcArchive(archive);
  const codes = new Set(
    converted.report.warnings.map((warning) => warning.code),
  );
  assert.ok(codes.has("AWC_INVALID_HDC_PARAMETER"));
  assert.ok(codes.has("AWC_INVALID_TEMPLATE"));
  assert.ok(codes.has("AWC_INVALID_CONFIG_PARAMETER"));
  assert.equal(
    converted.report.summary.warnings,
    converted.report.warnings.length,
  );
});
