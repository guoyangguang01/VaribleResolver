import {
  FREE_PARAMETER_SCOPE,
  isFileBinding,
  isFreeBinding,
  parameterFileName,
  parameterKey,
  resolveInputReferences,
  resolveLaunchBinding,
  type LaunchBinding,
  type OutputExtraction,
} from "./launcher.ts";
import type {
  EffectiveInputValue,
  ProjectProgramResult,
} from "./projectExecution.ts";
import type { ProjectOutputContractResult } from "./outputDiscovery.ts";

export interface RunParameterValueRecord {
  parameterKey: string;
  module: string;
  name: string;
  direction: "input" | "output";
  filePath: string;
  beforeValue: string | null;
  beforeError: string | null;
  afterValue: string | null;
  afterError: string | null;
}

export interface RunParameterReport {
  schema: "program-studio-run-parameter-values";
  schemaVersion: 2;
  runPath: string;
  startedAt: string;
  finishedAt: string;
  runtime: ProjectProgramResult;
  outputContracts: ProjectOutputContractResult[];
  outputStatus: "ok" | "failed";
  parameters: RunParameterValueRecord[];
}

export interface RunParameterPhaseValue {
  parameterKey: string;
  module: string;
  name: string;
  direction: "input" | "output";
  filePath: string;
  value: string | null;
  error: string | null;
}

export interface RunParameterPhaseReport {
  schema: "program-studio-run-parameter-values";
  schemaVersion: 2;
  phase: "before" | "after";
  runPath: string;
  capturedAt: string;
  runtime?: ProjectProgramResult;
  outputContracts?: ProjectOutputContractResult[];
  outputStatus?: "ok" | "failed";
  parameters: RunParameterPhaseValue[];
}

interface BuildRunParameterReportOptions {
  bindings: LaunchBinding[];
  inputsBefore: EffectiveInputValue[];
  outputsBefore: OutputExtraction[];
  outputsAfter: OutputExtraction[];
  runtime: ProjectProgramResult;
  outputContracts?: ProjectOutputContractResult[];
  outputStatus?: "ok" | "failed";
  runPath: string;
  startedAt: string;
  finishedAt: string;
}

function bindingModule(binding: LaunchBinding): string {
  return (
    binding.module?.trim() ||
    (isFreeBinding(binding)
      ? FREE_PARAMETER_SCOPE
      : parameterFileName(binding.filePath).replace(/\.[^.]+$/, ""))
  );
}

function bindingPath(binding: LaunchBinding): string {
  return isFreeBinding(binding)
    ? FREE_PARAMETER_SCOPE
    : binding.filePath;
}

function effectiveInputMap(
  bindings: LaunchBinding[],
  inputs: EffectiveInputValue[],
): Map<string, string> {
  const values = new Map(
    inputs.map((input) => [input.parameterKey, input.effectiveValue]),
  );
  const resolution = resolveInputReferences(bindings);
  const result = new Map<string, string>();
  for (const binding of bindings) {
    if (binding.direction !== "input") continue;
    const key = parameterKey(binding);
    const root = resolution.roots.get(key);
    const rootValue = root
      ? values.get(parameterKey(root)) ?? root.value
      : values.get(key) ?? binding.value;
    result.set(key, rootValue);
  }
  return result;
}

export function buildRunParameterReport(
  options: BuildRunParameterReportOptions,
): RunParameterReport {
  const beforeInputs = effectiveInputMap(
    options.bindings,
    options.inputsBefore,
  );
  const afterInputs = beforeInputs;
  const beforeOutputs = new Map(
    options.outputsBefore.map((output) => [output.parameterKey, output]),
  );
  const afterOutputs = new Map(
    options.outputsAfter.map((output) => [output.parameterKey, output]),
  );
  return {
    schema: "program-studio-run-parameter-values",
    schemaVersion: 2,
    runPath: options.runPath,
    startedAt: options.startedAt,
    finishedAt: options.finishedAt,
    runtime: options.runtime,
    outputContracts: options.outputContracts ?? [],
    outputStatus: options.outputStatus ?? "ok",
    parameters: options.bindings.map((binding) => {
      const key = parameterKey(binding);
      const before =
        binding.direction === "input"
          ? beforeInputs.get(key) ?? null
          : beforeOutputs.get(key)?.value ?? null;
      const beforeError =
        binding.direction === "output"
          ? beforeOutputs.get(key)?.error ?? null
          : null;
      const after =
        binding.direction === "input"
          ? afterInputs.get(key) ?? before
          : afterOutputs.get(key)?.value ?? null;
      const afterError =
        binding.direction === "output"
          ? afterOutputs.get(key)?.error ?? null
          : null;
      return {
        parameterKey: key,
        module: bindingModule(binding),
        name: binding.name,
        direction: binding.direction,
        filePath: bindingPath(binding),
        beforeValue: before,
        beforeError,
        afterValue: after,
        afterError,
      };
    }),
  };
}

