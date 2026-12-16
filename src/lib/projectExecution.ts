import {
  FREE_PARAMETER_SCOPE,
  LauncherError,
  createLaunchFile,
  extractOutputBindings,
  interpolateArguments,
  isFileBinding,
  parseCommandArguments,
  parameterFileName,
  parameterKey,
  resolveInputReferences,
  resolveLaunchBinding,
  validateParameterValue,
  writeInputBindings,
  type LaunchBinding,
  type LaunchFile,
  type OutputExtraction,
} from "./launcher.ts";
import { expandRuntimePathMacros } from "./runtimePathMacros.ts";
import {
  discoverOutputContract,
  type ProjectOutputContractResult,
  type ProjectOutputSpec,
} from "./outputDiscovery.ts";
import { restoreSourceLineEndings } from "./variables.ts";

export interface ProjectExecutionSnapshot {
  program: string;
  arguments: string;
  workingDirectory: string;
  launchMode?: "direct" | "shell";
  environment?: Record<string, string>;
  timeoutMs?: number;
  files: LaunchFile[];
  bindings: LaunchBinding[];
  outputs?: ProjectOutputSpec[];
}

export interface ProjectProgramRequest {
  mode: "direct" | "shell";
  program: string;
  args: string[];
  cwd?: string;
  environment?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type ProjectRunTargetRequest = Pick<
  ProjectProgramRequest,
  "program" | "cwd" | "environment"
>;

export interface ProjectProgramResult {
  status: "completed" | "failed" | "timedOut" | "cancelled";
  exitCode: number | null;
  signal: string | null;
  error: string | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
}

export interface ProjectExecutionReadFile {
  path: string;
  content: string;
}

export interface ProjectInputOverride {
  fileName: string;
  parameterName: string;
  value: string;
}

export interface ProjectExecutionAdapter {
  readFile(
    filePath: string,
  ): Promise<ProjectExecutionReadFile | null>;
  writeFiles(
    files: Array<{ path: string; content: string }>,
  ): Promise<unknown>;
  prepareRunWorkspace?(): Promise<unknown>;
  checkRunTargets?(request: ProjectRunTargetRequest): Promise<void>;
  listFiles?(
    request: { root: string; recursive?: boolean },
  ): Promise<string[]>;
  runProgram(request: ProjectProgramRequest): Promise<ProjectProgramResult>;
}

export interface ProjectExecutionRequest {
  snapshot: ProjectExecutionSnapshot;
  overrides?: ProjectInputOverride[];
  projectDirectory?: string;
  softwareDirectory?: string;
  onBeforeRun?: (
    context: ProjectExecutionBeforeRunContext,
  ) => Promise<void> | void;
  signal?: AbortSignal;
  adapter: ProjectExecutionAdapter;
}

export interface EffectiveInputValue {
  parameterKey: string;
  name: string;
  filePath?: string;
  originalValue: string | null;
  requestedValue: string | null;
  effectiveValue: string;
  changed: boolean;
}

export interface ProjectExecutionResult {
  runtime: ProjectProgramResult;
  inputs: EffectiveInputValue[];
  outputs: OutputExtraction[];
  outputContracts: ProjectOutputContractResult[];
  outputStatus: "ok" | "failed";
}

export interface ProjectExecutionBeforeRunContext {
  inputs: EffectiveInputValue[];
  outputs: OutputExtraction[];
}

export class ProjectExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectExecutionError";
  }
}

function overrideKey(override: ProjectInputOverride): string {
  const fileName = parameterFileName(override.fileName)
    .replace(/\.[^.]+$/, "")
    .toLowerCase();
  return `${fileName}.${override.parameterName.trim()}`;
}

export function mergeInputOverrides(
  defaultOverrides: ProjectInputOverride[],
  runtimeOverrides: ProjectInputOverride[],
): ProjectInputOverride[] {
  const merged = new Map<string, ProjectInputOverride>();
  for (const override of defaultOverrides) {
    merged.set(overrideKey(override), override);
  }
  for (const override of runtimeOverrides) {
    merged.set(overrideKey(override), override);
  }
  return [...merged.values()];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "未知错误";
}

function uniqueBindingPaths(bindings: LaunchBinding[]): string[] {
  return [
    ...new Set(
      bindings.flatMap((binding) =>
        isFileBinding(binding) ? [binding.filePath] : [],
      ),
    ),
  ];
}

function snapshotFile(
  snapshot: ProjectExecutionSnapshot,
  filePath: string,
): LaunchFile | undefined {
  return snapshot.files.find((file) => file.path === filePath);
}

