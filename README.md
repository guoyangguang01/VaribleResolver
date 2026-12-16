# Program Studio

Program Studio 是一个 Electron 桌面客户端，用于把本机文件导入为自包含工程，管理程序输入、参数定位、程序执行和输出提取。

## 功能

- 专业桌面工作台布局：左侧资源/参数树、中间源码编辑器、右侧参数属性/启动配置/定位规则检查器，以及默认折叠的底部运行输出，可拖拽调整。
- 亮色、暗色和跟随系统三种主题，编辑器与界面主题同步。
- 通过系统文件选择器读取本机文件内容，并统一复制到工程的固定 `files/` 目录。
- 支持将 `.awc`（ZIP 容器）导入为 Program Studio 工程，保留参数方向、类型、默认值、模块和定位坐标。
- 支持将普通工程导出为 `.pspkg` 单文件工程包；导入后解包为标准工程目录，再按现有流程打开。
- 导入文件不保留来源路径，文件名在工程内大小写不敏感唯一。
- 自动、固定长度、分段、起始列、整行、多行、不定行、JSON、XML 和模式匹配等定位模式。
- 参数树按模块和输入/输出分类，属性面板支持文本、数值、布尔和路径四种参数类型。
- 输入参数支持 `@文件主名[In].参数名` 引用，文件主名不含扩展名；同一逻辑输入可同步写入多个文件。
- 支持手动添加不关联文件的自由输入/输出参数；自由输入用于启动参数替换，自由输出可引用绑定输出或手动赋值。
- 选中文本后可通过编辑器右键菜单添加输入或输出参数。
- 编辑文件引起跨行位移时，已定位参数会自动更新行号；目标被删除时显示定位失效。
- 运行程序前自动保存工程定义，并在固定 `run/` 工作区中写入输入、启动程序和提取输出。
- 提供无界面的工程执行工具，可按参数名覆盖输入、执行程序并返回本次输出。
- 桌面客户端直接启动本机程序，并展示标准输出、标准错误、退出码和耗时。
- 启动配置可选超时时间；运行中可取消，超时或取消后清理子进程树。
- 标准输出和标准错误达到 1 MB 上限时在结果中明确标记为已截断。
- 输出发现支持固定路径、Glob、Manifest 和受控目录扫描，并校验 `required`、最少/最多匹配数。
- 检查器提供“输出契约”页签，可直接编辑发现方式、路径/模式、必需性和匹配数量。
- 支持保存和加载目录式工程：独立保存启动配置、参数配置和所有引用文件。
- 手动保存只更新当前工程目录，不回写来源文件；另存为创建新的自包含工程。
- 原位保存通过临时目录替换，并保留一份 `.program-studio-backup` 上一版本备份；另存为会复制源工程中的二进制和辅助资源。
- 已保存工程可在“工程”菜单中一键恢复上一版本备份。
- “视图 → 导出诊断信息”可生成本地 JSON 报告，包含版本、平台、软件目录和当前工程运行摘要，不上传数据。
- 支持原位保存和另存为，并在关闭客户端或替换当前工程前提示未保存更改。
- 内置基于 `fa1` 参考工程的完整示例，包含 153 个参数、6 个模块和 9 个固定文件。
- 数据仅在本机客户端处理，不上传服务器。

## 启动客户端

```bash
npm install
npm run dev
```

`npm run dev` 会启动 Vite 开发服务器并打开 Electron 桌面窗口。

客户端启动后会自动打开仓库中的 `default-project`。需要根据 `testData` 重新生成默认工程时运行：

```bash
npm run default:create
```

## 导入 AWC

在工具栏点击“导入 AWC”，选择 `.awc` 文件后，客户端会读取压缩包中的：

- `hdc.xml`：参数名称、方向、类型和默认值。
- `GSP/GSP.xml`：启动程序、启动参数和工作目录。
- `GSP/*.config`：每个模块产生的文件及其参数行列定位。
- 生成的 CCL、CSE、Python、Workbench 脚本和文本资源。

转换结果会作为未保存工程打开。确认参数后使用“保存”或“另存为”创建自包含工程目录。转换器会把 AWC 的 `GSP/`、`result/` 和资源路径改为 `#UCW_PRJ_DIR#/files/...`，避免保留制作机器的绝对路径。AWC 中的预览图片和二进制结果不参与参数工程定义，运行程序会按转换后的输出路径重新生成。

详细转换规则见 [AWC 导入](docs/awc-import.md)。

## 工程包

工具栏提供“导入工程包”和“导出工程包”：

- 导出前会自动保存当前工程。
- `.pspkg` 是 ZIP 容器，根目录包含 `package.json` 工程包元数据。
- 工程包保留文本、二进制资源、嵌套目录和空目录。
- `run/` 和 `.git/` 不会进入工程包。
- 导入时必须选择解包位置；客户端会创建独立工程目录并解包，然后用普通工程目录加载，不直接从压缩包编辑或运行。

二进制资源会随工程目录保留并用于程序运行，但当前编辑器只直接展示参数清单中的文本绑定文件。

详细格式见 [工程包](docs/project-package.md)。

