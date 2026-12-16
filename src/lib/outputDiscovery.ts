export interface ProjectOutputMatchBounds {
  minMatches?: number;
  maxMatches?: number;
}

export type ProjectOutputDiscovery =
  | { type: "path" }
  | ({ type: "glob" } & ProjectOutputMatchBounds)
  | ({
      type: "manifest";
      key?: string;
    } & ProjectOutputMatchBounds)
  | ({
      type: "directory";
      recursive?: boolean;
      include?: string;
      exclude?: string;
    } & ProjectOutputMatchBounds);

export interface ProjectOutputSpec {
  name: string;
  referenceFile?: string;
  runtimePath: string;
  required: boolean;
  seed: "never" | "copy-reference";
  discovery: ProjectOutputDiscovery;
}

export type OutputContractStatus =
  | "found"
  | "missingRequired"
  | "missingOptional"
  | "ambiguous"
  | "error";

export interface ProjectOutputContractResult {
  outputName: string;
  discovery: ProjectOutputDiscovery;
  required: boolean;
  expected: string;
  status: OutputContractStatus;
  matchedFiles: string[];
  message: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeDiscoveryPath(value: string): string {
  const normalized = value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:\//.test(normalized) ||
    normalized.includes("\u0000") ||
    normalized.split("/").includes("..")
  ) {
    throw new Error(`输出发现路径无效或越界：${value}`);
  }
  return normalized;
}

function escapeRegex(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
}

export function compileOutputGlob(pattern: string): RegExp {
  const normalized = normalizeDiscoveryPath(pattern);
  let expression = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index];
    if (character === "*" && normalized[index + 1] === "*") {
      if (normalized[index + 2] === "/") {
        expression += "(?:.*/)?";
        index += 2;
      } else {
        expression += ".*";
        index += 1;
      }
      continue;
    }
    if (character === "*") {
      expression += "[^/]*";
      continue;
    }
    if (character === "?") {
      expression += "[^/]";
      continue;
    }
    expression += escapeRegex(character);
  }
  expression += "$";
  return new RegExp(expression);
}

function normalizeMatchedFiles(files: string[]): string[] {
  return [...new Set(files.map((file) => file.replace(/\\/g, "/")))].sort();
}

function matchBounds(
  discovery: ProjectOutputDiscovery,
): { min: number; max?: number } {
  const min = discovery.type === "path" ? 1 : discovery.minMatches ?? 1;
  const max = discovery.type === "path" ? 1 : discovery.maxMatches;
  return { min, max };
}

function evaluateResult(
  spec: ProjectOutputSpec,
  rawMatches: string[],
): ProjectOutputContractResult {
  const matchedFiles = normalizeMatchedFiles(rawMatches);
  const { min, max } = matchBounds(spec.discovery);
  let status: OutputContractStatus = "found";
  let message: string | null = null;
  if (matchedFiles.length < min) {
    status = spec.required ? "missingRequired" : "missingOptional";
    message = spec.required
      ? `必需输出“${spec.name}”未满足最小匹配数量 ${min}。`
      : `可选输出“${spec.name}”未产生匹配文件。`;
  } else if (max !== undefined && matchedFiles.length > max) {
    status = "ambiguous";
    message = `输出“${spec.name}”匹配 ${matchedFiles.length} 个文件，超过上限 ${max}。`;
  }
  return {
    outputName: spec.name,
    discovery: spec.discovery,
    required: spec.required,
    expected: spec.runtimePath,
    status,
    matchedFiles,
    message,
  };
}

export function discoverOutputContract(
  spec: ProjectOutputSpec,
  availableFiles: string[],
  manifestContent?: string,
): ProjectOutputContractResult {
  const files = normalizeMatchedFiles(availableFiles);
  const discovery = spec.discovery;
  if (discovery.type === "path") {
    return evaluateResult(
      spec,
      files.filter((file) => file === spec.runtimePath),
    );
  }
  if (discovery.type === "glob") {
    let matcher: RegExp;
    try {
      matcher = compileOutputGlob(spec.runtimePath);
    } catch (error) {
      return {
        ...evaluateResult(spec, []),
        status: "error",
        message: error instanceof Error ? error.message : "Glob 模式无效。",
      };
    }
    return evaluateResult(
      spec,
      files.filter((file) => matcher.test(file)),
    );
  }
  if (discovery.type === "directory") {
    const directory = normalizeDiscoveryPath(spec.runtimePath).replace(
      /\/+$/,
      "",
    );
    const prefix = `${directory}/`;
    let include: RegExp | null = null;
    let exclude: RegExp | null = null;
    try {
      if (discovery.include) {
        include = compileOutputGlob(discovery.include);
      }
      if (discovery.exclude) {
        exclude = compileOutputGlob(discovery.exclude);
      }
    } catch (error) {
      return {
        ...evaluateResult(spec, []),
        status: "error",
        message: error instanceof Error ? error.message : "目录过滤模式无效。",
      };
    }
    const matched = files.filter((file) => {
      if (!file.startsWith(prefix)) return false;
      const relative = file.slice(prefix.length);
      if (!discovery.recursive && relative.includes("/")) return false;
      if (include && !include.test(relative)) return false;
      if (exclude && exclude.test(relative)) return false;
      return true;
    });
    return evaluateResult(spec, matched);
  }

  if (manifestContent === undefined) {
    return {
      ...evaluateResult(spec, []),
      status: "error",
      message: `无法读取输出 Manifest：${spec.runtimePath}`,
    };
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestContent);
  } catch {
    return {
      ...evaluateResult(spec, []),
      status: "error",
      message: `输出 Manifest 不是有效 JSON：${spec.runtimePath}`,
    };
  }
  const outputs =
    isRecord(manifest) && isRecord(manifest.outputs)
      ? manifest.outputs
      : null;
  if (!outputs) {
    return {
      ...evaluateResult(spec, []),
      status: "error",
      message: `输出 Manifest 缺少 outputs 对象：${spec.runtimePath}`,
    };
  }
  const key = discovery.key ?? spec.name;
  const raw = outputs[key];
  if (raw === undefined) return evaluateResult(spec, []);
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.some((value) => typeof value !== "string")) {
    return {
      ...evaluateResult(spec, []),
      status: "error",
      message: `Manifest 输出“${key}”必须是路径字符串或字符串数组。`,
    };
  }
  let declared: string[];
  try {
    declared = values.map((value) =>
      normalizeDiscoveryPath(value as string),
    );
  } catch (error) {
    return {
      ...evaluateResult(spec, []),
      status: "error",
      message: error instanceof Error ? error.message : "Manifest 路径无效。",
    };
  }
  const available = new Set(files);
  const missing = declared.filter((file) => !available.has(file));
  if (missing.length > 0) {
    return {
      ...evaluateResult(spec, declared),
      status: "error",
      message: `Manifest 声明的输出文件不存在：${missing.join("、")}`,
    };
  }
  return evaluateResult(spec, declared);
}
