import {
  FREE_PARAMETER_SCOPE,
  createLaunchFile,
  inferParameterType,
  parameterKey,
  type LaunchBinding,
  type LaunchFile,
  type LaunchParameterType,
} from "./launcher.ts";
import {
  parseProjectFolder,
  serializeProjectFolder,
  type ProjectFolderPayload,
  type ProjectSnapshot,
} from "./projectFolder.ts";

export interface AwcArchiveEntry {
  path: string;
  content: string;
  size?: number;
}

export interface AwcArchivePayload {
  sourcePath?: string;
  name: string;
  entries: AwcArchiveEntry[];
  ignoredEntries?: AwcIgnoredEntry[];
}

export interface AwcIgnoredEntry {
  archivePath: string;
  reason: "binary" | "unsupported" | "unselected";
  detail: string;
}

export interface AwcPathRewrite {
  location: string;
  before: string;
  after: string;
}

export interface AwcConversionWarning {
  code: string;
  message: string;
}

export interface AwcConversionReport {
  schema: "program-studio-awc-conversion-report";
  schemaVersion: 1;
  archiveName: string;
  summary: {
    convertedFiles: number;
    convertedParameters: number;
    rewrittenPaths: number;
    ignoredEntries: number;
    warnings: number;
  };
  convertedFiles: Array<{
    archivePath: string;
    projectPath: string;
  }>;
  convertedParameters: Array<{
    parameterKey: string;
    direction: "input" | "output";
    parameterType: LaunchParameterType;
    scope: "file" | "free";
    filePath?: string;
  }>;
  ignoredEntries: AwcIgnoredEntry[];
  pathRewrites: AwcPathRewrite[];
  warnings: AwcConversionWarning[];
}

export interface AwcConversionResult {
  project: ProjectFolderPayload;
  warnings: string[];
  report: AwcConversionReport;
}

export class AwcProjectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AwcProjectError";
  }
}

interface AwcTemplateFile {
  generateFileName: string;
  configFileName: string;
  templateFileName?: string;
}

interface HdcParameter {
  fullName: string;
  module: string | null;
  name: string;
  direction: "input" | "output" | null;
  parameterType: LaunchParameterType;
  defaultValue: string;
}

interface AwcConfigParameter {
  name: string;
  module: string;
  direction: "input" | "output";
  parameterType: LaunchParameterType;
  defaultValue: string;
  originValue: string;
  startRowIndex: number;
  startColumnIndex: number;
  endRowIndex: number;
  endColumnIndex: number;
}

interface ParameterRecord {
  config: AwcConfigParameter;
  fullName: string;
  targetPath: string;
  start: number;
  end: number;
  inputReference?: string;
  pathValue?: string;
  replacement?: string;
}

interface FileConversion {
  archivePath: string;
  file: LaunchFile;
  parameters: AwcConfigParameter[];
  records: ParameterRecord[];
}

const GSP_EXTENSIONS = new Set([
  ".ccl",
  ".cse",
  ".py",
  ".wbjn",
  ".txt",
  ".csv",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

function normalizeArchivePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

function archiveDirname(value: string): string {
  const normalized = normalizeArchivePath(value);
  const slash = normalized.lastIndexOf("/");
  return slash >= 0 ? normalized.slice(0, slash) : "";
}

function archiveBasename(value: string): string {
  const normalized = normalizeArchivePath(value);
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

function archiveExtension(value: string): string {
  const name = archiveBasename(value).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot) : "";
}

function joinArchivePath(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .join("/")
    .replace(/\/+/g, "/");
}

function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi,
    (entity, decimal: string | undefined, hex: string | undefined, named: string | undefined) => {
      if (decimal) return String.fromCodePoint(Number(decimal));
      if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
      switch (named?.toLowerCase()) {
        case "amp":
          return "&";
        case "apos":
          return "'";
        case "gt":
          return ">";
        case "lt":
          return "<";
        case "quot":
          return '"';
        default:
          return entity;
      }
    },
  );
}

function parseXmlAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern = /([:\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of source.matchAll(pattern)) {
    attributes.set(
      match[1],
      decodeXmlEntities(match[2] ?? match[3] ?? ""),
    );
  }
  return attributes;
}

