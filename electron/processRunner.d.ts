import type {
  ProjectProgramRequest,
  ProjectProgramResult,
  ProjectRunTargetRequest,
} from "../src/lib/projectExecution";

export function expandEnvironmentVariables(
  value: string,
  environment: Record<string, string | undefined>,
): string;

export function resolveProgramPath(
  program: string,
  options?: {
    platform?: string;
    environment?: Record<string, string | undefined>;
    cwd?: string;
  },
): Promise<string | null>;

export function checkRunTargets(
  request: ProjectRunTargetRequest,
): Promise<void>;

export function runProgram(
  request: ProjectProgramRequest,
): Promise<ProjectProgramResult>;
