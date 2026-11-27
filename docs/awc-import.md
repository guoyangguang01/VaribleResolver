# AWC 导入

Program Studio 将 `.awc` 视为 ZIP 容器，在内存中读取文本条目并转换为当前 `schemaVersion: 5` 工程，不执行压缩包内的脚本。

## 输入结构

转换器识别以下 AWC 内容：

| 路径 | 用途 |
|---|---|
| `hdc.xml` | 参数全名、方向、数据类型和默认值 |
| `GSP/GSP.xml` | 启动程序、启动参数、工作目录和模板文件清单 |
| `GSP/*.config` | 模块参数及其在生成文件中的行列定位 |
| 模板生成文件 | CCL、CSE、Python、Workbench 和文本输出文件 |
| `GSP/` 下其他文本脚本 | 运行时引用的辅助脚本 |
| `Resources/` 下文本文件 | 工程输入资源 |

支持压缩包带一层顶层目录。条目路径包含 `..`、文本单文件超过 32 MB、文本总量超过 64 MB，或文本条目超过 2000 个时会拒绝导入。

## 参数映射

- `hdc.xml` 的 `Direction="Input"` 或 `"Output"` 转换为参数方向。
- `String`、`Int64`、`Bool` 和 `File` 分别映射为文本、数值、布尔和路径参数。
- 模块名来自 `GSP/*.config` 文件名，例如 `CFX1[In].config` 对应 `CFX1[In]`。
- 行列定位使用 1-based 行号和 0-based 列号，越界列号按该行末尾截断，与原 AWC 定位行为一致。
- `@模块[In].参数` 转换为 Program Studio 输入引用。
- 不关联生成文件的 `自由参数` 转换为 AWC 自由输入或输出。

## 路径与文件

AWC 生成文件可能包含制作机器的绝对路径。导入时会把下列位置统一映射到工程的 `files/` 目录：

```text
#UCW_PRJ_DIR#\GSP\...    -> #UCW_PRJ_DIR#\files\...
#UCW_PRJ_DIR#\result\... -> #UCW_PRJ_DIR#\files\...
#UCW_RES_DIR#\...        -> #UCW_PRJ_DIR#\files\...
```

替换路径后，参数定位坐标会同步重算。`#UCW_EXE_DIR#` 保留为软件目录宏，不会被改写为工程目录。

当前工程文件模型只封装文本文件。AWC 中的 PNG 等预览或历史结果会跳过，运行时由程序重新生成；输出文本会进入 `outputs.json`。

## 保存

导入完成后工程处于未保存状态。保存动作会写出 `project.json`、`launch.json`、`parameters.json`、`outputs.json` 和 `files/`，之后即可使用桌面运行器或 `project:run`。