function parameterDirection(
  value: unknown,
  fallback: "input" | "output" | null = null,
): "input" | "output" | null {
  if (value === 0 || value === "0") return "input";
  if (value === 1 || value === "1") return "output";
  const normalized = asString(value).trim().toLowerCase();
  if (normalized === "input" || normalized === "in") return "input";
  if (normalized === "output" || normalized === "out") return "output";
  return fallback;
}

function parameterTypeFromHdc(value: string): LaunchParameterType | null {
  switch (value.trim().toLowerCase()) {
    case "file":
    case "path":
      return "path";
    case "bool":
    case "boolean":
      return "boolean";
    case "int":
    case "int64":
    case "uint64":
    case "float":
    case "float64":
    case "double":
    case "number":
      return "number";
    case "string":
    case "text":
      return "text";
    default:
      return null;
  }
}

function parameterTypeFromConfig(
  value: unknown,
  fallbackValue: string,
): LaunchParameterType {
  const numeric = typeof value === "number" ? value : Number(value);
  if (numeric === 0) return "text";
  if (numeric === 1) return "number";
  if (numeric === 2) return "boolean";
  if (numeric === 3) return "path";
  return inferParameterType(fallbackValue);
}

type WarningCollector = (code: string, message: string) => void;

function parseHdcParameters(
  source: string,
  addWarning: WarningCollector = () => {},
): HdcParameter[] {
  const parameters: HdcParameter[] = [];
  for (const match of source.matchAll(/<Parameter\b([^>]*)\/?>/gi)) {
    const attributes = parseXmlAttributes(match[1]);
    const fullName = (attributes.get("Name") ?? "").trim();
    const dot = fullName.lastIndexOf(".");
    const direction = parameterDirection(attributes.get("Direction"));
    if (!fullName || dot <= 0 || !direction) {
      addWarning(
        "AWC_INVALID_HDC_PARAMETER",
        `HDC 参数缺少有效名称或方向，已跳过：${fullName || "（未命名）"}`,
      );
      continue;
    }
    const defaultValue = attributes.get("DefaultValue") ?? "";
    parameters.push({
      fullName,
      module: fullName.slice(0, dot),
      name: fullName.slice(dot + 1),
      direction,
      parameterType:
        parameterTypeFromHdc(attributes.get("Type") ?? "") ??
        inferParameterType(defaultValue),
      defaultValue,
    });
  }
  return parameters;
}

function parseTemplateFiles(
  source: string,
  addWarning: WarningCollector = () => {},
): AwcTemplateFile[] {
  const templates: AwcTemplateFile[] = [];
  for (const match of source.matchAll(/<TemplateFile\b([^>]*)\/?>/gi)) {
    const attributes = parseXmlAttributes(match[1]);
    const generateFileName = (attributes.get("generateFileName") ?? "").trim();
    const configFileName = (attributes.get("configFileName") ?? "").trim();
    if (!generateFileName || !configFileName) {
      addWarning(
        "AWC_INVALID_TEMPLATE",
        "GSP.xml 模板条目缺少 generateFileName 或 configFileName，已跳过。",
      );
      continue;
    }
    templates.push({
      generateFileName,
      configFileName,
      templateFileName: attributes.get("templateFileName") || undefined,
    });
  }
  return templates;
}

function parseProgramWrap(source: string): Map<string, string> {
  const match = /<ProgramWrap\b([^>]*)\/?>/i.exec(source);
  if (!match) {
    throw new AwcProjectError("AWC 包中的 GSP.xml 缺少 ProgramWrap 启动配置。");
  }
  return parseXmlAttributes(match[1]);
}

