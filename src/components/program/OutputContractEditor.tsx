import type {
  ProjectOutputDiscovery,
  ProjectOutputSpec,
} from "../../lib/outputDiscovery";

interface OutputContractEditorProps {
  outputs: ProjectOutputSpec[];
  onChange: (outputs: ProjectOutputSpec[]) => void;
}

function optionalInteger(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

function discoveryForType(
  type: ProjectOutputDiscovery["type"],
  current: ProjectOutputSpec,
): ProjectOutputDiscovery {
  if (type === "path") return { type: "path" };
  const bounds =
    current.discovery.type === "path"
      ? {}
      : {
          ...(current.discovery.minMatches !== undefined
            ? { minMatches: current.discovery.minMatches }
            : {}),
          ...(current.discovery.maxMatches !== undefined
            ? { maxMatches: current.discovery.maxMatches }
            : {}),
        };
  if (type === "glob") return { type: "glob", ...bounds };
  if (type === "manifest") return { type: "manifest", ...bounds };
  return {
    type: "directory",
    recursive: true,
    include: "**/*",
    ...bounds,
  };
}

export function OutputContractEditor({
  outputs,
  onChange,
}: OutputContractEditorProps) {
  const update = (
    index: number,
    changes: Partial<ProjectOutputSpec>,
  ) => {
    onChange(
      outputs.map((output, current) =>
        current === index ? { ...output, ...changes } : output,
      ),
    );
  };
  const updateDiscovery = (
    index: number,
    changes: Record<string, unknown>,
  ) => {
    const output = outputs[index];
    update(index, {
      discovery: { ...output.discovery, ...changes } as ProjectOutputDiscovery,
    });
  };

  return (
    <div className="runner-inspector-scroll output-contract-editor">
      <div className="output-contract-toolbar">
        <span>{outputs.length} 个输出契约</span>
        <button
          onClick={() =>
            onChange([
              ...outputs,
              {
                name: `output-${outputs.length + 1}`,
                runtimePath: "result.txt",
                required: true,
                seed: "never",
                discovery: { type: "path" },
              },
            ])
          }
          type="button"
        >
          添加输出
        </button>
      </div>

      {outputs.length === 0 && (
        <p className="output-contract-empty">
          暂无输出契约。可从输出参数自动推断，或手动添加 Glob、Manifest 和目录规则。
        </p>
      )}

      {outputs.map((output, index) => (
        <section className="output-contract-card" key={`${index}:${output.name}`}>
          <div className="output-contract-card-heading">
            <strong>{output.name || `输出 ${index + 1}`}</strong>
            <button
              className="is-danger"
              onClick={() =>
                onChange(
                  outputs.filter((_, current) => current !== index),
                )
              }
              type="button"
            >
              删除
            </button>
          </div>

          <label className="runner-field">
            <span>名称</span>
            <input
              aria-label={`输出 ${index + 1} 名称`}
              onChange={(event) =>
                update(index, { name: event.target.value })
              }
              value={output.name}
            />
          </label>

          <label className="runner-field">
            <span>发现方式</span>
            <select
              aria-label={`输出 ${index + 1} 发现方式`}
              onChange={(event) => {
                const type = event.target
                  .value as ProjectOutputDiscovery["type"];
                update(index, {
                  discovery: discoveryForType(type, output),
                  seed: type === "path" ? output.seed : "never",
                });
              }}
              value={output.discovery.type}
            >
              <option value="path">固定路径</option>
              <option value="glob">Glob 模式</option>
              <option value="manifest">Manifest</option>
              <option value="directory">目录扫描</option>
            </select>
          </label>

          <label className="runner-field">
            <span>
              {output.discovery.type === "path"
                ? "文件路径"
                : output.discovery.type === "glob"
                  ? "Glob 模式"
                  : output.discovery.type === "manifest"
                    ? "Manifest 路径"
                    : "扫描目录"}
            </span>
            <input
              aria-label={`输出 ${index + 1} 路径或模式`}
              onChange={(event) =>
                update(index, { runtimePath: event.target.value })
              }
              value={output.runtimePath}
            />
          </label>

          <div className="output-contract-inline">
            <label>
              <input
                checked={output.required}
                onChange={(event) =>
                  update(index, { required: event.target.checked })
                }
                type="checkbox"
              />
              必需输出
            </label>
            {output.discovery.type === "path" && (
              <label>
                <span>参考文件种子</span>
                <select
                  aria-label={`输出 ${index + 1} 参考文件策略`}
                  onChange={(event) =>
                    update(index, {
                      seed: event.target.value as ProjectOutputSpec["seed"],
                    })
                  }
                  value={output.seed}
                >
                  <option value="never">不复制</option>
                  <option value="copy-reference" disabled={!output.referenceFile}>
                    复制参考文件
                  </option>
                </select>
              </label>
            )}
          </div>

          {output.discovery.type !== "path" && (
            <div className="output-contract-grid">
              <label>
                <span>最少匹配</span>
                <input
                  aria-label={`输出 ${index + 1} 最少匹配`}
                  min={0}
                  onChange={(event) =>
                    updateDiscovery(index, {
                      minMatches: optionalInteger(event.target.value),
                    })
                  }
                  placeholder="1"
                  type="number"
                  value={output.discovery.minMatches ?? ""}
                />
              </label>
              <label>
                <span>最多匹配</span>
                <input
                  aria-label={`输出 ${index + 1} 最多匹配`}
                  min={0}
                  onChange={(event) =>
                    updateDiscovery(index, {
                      maxMatches: optionalInteger(event.target.value),
                    })
                  }
                  placeholder="不限"
                  type="number"
                  value={output.discovery.maxMatches ?? ""}
                />
              </label>
            </div>
          )}

          {output.discovery.type === "manifest" && (
            <label className="runner-field">
              <span>Manifest 键名</span>
              <input
                aria-label={`输出 ${index + 1} Manifest 键名`}
                onChange={(event) =>
                  updateDiscovery(index, {
                    key: event.target.value.trim() || undefined,
                  })
                }
                placeholder={output.name}
                value={output.discovery.key ?? ""}
              />
            </label>
          )}

          {output.discovery.type === "directory" && (
            <>
              <div className="output-contract-inline">
                <label>
                  <input
                    checked={output.discovery.recursive === true}
                    onChange={(event) =>
                      updateDiscovery(index, {
                        recursive: event.target.checked,
                      })
                    }
                    type="checkbox"
                  />
                  递归扫描
                </label>
              </div>
              <label className="runner-field">
                <span>包含模式</span>
                <input
                  aria-label={`输出 ${index + 1} 包含模式`}
                  onChange={(event) =>
                    updateDiscovery(index, {
                      include: event.target.value || undefined,
                    })
                  }
                  placeholder="**/*"
                  value={output.discovery.include ?? ""}
                />
              </label>
              <label className="runner-field">
                <span>排除模式</span>
                <input
                  aria-label={`输出 ${index + 1} 排除模式`}
                  onChange={(event) =>
                    updateDiscovery(index, {
                      exclude: event.target.value || undefined,
                    })
                  }
                  placeholder="tmp-*"
                  value={output.discovery.exclude ?? ""}
                />
              </label>
            </>
          )}
        </section>
      ))}
    </div>
  );
}
