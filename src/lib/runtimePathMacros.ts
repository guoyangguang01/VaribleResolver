export const PROJECT_DIRECTORY_MACRO = "#UCW_PRJ_DIR#";
export const SOFTWARE_DIRECTORY_MACRO = "#UCW_EXE_DIR#";

export interface RuntimePathDirectories {
  projectDirectory?: string | null;
  softwareDirectory?: string | null;
}

function nativeDirectory(directory: string): string {
  return directory.includes("\\")
    ? directory.replace(/\//g, "\\")
    : directory.replace(/\\/g, "/");
}

export function expandRuntimePathMacros(
  value: string,
  directories: RuntimePathDirectories,
): string {
  let result = value;
  if (directories.projectDirectory) {
    result = result.replaceAll(
      PROJECT_DIRECTORY_MACRO,
      nativeDirectory(directories.projectDirectory),
    );
  }
  if (directories.softwareDirectory) {
    result = result.replaceAll(
      SOFTWARE_DIRECTORY_MACRO,
      nativeDirectory(directories.softwareDirectory),
    );
  }
  return result;
}

export function hasRuntimePathMacro(value: string): boolean {
  return (
    value.includes(PROJECT_DIRECTORY_MACRO) ||
    value.includes(SOFTWARE_DIRECTORY_MACRO)
  );
}