function parseConfigParameters(
  source: string,
  module: string,
  addWarning: WarningCollector = () => {},
): AwcConfigParameter[] {
  let raw: unknown;
  try {
    raw = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw new AwcProjectError(`模块配置不是有效 JSON：${module}.config`);
  }
  if (!isRecord(raw) || !Array.isArray(raw.parameters)) {
    throw new AwcProjectError(`模块配置缺少 parameters：${module}.config`);
  }
  const parameters: AwcConfigParameter[] = [];
  for (const item of raw.parameters) {
    if (!isRecord(item)) {
      addWarning(
        "AWC_INVALID_CONFIG_PARAMETER",
        `模块 ${module}.config 包含无效参数条目，已跳过。`,
      );
      continue;
    }
    const name = asString(item.name).trim();
    const itemModule =
      asString(item.moduleName).trim() || module;
    const direction = parameterDirection(item.direction);
    const startRowIndex = Number(item.startRowIndex);
    const startColumnIndex = Number(item.startColumnIndex);
    const endRowIndex = Number(item.endRowIndex);
    const endColumnIndex = Number(item.endColumnIndex);
    if (
      !name ||
      !direction ||
      !Number.isInteger(startRowIndex) ||
      !Number.isInteger(startColumnIndex) ||
      !Number.isInteger(endRowIndex) ||
      !Number.isInteger(endColumnIndex) ||
      startRowIndex < 1 ||
      endRowIndex < startRowIndex ||
      startColumnIndex < 0 ||
      endColumnIndex < 0
    ) {
      addWarning(
        "AWC_INVALID_CONFIG_PARAMETER",
        `模块 ${module}.config 参数无效或定位越界，已跳过：${
          name || "（未命名）"
        }`,
      );
      continue;
    }
    const defaultValue = asString(item.defaultText);
    parameters.push({
      name,
      module: itemModule,
      direction,
      parameterType: parameterTypeFromConfig(item.dataType, defaultValue),
      defaultValue,
      originValue: asString(item.originText),
      startRowIndex,
      startColumnIndex,
      endRowIndex,
      endColumnIndex,
    });
  }
  return parameters;
}

function lineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

function offsetAtRowColumn(
  source: string,
  starts: number[],
  rowIndex: number,
  columnIndex: number,
): number | null {
  const start = starts[rowIndex - 1];
  if (start === undefined) return null;
  const newline = source.indexOf("\n", start);
  const end = newline >= 0 ? newline : source.length;
  return start + Math.min(columnIndex, end - start);
}

function rowColumnAtOffset(
  source: string,
  starts: number[],
  offset: number,
): { row: number; column: number } {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return {
    row: low + 1,
    column: offset - starts[low],
  };
}

function resolveRecordRange(
  source: string,
  starts: number[],
  parameter: AwcConfigParameter,
): { start: number; end: number } | null {
  const start = offsetAtRowColumn(
    source,
    starts,
    parameter.startRowIndex,
    parameter.startColumnIndex,
  );
  const end = offsetAtRowColumn(
    source,
    starts,
    parameter.endRowIndex,
    parameter.endColumnIndex,
  );
  return start === null || end === null || end < start
    ? null
    : { start, end };
}

function referenceTarget(value: string): string | null {
  const normalized = value.trim();
  if (!normalized.startsWith("@")) return null;
  return normalized.slice(1);
}

function normalizeAwcPath(
  value: string,
  importedFileNames: Set<string>,
  rewrites?: AwcPathRewrite[],
  location = "path",
): string {
  let result = value.trim();
  const before = result;
  result = result.replace(
    /#UCW_PRJ_DIR#([\\/])GSP(?=[\\/])/gi,
    "#UCW_PRJ_DIR#$1files",
  );
  result = result.replace(
    /#UCW_PRJ_DIR#([\\/])result(?=[\\/])/gi,
    "#UCW_PRJ_DIR#$1files",
  );
  result = result.replace(
    /#UCW_RES_DIR#([\\/])/gi,
    "#UCW_PRJ_DIR#$1files$1",
  );
  const projectPath = /^#UCW_PRJ_DIR#(?<separator>[\\/])(?<rest>.+)$/i.exec(
    result,
  );
  if (projectPath?.groups) {
    const separator = projectPath.groups.separator;
    const rest = projectPath.groups.rest.replace(/\\/g, "/");
    const fileName = rest.split("/").at(-1) ?? "";
    if (
      importedFileNames.has(fileName.toLowerCase()) &&
      !/^files\//i.test(rest)
    ) {
      result = `#UCW_PRJ_DIR#${separator}files${separator}${fileName}`;
    }
  }
  if (rewrites && result !== before) {
    rewrites.push({ location, before, after: result });
  }
  return result;
}