function resolveInputOverrides(
  snapshot: ProjectExecutionSnapshot,
  overrides: ProjectInputOverride[],
): {
  bindings: LaunchBinding[];
  targets: LaunchBinding[];
  requestedValues: Map<string, string>;
} {
  const inputs = snapshot.bindings.filter(
    (binding) => binding.direction === "input",
  );
  const referenceResolution = resolveInputReferences(snapshot.bindings);
  const referenceError = [...referenceResolution.errors.values()][0];
  if (referenceError) {
    throw new ProjectExecutionError(referenceError);
  }
  const inputFileMatches = (
    binding: LaunchBinding,
    fileName: string,
  ): boolean => {
    if (!isFileBinding(binding)) {
      return fileName.toLowerCase() === FREE_PARAMETER_SCOPE.toLowerCase();
    }
    const actualFileName = parameterFileName(binding.filePath);
    const stem = actualFileName.replace(/\.[^.]+$/, "");
    const requested = fileName.toLowerCase();
    return (
      actualFileName.toLowerCase() === requested ||
      stem.toLowerCase() === requested
    );
  };
  const requestedValues = new Map<string, string>();
  const errors: string[] = [];
  for (const override of overrides) {
    const fileName = override.fileName.trim();
    const parameterName = override.parameterName.trim();
    const selector = `参数“${fileName}.${parameterName}”`;
    if (!fileName || !parameterName) {
      errors.push("文件名和参数名不能为空。");
      continue;
    }
    const matches = inputs.filter(
      (binding) =>
        binding.name === parameterName &&
        inputFileMatches(binding, fileName),
    );
    if (matches.length > 1) {
      errors.push(
        `${selector}对应多个输入绑定，请确认文件名和参数名唯一。`,
      );
      continue;
    }
    const binding = matches[0];
    if (!binding) {
      const otherDirection = snapshot.bindings.find(
        (candidate) =>
          candidate.direction !== "input" &&
          candidate.name === parameterName &&
          inputFileMatches(candidate, fileName),
      );
      errors.push(
        otherDirection
          ? `${selector}是输出参数，不能覆盖。`
          : `未找到可覆盖的输入参数${selector}。`,
      );
      continue;
    }
    const bindingKey = parameterKey(binding);
    const root = referenceResolution.roots.get(bindingKey);
    if (!root) {
      errors.push(`${selector}无法解析所引用的输入参数。`);
      continue;
    }
    const rootKey = parameterKey(root);
    if (rootKey !== bindingKey) {
      errors.push(
        `${selector}是引用参数，请改为覆盖主参数“${root.name}”。`,
      );
      continue;
    }
    if (requestedValues.has(rootKey)) {
      errors.push(`${selector}对应的输入参数被重复覆盖。`);
      continue;
    }

    const value = String(override.value);
    const valueError = validateParameterValue(
      binding.parameterType,
      value,
    );
    if (valueError) {
      errors.push(`参数“${binding.name}”${valueError}`);
      continue;
    }
    requestedValues.set(rootKey, value);
  }

  if (errors.length > 0) {
    throw new ProjectExecutionError(errors.join("；"));
  }

  const effectiveBindings = snapshot.bindings.map((binding) => {
    if (binding.direction === "output") return binding;
    const root = referenceResolution.roots.get(parameterKey(binding));
    if (!root) return binding;
    const rootKey = parameterKey(root);
    const requestedValue = requestedValues.get(rootKey);
    if (requestedValue !== undefined) {
      return { ...binding, value: requestedValue };
    }
    return rootKey === parameterKey(binding)
      ? binding
      : { ...binding, value: root.value };
  });
  const effectiveRequestedValues = new Map(
    effectiveBindings.flatMap((binding) => {
      if (binding.direction !== "input") return [];
      const root = referenceResolution.roots.get(parameterKey(binding));
      return root && requestedValues.has(parameterKey(root))
        ? [[parameterKey(binding), binding.value] as const]
        : [];
    }),
  );

  return {
    bindings: effectiveBindings,
    targets: effectiveBindings.filter((binding) =>
      effectiveRequestedValues.has(parameterKey(binding)),
    ),
    requestedValues: effectiveRequestedValues,
  };
}

