import type { ProjectInputOverride } from "./projectExecution.ts";

export const RUN_REQUEST_SCHEMA = "program-studio-run-request";
export const RUN_REQUEST_VERSION = 3;
export const LEGACY_RUN_REQUEST_VERSION = 2;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(
  value: unknown,
  field: string,
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${field} 必须是非空字符串。`);
  }
  return value;
}

function parseLegacyOverride(
  value: unknown,
  index: number,
): ProjectInputOverride {
  if (
    !isRecord(value) ||
    !isRecord(value.selector) ||
    typeof value.value !== "string"
  ) {
    throw new Error(`第 ${index + 1} 个覆盖项结构无效。`);
  }
  const selector = value.selector;
  if (selector.type === "parameter") {
    return {
      fileName: requiredString(
        selector.fileName,
        `overrides[${index}].selector.fileName`,
      ),
      parameterName: requiredString(
        selector.parameterName,
        `overrides[${index}].selector.parameterName`,
      ),
      value: value.value,
    };
  }
  throw new Error(
    `第 ${index + 1} 个覆盖选择器类型无效，应为 parameter。`,
  );
}

function parseQualifiedNameOverride(
  qualifiedName: string,
  value: unknown,
): ProjectInputOverride {
  if (typeof value !== "string") {
    throw new Error(
      `overrides["${qualifiedName}"] 必须是字符串。`,
    );
  }
  const separator = qualifiedName.lastIndexOf(".");
  if (separator <= 0 || separator === qualifiedName.length - 1) {
    throw new Error(
      `覆盖项名称“${qualifiedName}”无效，应为 文件名.参数名。`,
    );
  }
  return {
    fileName: requiredString(
      qualifiedName.slice(0, separator),
      `overrides["${qualifiedName}"] 的文件名`,
    ).trim(),
    parameterName: requiredString(
      qualifiedName.slice(separator + 1),
      `overrides["${qualifiedName}"] 的参数名`,
    ).trim(),
    value,
  };
}

export function parseRunRequest(
  payload: unknown,
): ProjectInputOverride[] {
  if (
    !isRecord(payload) ||
    payload.schema !== RUN_REQUEST_SCHEMA ||
    (payload.schemaVersion !== RUN_REQUEST_VERSION &&
      payload.schemaVersion !== LEGACY_RUN_REQUEST_VERSION)
  ) {
    throw new Error(
      `运行请求必须是 ${RUN_REQUEST_SCHEMA} v${RUN_REQUEST_VERSION} JSON。`,
    );
  }
  if (payload.schemaVersion === LEGACY_RUN_REQUEST_VERSION) {
    if (!Array.isArray(payload.overrides)) {
      throw new Error(
        `运行请求 v${LEGACY_RUN_REQUEST_VERSION} 的 overrides 必须是数组。`,
      );
    }
    return payload.overrides.map(parseLegacyOverride);
  }
  if (!isRecord(payload.overrides)) {
    throw new Error(
      `运行请求 v${RUN_REQUEST_VERSION} 的 overrides 必须是对象。`,
    );
  }
  return Object.entries(payload.overrides).map(([qualifiedName, value]) =>
    parseQualifiedNameOverride(qualifiedName, value),
  );
}