function normalizedProgramText(
  value: string,
  rewrites?: AwcPathRewrite[],
  location = "launch",
): string {
  return normalizeAwcPath(value, new Set(), rewrites, location);
}

function applyTextEdits(
  source: string,
  edits: Array<{ start: number; end: number; text: string }>,
): string {
  let result = source;
  for (const edit of [...edits].sort((left, right) => right.start - left.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

function textEntry(entry: AwcArchiveEntry): boolean {
  return !entry.content.includes("\u0000");
}

function findPreferredEntry(
  entries: AwcArchiveEntry[],
  name: string,
): AwcArchiveEntry | undefined {
  const wanted = name.toLowerCase();
  return entries
    .filter((entry) => archiveBasename(entry.path).toLowerCase() === wanted)
    .sort(
      (left, right) =>
        normalizeArchivePath(left.path).split("/").length -
        normalizeArchivePath(right.path).split("/").length,
    )[0];
}

export function convertAwcArchive(
  archive: AwcArchivePayload,
): AwcConversionResult {
  if (!Array.isArray(archive.entries) || archive.entries.length === 0) {
    throw new AwcProjectError("AWC 压缩包为空。");
  }
  const warnings: string[] = [];
  const warningRecords: AwcConversionWarning[] = [];
  const addWarning: WarningCollector = (code, message) => {
    warnings.push(message);
    warningRecords.push({ code, message });
  };
  const pathRewrites: AwcPathRewrite[] = [];
  const entries = archive.entries.map((entry) => ({
    ...entry,
    path: normalizeArchivePath(entry.path),
  }));
  const entryByPath = new Map(
    entries.map((entry) => [entry.path.toLowerCase(), entry]),
  );
  const hdcEntry = findPreferredEntry(entries, "hdc.xml");
  const gspXmlEntry = entries
    .filter(
      (entry) =>
        archiveBasename(entry.path).toLowerCase() === "gsp.xml",
    )
    .sort((left, right) => {
      const leftGsp = /\/gsp\/gsp\.xml$/i.test(`/${left.path}`);
      const rightGsp = /\/gsp\/gsp\.xml$/i.test(`/${right.path}`);
      return Number(rightGsp) - Number(leftGsp);
    })[0];
  if (!hdcEntry) {
    throw new AwcProjectError("AWC 包缺少根目录 hdc.xml。");
  }
  if (!gspXmlEntry) {
    throw new AwcProjectError("AWC 包缺少 GSP/GSP.xml。");
  }
  const gspDirectory = archiveDirname(gspXmlEntry.path);
  const hdcParameters = parseHdcParameters(hdcEntry.content, addWarning);
  const templates = parseTemplateFiles(gspXmlEntry.content, addWarning);
  if (templates.length === 0) {
    throw new AwcProjectError("AWC 的 GSP.xml 没有可转换的文件模板。");
  }
  const programWrap = parseProgramWrap(gspXmlEntry.content);
  const program = (programWrap.get("ProgramPath") ?? "").trim();
  if (!program) {
    throw new AwcProjectError("AWC 启动配置缺少 ProgramPath。");
  }
  const argumentParts = [
    programWrap.get("AditionArgumentsPre") ?? "",
    programWrap.get("ProgramArgument") ?? "",
    programWrap.get("AditionArguments") ?? "",
  ];
  const workingDirectory =
    normalizedProgramText(
      programWrap.get("WorkingDir") ?? "",
      pathRewrites,
      "launch.workingDirectory",
    ).trim() ||
    "#UCW_PRJ_DIR#";

  const selectedPaths: string[] = [];
  const selectedPathSet = new Set<string>();
  const addSelectedPath = (entry: AwcArchiveEntry | undefined) => {
    if (!entry || !textEntry(entry)) return;
    const key = entry.path.toLowerCase();
    if (selectedPathSet.has(key)) return;
    selectedPathSet.add(key);
    selectedPaths.push(entry.path);
  };

  const generatedPaths = new Map<string, string>();
  for (const template of templates) {
    const generatedPath = joinArchivePath(
      gspDirectory,
      template.generateFileName,
    );
    const generatedEntry =
      entryByPath.get(generatedPath.toLowerCase()) ??
      findPreferredEntry(entries, template.generateFileName);
    if (!generatedEntry) {
      addWarning(
        "AWC_MISSING_GENERATED_FILE",
        `缺少生成文件：${generatedPath}`,
      );
      continue;
    }
    generatedPaths.set(template.configFileName, generatedEntry.path);
    addSelectedPath(generatedEntry);
  }

  const supportEntries = entries
    .filter((entry) => {
      const directory = archiveDirname(entry.path).toLowerCase();
      return (
        directory === gspDirectory.toLowerCase() &&
        GSP_EXTENSIONS.has(archiveExtension(entry.path)) &&
        textEntry(entry)
      );
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  for (const entry of supportEntries) addSelectedPath(entry);

  const resourceEntries = entries
    .filter((entry) => {
      const normalized = `/${entry.path.toLowerCase()}`;
      return (
        normalized.includes("/resources/") &&
        GSP_EXTENSIONS.has(archiveExtension(entry.path)) &&
        textEntry(entry)
      );
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  for (const entry of resourceEntries) addSelectedPath(entry);

  const files: LaunchFile[] = [];
  const filesByArchivePath = new Map<string, LaunchFile>();
  const usedFileNames = new Set<string>();
  for (const selectedPath of selectedPaths) {
    const entry = entryByPath.get(selectedPath.toLowerCase());
    if (!entry) continue;
    const fileName = archiveBasename(entry.path);
    const normalizedName = fileName.toLowerCase();
    if (usedFileNames.has(normalizedName)) {
      addWarning(
        "AWC_DUPLICATE_FILE_NAME",
        `文件名重复，已跳过一个同名文件：${fileName}`,
      );
      continue;
    }
    usedFileNames.add(normalizedName);
    const file = createLaunchFile(`files/${fileName}`, entry.content);
    files.push(file);
    filesByArchivePath.set(entry.path.toLowerCase(), file);
  }
  const importedFileNames = new Set(
    files.map((file) => file.name.toLowerCase()),
  );
  const argumentText = argumentParts
    .map((value) =>
      normalizeAwcPath(
        value,
        importedFileNames,
        pathRewrites,
        "launch.arguments",
      ),
    )
    .map((value) => value.trim())
    .filter(Boolean)
    .join(" ");

  const hdcByFullName = new Map(
    hdcParameters.map((parameter) => [
      parameter.fullName.toLowerCase(),
      parameter,
    ]),
  );
  const conversions = new Map<string, FileConversion>();
  for (const template of templates) {
    const generatedPath = generatedPaths.get(template.configFileName);
    if (!generatedPath) continue;
    const file = filesByArchivePath.get(generatedPath.toLowerCase());
    if (!file) continue;
    const configPath = joinArchivePath(
      gspDirectory,
      template.configFileName,
    );
    const configEntry =
      entryByPath.get(configPath.toLowerCase()) ??
      findPreferredEntry(entries, template.configFileName);
    if (!configEntry) {
      addWarning(
        "AWC_MISSING_MODULE_CONFIG",
        `缺少模块配置：${template.configFileName}`,
      );
      continue;
    }
    const module = template.configFileName.replace(/\.config$/i, "");
    const parameters = parseConfigParameters(
      configEntry.content,
      module,
      addWarning,
    );
    conversions.set(generatedPath.toLowerCase(), {
      archivePath: generatedPath,
      file,
      parameters,
      records: [],
    });
  }

  const recordByFullName = new Map<string, ParameterRecord>();
  for (const conversion of conversions.values()) {
    const starts = lineStarts(conversion.file.content);
    for (const parameter of conversion.parameters) {
      const range = resolveRecordRange(
        conversion.file.content,
        starts,
        parameter,
      );
      if (!range) {
        addWarning(
          "AWC_PARAMETER_OUT_OF_RANGE",
          `参数定位越界，已跳过：${parameter.module}.${parameter.name}`,
        );
        continue;
      }
      const fullName = `${parameter.module}.${parameter.name}`;
      const hdc = hdcByFullName.get(fullName.toLowerCase());
      if (
        recordByFullName.has(fullName.toLowerCase())
      ) {
        addWarning(
          "AWC_DUPLICATE_PARAMETER",
          `参数重复，已跳过：${fullName}`,
        );
        continue;
      }
      const parameterType = hdc?.parameterType ?? parameter.parameterType;
      const record: ParameterRecord = {
        config: {
          ...parameter,
          direction: hdc?.direction ?? parameter.direction,
          parameterType,
          defaultValue: hdc?.defaultValue ?? parameter.defaultValue,
        },
        fullName,
        targetPath: conversion.archivePath,
        start: range.start,
        end: range.end,
      };
      recordByFullName.set(fullName.toLowerCase(), record);
      conversion.records.push(record);
    }
  }

  const resolvePathDefault = (
    record: ParameterRecord,
    seen = new Set<string>(),
  ): string => {
    const key = record.fullName.toLowerCase();
    if (seen.has(key)) {
      addWarning(
        "AWC_REFERENCE_CYCLE",
        `参数引用形成循环：${record.fullName}`,
      );
      return "";
    }
    seen.add(key);
    const targetName = referenceTarget(record.config.defaultValue);
    if (targetName) {
      const target = recordByFullName.get(targetName.toLowerCase());
      if (target) return resolvePathDefault(target, seen);
      addWarning(
        "AWC_MISSING_REFERENCE",
        `参数引用不存在，保留定位值：${record.config.defaultValue}`,
      );
      return "";
    }
    return normalizeAwcPath(
      record.config.defaultValue,
      importedFileNames,
      pathRewrites,
      `parameter.path:${record.fullName}`,
    );
  };

  for (const record of recordByFullName.values()) {
    if (record.config.direction === "input") {
      const targetName = referenceTarget(record.config.defaultValue);
      const target = targetName
        ? recordByFullName.get(targetName.toLowerCase())
        : undefined;
      if (target?.config.direction === "input") {
        record.inputReference = `@${target.fullName}`;
      }
    }
    if (record.config.parameterType !== "path") continue;
    const pathValue = resolvePathDefault(record);
    if (!pathValue || !pathValue.startsWith("#UCW_")) continue;
    record.pathValue = pathValue;
    const conversion = conversions.get(record.targetPath.toLowerCase());
    const current = conversion?.file.content.slice(record.start, record.end);
    if (conversion && current !== pathValue) {
      record.replacement = pathValue;
    }
  }

  for (const conversion of conversions.values()) {
    const edits = conversion.records.flatMap((record) =>
      record.replacement === undefined
        ? []
        : [
            {
              start: record.start,
              end: record.end,
              text: record.replacement,
            },
          ],
    );
    const sortedEdits = edits.sort((left, right) => left.start - right.start);
    let previousEnd = -1;
    const acceptedEdits: typeof edits = [];
    for (const edit of sortedEdits) {
      if (edit.start < previousEnd) {
        addWarning(
          "AWC_OVERLAPPING_PATH",
          `路径参数定位重叠，已忽略一处替换：${conversion.file.name}`,
        );
        continue;
      }
      acceptedEdits.push(edit);
      previousEnd = edit.end;
    }
    if (acceptedEdits.length === 0) continue;
    const nextContent = applyTextEdits(
      conversion.file.content,
      acceptedEdits,
    );
    for (const edit of acceptedEdits) {
      pathRewrites.push({
        location: `files/${conversion.file.name}`,
        before: conversion.file.content.slice(edit.start, edit.end),
        after: edit.text,
      });
    }
    const nextStarts = lineStarts(nextContent);
    for (const record of conversion.records) {
      const shiftAt = (offset: number) =>
        acceptedEdits.reduce(
          (shift, edit) =>
            edit.end <= offset
              ? shift + edit.text.length - (edit.end - edit.start)
              : shift,
          0,
        );
      const start = record.start + shiftAt(record.start);
      const end = record.end + shiftAt(record.end);
      const startPosition = rowColumnAtOffset(nextContent, nextStarts, start);
      const endPosition = rowColumnAtOffset(nextContent, nextStarts, end);
      record.start = start;
      record.end = end;
      record.config.startRowIndex = startPosition.row;
      record.config.startColumnIndex = startPosition.column;
      record.config.endRowIndex = endPosition.row;
      record.config.endColumnIndex = endPosition.column;
    }
    conversion.file.content = nextContent;
    conversion.file.size = new Blob([nextContent]).size;
    conversion.parameters = conversion.records.map((record) => record.config);
  }

  const bindings: LaunchBinding[] = [];
  const bindingKeys = new Set<string>();
  for (const conversion of conversions.values()) {
    for (const record of conversion.records) {
      const binding = {
        name: record.config.name,
        module: record.config.module,
        direction: record.config.direction,
        filePath: conversion.file.path,
        locator: {
          kind: "rowColumn" as const,
          startRowIndex: record.config.startRowIndex,
          startColumnIndex: record.config.startColumnIndex,
          endRowIndex: record.config.endRowIndex,
          endColumnIndex: record.config.endColumnIndex,
        },
        value: conversion.file.content.slice(record.start, record.end),
        parameterType: record.config.parameterType,
        defaultValue: record.pathValue ?? record.config.defaultValue,
        unit: "",
        description: "",
        ...(record.inputReference
          ? { inputReference: record.inputReference }
          : {}),
      } satisfies LaunchBinding;
      const key = parameterKey(binding);
      if (bindingKeys.has(key)) {
        addWarning(
          "AWC_DUPLICATE_PARAMETER_KEY",
          `参数主键重复，已跳过：${key}`,
        );
        continue;
      }
      bindingKeys.add(key);
      bindings.push(binding);
    }
  }

  for (const parameter of hdcParameters) {
    if (parameter.module !== FREE_PARAMETER_SCOPE) continue;
    const defaultValue = normalizeAwcPath(
      parameter.defaultValue,
      importedFileNames,
      pathRewrites,
      `free-parameter:${parameter.name}`,
    );
    const binding = {
      scope: "free" as const,
      name: parameter.name,
      module: FREE_PARAMETER_SCOPE,
      direction: parameter.direction as "input" | "output",
      value: defaultValue,
      parameterType: parameter.parameterType,
      defaultValue,
      unit: "",
      description: "",
    } satisfies LaunchBinding;
    const key = parameterKey(binding);
    if (bindingKeys.has(key)) continue;
    bindingKeys.add(key);
    bindings.push(binding);
  }

  const snapshot: ProjectSnapshot = {
    name:
      archive.name.replace(/\.awc$/i, "").trim() ||
      archive.name.trim() ||
      "AWC 转换工程",
    program,
    arguments: argumentText,
    workingDirectory,
    launchMode: "direct",
    files,
    bindings,
  };
  const project = serializeProjectFolder(snapshot);
  parseProjectFolder(project);
  const ignoredEntries: AwcIgnoredEntry[] = [
    ...(archive.ignoredEntries ?? []),
    ...entries
      .filter(
        (entry) =>
          !selectedPathSet.has(entry.path.toLowerCase()) &&
          !/\.(config|xml)$/i.test(entry.path),
      )
      .map((entry) => ({
        archivePath: entry.path,
        reason: "unselected" as const,
        detail: "文本条目未纳入转换结果。",
      })),
  ];
  const report: AwcConversionReport = {
    schema: "program-studio-awc-conversion-report",
    schemaVersion: 1,
    archiveName: archive.name,
    summary: {
      convertedFiles: files.length,
      convertedParameters: bindings.length,
      rewrittenPaths: pathRewrites.length,
      ignoredEntries: ignoredEntries.length,
      warnings: warnings.length,
    },
    convertedFiles: [...filesByArchivePath.entries()].map(
      ([archiveKey, file]) => ({
        archivePath: entryByPath.get(archiveKey)?.path ?? archiveKey,
        projectPath: file.path,
      }),
    ),
    convertedParameters: bindings.map((binding) => ({
      parameterKey: parameterKey(binding),
      direction: binding.direction,
      parameterType: binding.parameterType,
      scope: "filePath" in binding ? "file" : "free",
      ...("filePath" in binding ? { filePath: binding.filePath } : {}),
    })),
    ignoredEntries,
    pathRewrites,
    warnings: warningRecords,
  };
  return { project, warnings, report };
}
