import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  expandEnvironmentVariables,
  normalizeNativeDirectory,
  programCandidatePaths,
  resolveSoftwareDirectory,
} from "../electron/platform.js";

test("expands Windows environment variables case-insensitively", () => {
  assert.equal(
    expandEnvironmentVariables(
      "%AWP_ROOT195%/Framework/bin/RunWB2.exe",
      { awp_root195: "D:\\ANSYS" },
      "win32",
    ),
    "D:\\ANSYS/Framework/bin/RunWB2.exe",
  );
  assert.throws(
    () =>
      expandEnvironmentVariables(
        "%MISSING_ROOT%/runner.exe",
        {},
        "win32",
      ),
    /环境变量未设置：MISSING_ROOT/,
  );
});

test("expands POSIX environment variables case-sensitively", () => {
  assert.equal(
    expandEnvironmentVariables(
      "$SOLVER_ROOT/bin/solver --date +%Y%m%d --case ${CASE_ROOT}/case.ccl",
      { SOLVER_ROOT: "/opt/solver", CASE_ROOT: "/data/case" },
      "linux",
    ),
    "/opt/solver/bin/solver --date +%Y%m%d --case /data/case/case.ccl",
  );
  assert.throws(
    () =>
      expandEnvironmentVariables(
        "$solver_root/bin/solver",
        { SOLVER_ROOT: "/opt/solver" },
        "linux",
      ),
    /环境变量未设置：solver_root/,
  );
});

test("builds platform-specific program candidates", () => {
  assert.deepEqual(
    programCandidatePaths("solver", {
      platform: "win32",
      cwd: "C:\\work",
      environment: {
        PATH: "C:\\Bin;D:\\Tools",
        PATHEXT: ".EXE;.CMD",
      },
    }),
    [
      "C:\\Bin\\solver",
      "C:\\Bin\\solver.EXE",
      "C:\\Bin\\solver.CMD",
      "D:\\Tools\\solver",
      "D:\\Tools\\solver.EXE",
      "D:\\Tools\\solver.CMD",
    ],
  );
  assert.deepEqual(
    programCandidatePaths("solver", {
      platform: "linux",
      cwd: "/work",
      environment: { PATH: "/usr/local/bin:/usr/bin" },
    }),
    ["/usr/local/bin/solver", "/usr/bin/solver"],
  );
});

test("resolves software directories for portable Windows and Linux AppImage", () => {
  assert.equal(
    resolveSoftwareDirectory({
      platform: "win32",
      execPath: "C:\\Temp\\Program Studio.exe",
      environment: { PORTABLE_EXECUTABLE_DIR: "E:\\Portable" },
    }),
    "E:\\Portable",
  );
  assert.equal(
    resolveSoftwareDirectory({
      platform: "linux",
      execPath: "/tmp/.mount_studio/program-studio",
      environment: { APPIMAGE: "/opt/program-studio/ProgramStudio.AppImage" },
    }),
    "/opt/program-studio",
  );
  assert.equal(
    resolveSoftwareDirectory({
      platform: "linux",
      execPath: "/opt/program-studio/bin/program-studio",
      environment: {},
    }),
    "/opt/program-studio/bin",
  );
});

test("normalizes runtime directory separators by platform", () => {
  assert.equal(
    normalizeNativeDirectory("C:/Program Files/Studio", "win32"),
    "C:\\Program Files\\Studio",
  );
  assert.equal(
    normalizeNativeDirectory("/opt/program studio", "linux"),
    "/opt/program studio",
  );
});
