export function expandEnvironmentVariables(
  value: string,
  environment?: Record<string, string | undefined>,
  platform?: NodeJS.Platform,
): string;

export function programCandidatePaths(
  program: string,
  options?: {
    platform?: NodeJS.Platform;
    environment?: Record<string, string | undefined>;
    cwd?: string;
  },
): string[];

export function resolveProgramPath(
  program: string,
  options?: {
    platform?: NodeJS.Platform;
    environment?: Record<string, string | undefined>;
    cwd?: string;
  },
): Promise<string | null>;

export function resolveSoftwareDirectory(options?: {
  platform?: NodeJS.Platform;
  environment?: Record<string, string | undefined>;
  execPath?: string;
}): string;

export function normalizeNativeDirectory(
  directory: string,
  platform?: NodeJS.Platform,
): string;
import type { ChildProcess } from "node:child_process";


export function terminateProcessTree(
  child: ChildProcess,
  platform?: NodeJS.Platform,
): void;