常用快捷键：

- `Ctrl+N`：新建空白工程
- `Ctrl+O`：导入文件
- `Ctrl+Shift+O`：打开工程
- `Ctrl+S`：保存工程并更新已修改的来源文件
- `Ctrl+Shift+S`：另存为，不修改来源文件
- `Ctrl+Enter`：添加输入参数
- `Ctrl+Shift+Enter`：运行程序

构建前端资源后启动客户端：

```bash
npm run client
```

生成 Windows 安装包和便携版：

```bash
npm run package
```

只生成未安装的应用目录：

```bash
npm run package:dir
```

## 测试

```bash
npm test
npm run test:ui
```

UI 测试直接启动 Electron，覆盖桌面路径读写、工程打开保存和本机程序执行。

## 工程执行工具

`project:run` 读取目录式工程，按 `文件名.参数名` 复合主键覆盖输入值，为本次执行创建独立运行工作区并输出 JSON 报告。工程定义和来源文件不会作为本次运行的可写目标。

源码环境可以直接调用：

```bash
npm run project:run -- \
  --project "D:\Projects\MyProject" \
  --set "CFX1.入口温度=550" \
  --set "case.求解时间=20" \
  --set "自由参数.材料=steel"
```

安装或解压后的 Program Studio 也支持相同调用。存在 `--project`、`--set`、`--request` 或 `--help` 参数时，程序以无窗口 CLI 模式运行；否则正常打开桌面客户端。

```powershell
& "C:\Program Files\Program Studio\Program Studio.exe" `
  --project "D:\Projects\MyProject" `
  --set "CFX1.入口温度=550" `
  --set "自由参数.材料=steel"
```

外部程序可以读取标准输出的 JSON 报告，并以进程退出码判断结果：`0` 成功、`1` 参数或工程错误、`2` 程序启动失败或非零退出、`3` 超时、`4` 取消、`5` 输出契约失败。报告当前为 `schemaVersion: 4`，包含 `outputContracts` 和 `outputStatus`。

`--set` 可以重复传入。文件名可以带扩展名，也可以省略。需要一次提交多个覆盖值时，使用标准运行请求文件：

```json
{
  "schema": "program-studio-run-request",
  "schemaVersion": 3,
  "overrides": {
    "CFX1.入口温度": "550",
    "case.ccl.求解时间": "20",
    "自由参数.材料": "steel"
  }
}
```

```bash
npm run project:run -- \
  --project "D:\Projects\MyProject" \
  --request run-request.json
```

- 只处理请求中指定的覆盖目标，不扫描或写回未覆盖输入。
- 参数主键是 `文件名 + 参数名`；不同文件允许使用相同参数名。
- 当前只支持 v3 请求：使用 `文件名.参数名` 全限定名称作为 `overrides` 对象键。
- 输出本次实际覆盖值、程序运行结果和本次提取到的输出参数值。
工程生成时会复制绑定文件，并把启动参数中的文件路径映射到工程定义。执行工具再把工程定义复制到固定 `run/` 目录，每次运行前清空并覆盖上一次运行内容。

## 工程目录

工程不是单个配置文件，而是一个完整目录：

```text
MyProject/
  project.json
  launch.json
  parameters.json
  outputs.json
  files/
    CFX1.ccl
    workbench.wbjn
  run/
    project.json
    launch.json
    parameters.json
    outputs.json
    parameter-values-before.json
    parameter-values-after.json
    files/
```

- `project.json`：工程名称、版本、模块清单以及 `files/{path, roles}` 文件清单。
- `launch.json`：启动方式、程序路径、参数、工作目录和环境变量。
- `parameters.json`：输入/输出参数、类型、默认值、单位、备注及定位配置。
- `outputs.json`：参考输出文件、实际运行路径、必需性和 seed 策略。
- `files/`：工程引用的文本文件及二进制资源；新导入文件默认平铺，已有嵌套目录在保存时保留。
- `run/`：本机当前运行状态，不属于可分发的工程定义；每次运行前整体覆盖。
- `run/parameter-values-before.json` 和 `run/parameter-values-after.json`：分别记录每个输入、输出参数在运行前后的值、错误和运行状态。

工程定义只支持当前 `schemaVersion: 5`。参考输出默认 `seed: "never"`，不会作为运行时输出复制。

路径参数和工程文本可以保留两个彼此独立的路径宏：

- `#UCW_PRJ_DIR#`：只在运行时替换为当前 `run/` 工程工作区的绝对路径。
- `#UCW_EXE_DIR#`：只在运行时替换为 Program Studio 可执行文件所在目录的绝对路径；便携版取便携程序所在目录。

工程配置本身不会固化为本机路径，软件路径也不会被误当作工程路径处理。

## 文档

- [程序启动与参数绑定指南](docs/program-launcher.md)
- [AWC 导入](docs/awc-import.md)
- [工程包](docs/project-package.md)
- [定位策略规格](docs/locator-strategies.md)
- [参数定位规则与扩展指南](docs/variable-localization-rules.md)
- [行定位自动重定位方案](docs/line-relocation-plan.md)