function describeEffectiveInputs(
  targets: LaunchBinding[],
  requestedValues: Map<string, string>,
  sourceFiles: LaunchFile[],
): EffectiveInputValue[] {
  const filesByPath = new Map(
    sourceFiles.map((file) => [file.path, file]),
  );
  return targets.map((binding) => {
    const requestedValue =
      requestedValues.get(parameterKey(binding)) ?? "";
    const file = isFileBinding(binding)
      ? filesByPath.get(binding.filePath)
      : null;
    let originalValue: string | null = null;
    if (isFileBinding(binding)) {
      try {
        if (!file) {
          throw new LauncherError(
            `输入文件不存在：${binding.filePath}`,
          );
        }
        originalValue = resolveLaunchBinding(
          file.content,
          binding.locator,
        ).value;
      } catch {
        originalValue = null;
      }
    }
    return {
      parameterKey: parameterKey(binding),
      name: binding.name,
      ...(isFileBinding(binding)
        ? { filePath: binding.filePath }
        : {}),
      originalValue,
      requestedValue,
      effectiveValue: requestedValue,
      changed:
        originalValue === null || originalValue !== requestedValue,
    };
  });
}

function prepareInputWrites(
  sourceFiles: LaunchFile[],
  bindings: LaunchBinding[],
  targetParameterKeys: Set<string>,
): {
  writes: Array<{ path: string; content: string }>;
  bindings: LaunchBinding[];
} {
  const sourceByPath = new Map(
    sourceFiles.map((file) => [file.path, file]),
  );
  const errors: string[] = [];
  for (const binding of bindings) {
    if (
      binding.direction === "input" &&
      isFileBinding(binding) &&
      targetParameterKeys.has(parameterKey(binding)) &&
      !sourceByPath.has(binding.filePath)
    ) {
      errors.push(`参数“${binding.name}”引用的文件不存在。`);
    }
  }

  let updatedBindings = bindings;
  const writes: Array<{ path: string; content: string }> = [];
  for (const file of sourceFiles) {
    const localBindings = updatedBindings.filter(
      (binding) =>
        binding.filePath === file.path &&
        binding.direction === "input" &&
        isFileBinding(binding) &&
        targetParameterKeys.has(parameterKey(binding)),
    );
    if (localBindings.length === 0) continue;
    const result = writeInputBindings(file.content, localBindings);
    if (result.errors.length > 0) {
      for (const error of result.errors) {
        const binding = bindings.find(
          (candidate) =>
            parameterKey(candidate) === error.parameterKey,
        );
        errors.push(
          `${file.name} / ${binding?.name ?? "参数"}：${error.message}`,
        );
      }
      continue;
    }
    if (result.source !== file.content) {
      writes.push({
        path: file.path,
        content: restoreSourceLineEndings(result.source, file.lineEnding),
      });
    }
    const updatedById = new Map(
      result.bindings.map((binding) => [parameterKey(binding), binding]),
    );
    updatedBindings = updatedBindings.map(
      (binding) => updatedById.get(parameterKey(binding)) ?? binding,
    );
  }

  if (errors.length > 0) {
    throw new ProjectExecutionError(
      `输入写回校验失败：${errors.join("；")}`,
    );
  }
  return { writes, bindings: updatedBindings };
}

async function captureOutputs(
  bindings: LaunchBinding[],
  adapter: ProjectExecutionAdapter,
  bindingErrors: Map<string, string>,
): Promise<OutputExtraction[]> {
  const outputBindings = bindings.filter(
    (binding) => binding.direction === "output",
  );
  const files: LaunchFile[] = [];
  const readErrors = new Map<string, string>();
  const readableBindings = outputBindings.filter(
    (binding) =>
      !bindingErrors.has(parameterKey(binding)) &&
      isFileBinding(binding),
  );
  for (const filePath of uniqueBindingPaths(readableBindings)) {
    try {
      const file = await adapter.readFile(filePath);
      if (file) {
        files.push(
          createLaunchFile(
            file.path,
            file.content,
          ),
        );
      }
    } catch (error) {
      readErrors.set(filePath, errorMessage(error));
    }
  }
  return extractOutputBindings(files, outputBindings).map((output) => {
    const contractError = bindingErrors.get(output.parameterKey);
    if (contractError) {
      return { ...output, value: null, range: null, error: contractError };
    }
    const readError = output.filePath
      ? readErrors.get(output.filePath)
      : undefined;
    return readError
      ? { ...output, value: null, range: null, error: readError }
      : output;
  });
}

function joinRuntimeFile(root: string, relativePath: string): string {
  return `${root.replace(/[\\/]+$/, "")}/${relativePath.replace(/^\/+/, "")}`;
}