export function buildRunParameterBeforeReport(options: {
  bindings: LaunchBinding[];
  inputsBefore: EffectiveInputValue[];
  outputsBefore: OutputExtraction[];
  runPath: string;
  capturedAt: string;
}): RunParameterPhaseReport {
  const inputs = effectiveInputMap(
    options.bindings,
    options.inputsBefore,
  );
  const outputs = new Map(
    options.outputsBefore.map((output) => [
      output.parameterKey,
      output,
    ]),
  );
  return {
    schema: "program-studio-run-parameter-values",
    schemaVersion: 2,
    phase: "before",
    runPath: options.runPath,
    capturedAt: options.capturedAt,
    parameters: options.bindings.map((binding) => {
      const key = parameterKey(binding);
      const output =
        binding.direction === "output" ? outputs.get(key) : undefined;
      return {
        parameterKey: key,
        module: bindingModule(binding),
        name: binding.name,
        direction: binding.direction,
        filePath: bindingPath(binding),
        value:
          binding.direction === "input"
            ? inputs.get(key) ?? null
            : output?.value ?? null,
        error: output?.error ?? null,
      };
    }),
  };
}

export function buildRunParameterAfterReport(options: {
  bindings: LaunchBinding[];
  inputsBefore: EffectiveInputValue[];
  outputsAfter: OutputExtraction[];
  runtime: ProjectProgramResult;
  outputContracts?: ProjectOutputContractResult[];
  outputStatus?: "ok" | "failed";
  runPath: string;
  capturedAt: string;
}): RunParameterPhaseReport {
  const inputs = effectiveInputMap(
    options.bindings,
    options.inputsBefore,
  );
  const outputs = new Map(
    options.outputsAfter.map((output) => [
      output.parameterKey,
      output,
    ]),
  );
  return {
    schema: "program-studio-run-parameter-values",
    schemaVersion: 2,
    phase: "after",
    runPath: options.runPath,
    capturedAt: options.capturedAt,
    runtime: options.runtime,
    outputContracts: options.outputContracts ?? [],
    outputStatus: options.outputStatus ?? "ok",
    parameters: options.bindings.map((binding) => {
      const key = parameterKey(binding);
      const output =
        binding.direction === "output" ? outputs.get(key) : undefined;
      return {
        parameterKey: key,
        module: bindingModule(binding),
        name: binding.name,
        direction: binding.direction,
        filePath: bindingPath(binding),
        value:
          binding.direction === "input"
            ? inputs.get(key) ?? null
            : output?.value ?? null,
        error: output?.error ?? null,
      };
    }),
  };
}

export function splitRunParameterReport(report: RunParameterReport): {
  before: RunParameterPhaseReport;
  after: RunParameterPhaseReport;
} {
  return {
    before: {
      schema: report.schema,
      schemaVersion: report.schemaVersion,
      phase: "before",
      runPath: report.runPath,
      capturedAt: report.startedAt,
      parameters: report.parameters.map((parameter) => ({
        parameterKey: parameter.parameterKey,
        module: parameter.module,
        name: parameter.name,
        direction: parameter.direction,
        filePath: parameter.filePath,
        value: parameter.beforeValue,
        error: parameter.beforeError,
      })),
    },
    after: {
      schema: report.schema,
      schemaVersion: report.schemaVersion,
      phase: "after",
      runPath: report.runPath,
      capturedAt: report.finishedAt,
      runtime: report.runtime,
      outputContracts: report.outputContracts,
      outputStatus: report.outputStatus,
      parameters: report.parameters.map((parameter) => ({
        parameterKey: parameter.parameterKey,
        module: parameter.module,
        name: parameter.name,
        direction: parameter.direction,
        filePath: parameter.filePath,
        value: parameter.afterValue,
        error: parameter.afterError,
      })),
    },
  };
}
