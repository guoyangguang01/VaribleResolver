export function createDiagnosticsReport(options: {
  generatedAt?: string;
  appVersion: string;
  isPackaged: boolean;
  platform: NodeJS.Platform;
  arch: string;
  osRelease: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  softwareDirectory?: string | null;
  projectDirectory?: string | null;
  project?: {
    schemaVersion?: number;
    fileCount?: number;
    backupAvailable: boolean;
    lastRun?: {
      status?: string;
      exitCode?: number | null;
      durationMs?: number;
      outputStatus?: string;
      outputContracts?: number;
    } | null;
  } | null;
}): Record<string, unknown>;
