# Program Studio 工程包

`.pspkg` 是 Program Studio 工程的单文件 ZIP 封装。工程包只用于传输和归档；导入后会解包为普通工程目录，后续编辑、保存和运行都针对该目录。

## 包结构

```text
MyProject.pspkg
  package.json
  project.json
  launch.json
  parameters.json
  outputs.json
  files/
  assets/
  ...
```

`package.json` 是工程包元数据，不替代工程目录中的 `project.json`：

```json
{
  "schema": "program-studio-project-package",
  "schemaVersion": 1,
  "name": "MyProject",
  "projectSchemaVersion": 5,
  "createdAt": "2026-11-27T00:00:00.000Z",
  "fileCount": 13
}
```

## 导出

导出前客户端会先保存当前工程。导出内容包括工程目录中的全部普通文件、二进制资源、嵌套目录和空目录。

以下内容不会打包：

- `run/`
- `.git/`
- 导出目标 `.pspkg` 文件本身

符号链接不会被跟随，工程目录中存在符号链接时导出会失败。

## 导入

导入分两步：

1. 选择 `.pspkg` 文件并校验 `package.json`、当前工程版本和必要工程文件。
2. 选择解包位置，创建 `<工程名>/` 目录并完整解包。

解包成功后，客户端将该目录作为普通工程打开。导入不会直接从 ZIP 读取参数或运行程序。

如果同名工程目录已经存在，导入会停止，不会覆盖原目录。

当前开发阶段只支持最新工程包格式和最新工程 `schemaVersion: 5`。旧工程包、旧工程版本或其他工程版本会在解包前被拒绝，不提供迁移或兼容模式。

## 资源说明

工程包会完整保留二进制资源。当前参数编辑器处理的是 `project.json` 清单中的文本文件；未绑定为参数编辑目标的二进制资源仍会随目录保存，并可用于程序运行。

工程包当前限制为最多 5000 个条目、解压后最多 256 MB，并拒绝绝对路径、父目录跳转和符号链接。
