import { Fragment, useEffect, useMemo, useState } from "react";
import {
  FREE_PARAMETER_SCOPE,
  parameterFileName,
  parameterKey,
  type LaunchBinding,
  type OutputExtraction,
} from "../../lib/launcher";
import type {
  EffectiveInputValue,
  ProjectProgramResult,
  ProjectInputOverride,
} from "../../lib/projectExecution";
import type { ProjectOutputContractResult } from "../../lib/outputDiscovery";

interface RunParametersDialogProps {
  bindings: LaunchBinding[];
  commandPreview: string;
  isRunning: boolean;
  outputs: OutputExtraction[];
  outputContracts: ProjectOutputContractResult[];
  runtimeInputs: EffectiveInputValue[];
  runtimeResult: ProjectProgramResult | null;
  runPath: string | null;
  reportPath: string | null;
  onCancel: () => void;
  onClose: () => void;
  onStart: (overrides: ProjectInputOverride[]) => void;
}

type ParameterFilter = "all" | "input" | "output";

interface ParameterRow {
  key: string;
  module: string;
  name: string;
  direction: "input" | "output";
  filePath: string;
  value: string | null;
  error: string | null;
}

function displayValue(value: string | null | undefined): string {
  return value?.trim() ? value : "（空）";
}

export function RunParametersDialog({
  bindings,
  commandPreview,
  isRunning,
  outputs,
  outputContracts,
  runtimeInputs,
  runtimeResult,
  runPath,
  reportPath,
  onCancel,
  onClose,
  onStart,
}: RunParametersDialogProps) {
  const [filter, setFilter] = useState<ParameterFilter>("all");
  const [commandCopied, setCommandCopied] = useState(false);
  const [inputValues, setInputValues] = useState<Record<string, string>>(
    {},
  );
  useEffect(() => {
    setInputValues(
      Object.fromEntries(
        bindings.flatMap((binding) =>
          binding.direction === "input" && !binding.inputReference
            ? [[parameterKey(binding), binding.defaultValue] as const]
            : [],
        ),
      ),
    );
  }, [bindings]);
  useEffect(() => {
    if (runtimeInputs.length === 0) return;
    setInputValues((current) => ({
      ...current,
      ...Object.fromEntries(
        runtimeInputs.flatMap((input) =>
          input.requestedValue === null
            ? []
            : [[input.parameterKey, input.requestedValue] as const],
        ),
      ),
    }));
  }, [runtimeInputs]);
  const rows = useMemo(() => {
    const inputByKey = new Map(
      runtimeInputs.map((input) => [input.parameterKey, input]),
    );
    const outputByKey = new Map(
      outputs.map((output) => [output.parameterKey, output]),
    );
    return bindings.flatMap((binding): ParameterRow[] => {
      if (binding.direction === "input" && binding.inputReference) {
        return [];
      }
      const key = parameterKey(binding);
      if (binding.direction === "input") {
        const runtime = inputByKey.get(key);
        return [
          {
            key,
            module:
              binding.module?.trim() ||
              (binding.scope === "free"
                ? "自由参数"
                : parameterFileName(binding.filePath).replace(
                    /\.[^.]+$/,
                    "",
                  )),
            name: binding.name,
            direction: "input",
            filePath:
              binding.scope === "free"
                ? "自由参数"
                : binding.filePath,
            value:
              inputValues[key] ??
              runtime?.requestedValue ??
              binding.defaultValue,
            error: null,
          },
        ];
      }
      const runtime = outputByKey.get(key);
      return [
        {
          key,
          module:
            binding.module?.trim() ||
            (binding.scope === "free"
              ? "自由参数"
              : parameterFileName(binding.filePath).replace(
                  /\.[^.]+$/,
                  "",
                )),
          name: binding.name,
          direction: "output",
          filePath:
            binding.scope === "free"
              ? "自由参数"
              : binding.filePath,
          value: runtime?.value ?? binding.defaultValue,
          error: runtime?.error ?? null,
        },
      ];
    });
  }, [bindings, inputValues, outputs, runtimeInputs]);
  const visibleRows =
    filter === "all"
      ? rows
      : rows.filter((row) => row.direction === filter);
  const inputCount = rows.filter((row) => row.direction === "input").length;
  const outputCount = rows.length - inputCount;
  const groups = useMemo(
    () =>
      (["input", "output"] as const).flatMap((direction) => {
        const directionRows = visibleRows.filter(
          (row) => row.direction === direction,
        );
        if (directionRows.length === 0) return [];
        const modules = new Map<string, ParameterRow[]>();
        for (const row of directionRows) {
          const moduleRows = modules.get(row.module) ?? [];
          moduleRows.push(row);
          modules.set(row.module, moduleRows);
        }
        return [
          {
            direction,
            rows: directionRows,
            modules: [...modules].map(([name, moduleRows]) => ({
              name,
              rows: moduleRows,
            })),
          },
        ];
      }),
    [visibleRows],
  );
  const executionLabel = isRunning
    ? "运行中"
    : runtimeResult?.status === "completed"
      ? "运行完成"
      : runtimeResult
        ? "运行失败"
        : "等待运行";
  const executionClass = isRunning
    ? "is-running"
    : runtimeResult?.status === "completed"
      ? "is-completed"
      : runtimeResult
        ? "is-failed"
        : "is-idle";

  return (
    <div className="dialog-backdrop run-parameters-backdrop">
      <section
        aria-label="运行参数"
        aria-modal="true"
        className="run-parameters-dialog"
        role="dialog"
      >
        <header className="run-parameters-heading">
          <div>
            <span>运行参数</span>
            <strong>
              {isRunning
                ? "程序运行中"
                : runtimeResult?.status === "completed"
                  ? "本次运行完成"
                  : runtimeResult
                    ? "本次运行失败"
                    : "准备运行"}
            </strong>
          </div>
          <button
            aria-label="关闭运行参数窗口"
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </header>

        <div className="run-parameters-toolbar">
          <div role="tablist" aria-label="运行参数筛选">
            {(
              [
                ["all", `全部 ${rows.length}`],
                ["input", `输入 ${inputCount}`],
                ["output", `输出 ${outputCount}`],
              ] as const
            ).map(([value, label]) => (
              <button
                aria-selected={filter === value}
                className={filter === value ? "is-active" : ""}
                key={value}
                onClick={() => setFilter(value)}
                role="tab"
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          {runPath && <code title={runPath}>{runPath}</code>}
        </div>

        <div className="run-parameters-table-wrap">
          <table>
            <thead>
              <tr>
                <th>参数</th>
                <th>文件</th>
                <th>当前值</th>
                <th>状态</th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody
                aria-label={
                  group.direction === "input" ? "输入参数" : "输出参数"
                }
                className="run-parameter-section"
                key={group.direction}
              >
                <tr className="run-parameter-section-row">
                  <td colSpan={4}>
                    <span
                      className={`run-parameter-direction is-${group.direction}`}
                    >
                      {group.direction === "input" ? "IN" : "OUT"}
                    </span>
                    <strong>
                      {group.direction === "input" ? "输入参数" : "输出参数"}
                    </strong>
                    <small>{group.rows.length}</small>
                  </td>
                </tr>
                {group.modules.map((module) => (
                  <Fragment key={`${group.direction}:${module.name}`}>
                    <tr className="run-parameter-module-row">
                      <td colSpan={4}>
                        <strong>{module.name}</strong>
                        <small>{module.rows.length}</small>
                      </td>
                    </tr>
                    {module.rows.map((row) => (
                      <tr
                        className={row.error ? "is-error" : ""}
                        key={row.key}
                      >
                        <td title={row.name}>{row.name}</td>
                        <td title={row.filePath}>{row.filePath}</td>
                      <td title={row.value ?? undefined}>
                        {row.direction === "input" && !isRunning ? (
                          <input
                            aria-label={`当前值 ${row.name}`}
                            className="run-parameter-value-input"
                            onChange={(event) =>
                              setInputValues((current) => ({
                                ...current,
                                [row.key]: event.target.value,
                              }))
                            }
                            value={inputValues[row.key] ?? row.value ?? ""}
                          />
                        ) : (
                          displayValue(row.value)
                        )}
                        </td>
                        <td
                          title={
                            row.error ??
                            (runtimeResult?.status === "failed"
                              ? runtimeResult.error ?? undefined
                              : undefined)
                          }
                        >
                          {row.error
                            ? row.error
                            : isRunning
                              ? row.direction === "output"
                                ? "等待输出"
                                : "已传入"
                              : !runtimeResult
                                ? "等待"
                                : row.direction === "input"
                                  ? "已传入"
                                  : runtimeResult.status === "completed"
                                    ? "已提取"
                                    : "已检查（程序失败）"}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            ))}
          </table>
        </div>

        <section
          aria-label="运行执行信息"
          className={`run-window-execution ${executionClass}`}
        >
          <header className="run-window-execution-heading">
            <div>
              <span>执行结果</span>
              <strong>{executionLabel}</strong>
            </div>
            <dl className="run-window-metrics">
              <div>
                <dt>退出码</dt>
                <dd>{runtimeResult?.exitCode ?? "—"}</dd>
              </div>
              <div>
                <dt>耗时</dt>
                <dd>
                  {runtimeResult
                    ? `${(runtimeResult.durationMs / 1000).toFixed(2)} s`
                    : "—"}
                </dd>
              </div>
            </dl>
          </header>
          {runtimeResult?.error && (
            <div className="run-window-execution-error">
              {runtimeResult.error}
            </div>
          )}
          {outputContracts.length > 0 && (
            <div className="run-window-output-contracts">
              {outputContracts.map((contract) => (
                <div
                  className={
                    contract.status === "found" ||
                    contract.status === "missingOptional"
                      ? ""
                      : "is-error"
                  }
                  key={contract.outputName}
                  title={contract.message ?? contract.expected}
                >
                  <strong>{contract.outputName}</strong>
                  <span>
                    {contract.status === "found"
                      ? `发现 ${contract.matchedFiles.length} 个文件`
                      : contract.status === "missingOptional"
                        ? "可选输出未产生文件"
                        : contract.message ?? contract.status}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="run-window-command">
            <span>启动命令</span>
            <code title={commandPreview}>
              {commandPreview || "尚未生成启动命令"}
            </code>
            <button
              aria-label="复制启动命令"
              disabled={!commandPreview}
              onClick={() => {
                void navigator.clipboard
                  .writeText(commandPreview)
                  .then(() => {
                    setCommandCopied(true);
                    window.setTimeout(() => setCommandCopied(false), 1200);
                  })
                  .catch(() => setCommandCopied(false));
              }}
              type="button"
            >
              {commandCopied ? "已复制" : "复制"}
            </button>
          </div>
          <div className="run-window-streams">
            <label>
              <span>
                标准输出
                <small>
                  {runtimeResult?.stdout
                    ? `${runtimeResult.stdout.length} 字符`
                    : "无输出"}
                </small>
              </span>
              <pre>
                {runtimeResult?.stdout ||
                  (isRunning ? "正在等待程序输出…" : "（无标准输出）")}
              </pre>
            </label>
            <label>
              <span>
                标准错误
                <small>
                  {runtimeResult?.stderr
                    ? `${runtimeResult.stderr.length} 字符`
                    : "无输出"}
                </small>
              </span>
              <pre className={runtimeResult?.stderr ? "is-error" : ""}>
                {runtimeResult?.stderr ||
                  runtimeResult?.error ||
                  (isRunning ? "正在等待程序输出…" : "（无标准错误）")}
              </pre>
            </label>
          </div>
        </section>

        <footer className="run-parameters-footer">
          <small title={reportPath ?? undefined}>
            {reportPath
              ? "参数前后值已分别写入 run/parameter-values-before.json 和 run/parameter-values-after.json"
              : "参数前后值将分别记录在 run 目录的 before/after 两个文件"}
          </small>
          <button className="is-secondary" onClick={onClose} type="button">
            关闭
          </button>
          {isRunning && (
            <button
              className="is-secondary"
              onClick={onCancel}
              type="button"
            >
              取消运行
            </button>
          )}
          <button
            className="is-primary"
            disabled={isRunning}
            onClick={() => {
              const overrides = bindings.flatMap(
                (binding): ProjectInputOverride[] => {
                  if (
                    binding.direction !== "input" ||
                    binding.inputReference
                  ) {
                    return [];
                  }
                  const key = parameterKey(binding);
                  return [
                    {
                      fileName:
                        binding.scope === "free"
                          ? FREE_PARAMETER_SCOPE
                          : parameterFileName(binding.filePath),
                      parameterName: binding.name,
                      value:
                        inputValues[key] ??
                        binding.defaultValue,
                    },
                  ];
                },
              );
              onStart(overrides);
            }}
            type="button"
          >
            {isRunning
              ? "运行中…"
              : runtimeResult
                ? "再次运行"
                : "开始运行"}
          </button>
        </footer>
      </section>
    </div>
  );
}
