export function verifyWindowsReleaseArtifacts(options: {
  outputDirectory: string;
  version: string;
  minimumBytes?: number;
}): Promise<{
  version: string;
  files: Array<{ path: string; relativePath: string; size: number }>;
}>;