async function evaluateOutputContracts(
  snapshot: ProjectExecutionSnapshot,
  adapter: ProjectExecutionAdapter,
  projectDirectory?: string,
): Promise<ProjectOutputContractResult[]> {
  const specs = snapshot.outputs ?? [];
  if (specs.length === 0 || !projectDirectory || !adapter.listFiles) {
    return [];
  }
  let availableFiles: string[];
  try {
    availableFiles = await adapter.listFiles({
      root: projectDirectory,
      recursive: true,
    });
  } catch (error) {
    return specs.map((spec) => ({
      outputName: spec.name,
      discovery: spec.discovery,
      required: spec.required,
      expected: spec.runtimePath,
      status: "error",
      matchedFiles: [],
      message: `枚举输出文件失败：${errorMessage(error)}`,
    }));
  }

  const results: ProjectOutputContractResult[] = [];
  for (const spec of specs) {
    let manifestContent: string | undefined;
    if (spec.discovery.type === "manifest") {
      try {
        const file = await adapter.readFile(
          joinRuntimeFile(projectDirectory, spec.runtimePath),
        );
        manifestContent = file?.content;
      } catch (error) {
        results.push({
          outputName: spec.name,
          discovery: spec.discovery,
          required: spec.required,
          expected: spec.runtimePath,
          status: "error",
          matchedFiles: [],
          message: `读取输出 Manifest 失败：${errorMessage(error)}`,
        });
        continue;
      }
    }
    results.push(discoverOutputContract(spec, availableFiles, manifestContent));
  }
  return results;
}

function remapOutputBindings(
  bindings: LaunchBinding[],
  contracts: ProjectOutputContractResult[],
  projectDirectory?: string,
): {
  bindings: LaunchBinding[];
  errors: Map<string, string>;
} {
  const contractByName = new Map(
    contracts.map((contract) => [contract.outputName, contract]),
  );
  const errors = new Map<string, string>();
  const remapped = bindings.map((binding) => {
    if (binding.direction !== "output" || !isFileBinding(binding)) {
      return binding;
    }
    const contract = binding.outputName
      ? contractByName.get(binding.outputName)
      : undefined;
    if (!contract || !projectDirectory) return binding;
    if (contract.matchedFiles.length === 1) {
      return {
        ...binding,
        filePath: joinRuntimeFile(projectDirectory, contract.matchedFiles[0]),
      };
    }
    errors.set(
      parameterKey(binding),
      contract.status === "found"
        ? `输出“${contract.outputName}”匹配多个文件，无法确定参数来源。`
        : contract.message ?? `输出“${contract.outputName}”不可用。`,
    );
    return binding;
  });
  return { bindings: remapped, errors };
}

