export function createDiagnosticsReport(options) {
  return {
    schema: "program-studio-diagnostics",
    schemaVersion: 1,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    app: {
      version: options.appVersion,
      packaged: options.isPackaged === true,
    },
    runtime: {
      platform: options.platform,
      arch: options.arch,
      osRelease: options.osRelease,
      electron: options.electronVersion,
      chrome: options.chromeVersion,
      node: options.nodeVersion,
    },
    paths: {
      softwareDirectory: options.softwareDirectory ?? null,
      projectDirectory: options.projectDirectory ?? null,
    },
    project: options.project ?? null,
  };
}
