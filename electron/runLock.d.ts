export function acquireProjectRunLock(
  projectDirectory: string,
  options?: { purpose?: string },
): Promise<{
  token: string;
  lockPath: string;
  release(): Promise<void>;
}>;