export async function executeProjectWithOverrides(
  request: ProjectExecutionRequest,
): Promise<ProjectExecutionResult> {
  const {
    snapshot,
    adapter,
    overrides = [],
    projectDirectory,
    softwareDirectory,
  } = request;
  if (!snapshot.program.trim()) {
    throw new ProjectExecutionError("程序路径不能为空。");
  }

  await adapter.prepareRunWorkspace?.();
  const runtimeDirectories = {
    projectDirectory,
    softwareDirectory,
  };
  const runtimeSnapshot: ProjectExecutionSnapshot = {
    ...snapshot,
    program: expandRuntimePathMacros(
      snapshot.program,
      runtimeDirectories,
    ),
    arguments: expandRuntimePathMacros(
      snapshot.arguments,
      runtimeDirectories,
    ),
    workingDirectory: expandRuntimePathMacros(
      snapshot.workingDirectory,
      runtimeDirectories,
    ),
    environment: snapshot.environment
      ? Object.fromEntries(
          Object.entries(snapshot.environment).map(([key, value]) => [
            key,
            expandRuntimePathMacros(value, runtimeDirectories),
          ]),
        )
      : undefined,
    bindings: snapshot.bindings.map((binding) => ({
      ...binding,
      defaultValue: expandRuntimePathMacros(
        binding.defaultValue,
        runtimeDirectories,
      ),
      value: expandRuntimePathMacros(
        binding.value,
        runtimeDirectories,
      ),
    })),
  };
  const expandedOverrides = overrides.map((override) => ({
    ...override,
    value: expandRuntimePathMacros(
      override.value,
      runtimeDirectories,
    ),
  }));
  await adapter.checkRunTargets?.({
    program: runtimeSnapshot.program.trim(),
    cwd: runtimeSnapshot.workingDirectory.trim() || undefined,
    environment: runtimeSnapshot.environment,
  });
  const resolvedOverrides = resolveInputOverrides(
    runtimeSnapshot,
    expandedOverrides,
  );
  const targetPaths = uniqueBindingPaths(
    resolvedOverrides.targets,
  );

  const sourceFiles: LaunchFile[] = [];
  for (const filePath of targetPaths) {
    let diskFile: ProjectExecutionReadFile | null;
    try {
      diskFile = await adapter.readFile(filePath);
    } catch (error) {
      throw new ProjectExecutionError(
        `读取覆盖目标文件失败：${filePath}：${errorMessage(error)}`,
      );
    }
    if (diskFile) {
      sourceFiles.push(
        createLaunchFile(
          diskFile.path,
          diskFile.content,
        ),
      );
      continue;
    }
    const storedFile = snapshotFile(runtimeSnapshot, filePath);
    if (storedFile) sourceFiles.push(storedFile);
  }

  let prepared;
  try {
    prepared = prepareInputWrites(
      sourceFiles,
      resolvedOverrides.bindings,
      new Set(resolvedOverrides.targets.map(parameterKey)),
    );
  } catch (error) {
    throw error instanceof ProjectExecutionError
      ? error
      : new ProjectExecutionError(errorMessage(error));
  }

  if (prepared.writes.length > 0) {
    await adapter.writeFiles(prepared.writes);
  }
  try {
    const finalRequestedValues = resolvedOverrides.requestedValues;
    const finalResolution = resolveInputReferences(prepared.bindings);
    const finalResolutionError =
      [...finalResolution.errors.values()][0];
    if (finalResolutionError) {
      throw new ProjectExecutionError(finalResolutionError);
    }
    prepared.bindings = prepared.bindings.map((binding) => {
      if (binding.direction === "output") return binding;
      const root = finalResolution.roots.get(parameterKey(binding));
      if (!root) return binding;
      const rootKey = parameterKey(root);
      const requestedValue = finalRequestedValues.get(rootKey);
      if (requestedValue !== undefined) {
        return { ...binding, value: requestedValue };
      }
      return rootKey === parameterKey(binding)
        ? binding
        : { ...binding, value: root.value };
    });
    const args = interpolateArguments(
      parseCommandArguments(runtimeSnapshot.arguments),
      prepared.bindings,
    );
    const effectiveInputs = describeEffectiveInputs(
      resolvedOverrides.targets,
      finalRequestedValues,
      sourceFiles,
    );
    const outputsBefore = extractOutputBindings(
      runtimeSnapshot.files,
      prepared.bindings,
    );
    await request.onBeforeRun?.({
      inputs: effectiveInputs,
      outputs: outputsBefore,
    });
    return await runPreparedProject(
      runtimeSnapshot,
      adapter,
      prepared.bindings,
      args,
      effectiveInputs,
      projectDirectory,
      request.signal,
    );
  } catch (error) {
    throw error instanceof ProjectExecutionError
      ? error
      : new ProjectExecutionError(errorMessage(error));
  }
}

async function runPreparedProject(
  snapshot: ProjectExecutionSnapshot,
  adapter: ProjectExecutionAdapter,
  bindings: LaunchBinding[],
  args: string[],
  effectiveInputs: EffectiveInputValue[],
  projectDirectory?: string,
  signal?: AbortSignal,
): Promise<ProjectExecutionResult> {
  const startedAt = Date.now();
  let runtime: ProjectProgramResult;
  try {
    runtime = await adapter.runProgram({
      mode: snapshot.launchMode ?? "direct",
      program: snapshot.program.trim(),
      args,
      cwd: snapshot.workingDirectory.trim() || undefined,
      environment: snapshot.environment,
      timeoutMs: snapshot.timeoutMs,
      signal,
    });
  } catch (error) {
    runtime = {
      status: "failed",
      exitCode: null,
      signal: null,
      error: errorMessage(error),
      stdout: "",
      stderr: "",
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: Date.now() - startedAt,
    };
  }

  const outputContracts = await evaluateOutputContracts(
    snapshot,
    adapter,
    projectDirectory,
  );
  const remapped = remapOutputBindings(
    bindings,
    outputContracts,
    projectDirectory,
  );
  const outputs = await captureOutputs(
    remapped.bindings,
    adapter,
    remapped.errors,
  );
  const requiredOutputKeys = new Set(
    remapped.bindings
      .filter((binding) => {
        if (binding.direction !== "output" || !isFileBinding(binding)) {
          return false;
        }
        const contract = binding.outputName
          ? outputContracts.find(
              (candidate) => candidate.outputName === binding.outputName,
            )
          : undefined;
        return contract?.required !== false;
      })
      .map(parameterKey),
  );
  const contractFailed = outputContracts.some((contract) =>
    ["missingRequired", "ambiguous", "error"].includes(contract.status),
  );
  const extractionFailed = outputs.some(
    (output) =>
      Boolean(output.error) && requiredOutputKeys.has(output.parameterKey),
  );

  return {
    runtime,
    inputs: effectiveInputs,
    outputs,
    outputContracts,
    outputStatus:
      contractFailed || extractionFailed ? "failed" : "ok",
  };
}
