export function expandProjectDirectoryMacro(
  value: string,
  projectDirectory: string,
): string;

export function expandRuntimePathMacros(
  value: string,
  directories?: {
    projectDirectory?: string | null;
    softwareDirectory?: string | null;
  },
): string;

export function createProjectRunWorkspace(
  projectDirectory: string,
): Promise<{ path: string }>;

export function prepareProjectRunWorkspace(
  runDirectory: string,
  options?: {
    softwareDirectory?: string;
  },
): Promise<{ path: string }>;
