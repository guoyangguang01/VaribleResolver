import assert from "node:assert/strict";
import test from "node:test";
import { createDesktopExecutionAdapter } from "./desktopExecutionAdapter.ts";

test("desktop execution forwards timeout and cancels by request id", async () => {
  let receivedRequest: Record<string, unknown> | null = null;
  let resolveRun: ((result: Record<string, unknown>) => void) | null = null;
  let cancelledId: string | null = null;
  let listedRequest: Record<string, unknown> | null = null;
  const api = {
    runProgram: (request: Record<string, unknown>) => {
      receivedRequest = request;
      return new Promise((resolve) => {
        resolveRun = resolve;
      });
    },
    cancelProgram: async (requestId: string) => {
      cancelledId = requestId;
      resolveRun?.({
        status: "cancelled",
        exitCode: null,
        signal: null,
        error: "程序运行已取消。",
        stdout: "",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
        durationMs: 12,
      });
      return true;
    },
    listFiles: async (request: Record<string, unknown>) => {
      listedRequest = request;
      return ["files/a.csv", "files/nested/b.csv"];
    },
    readFiles: async () => [
      {
        path: "C:\\run\\files\\report.txt",
        content: "result = 17\n",
      },
    ],
  } as unknown as ProgramStudioApi;
  const adapter = createDesktopExecutionAdapter(api, {
    writableRoot: "/run",
  });
  const controller = new AbortController();
  const pending = adapter.runProgram({
    mode: "direct",
    program: "/opt/solver",
    args: [],
    timeoutMs: 1500,
    signal: controller.signal,
  });

  assert.ok(receivedRequest);
  assert.equal(receivedRequest.timeoutMs, 1500);
  assert.equal(typeof receivedRequest.requestId, "string");
  controller.abort();
  const result = await pending;

  assert.equal(cancelledId, receivedRequest.requestId);
  assert.equal(result.status, "cancelled");

  assert.deepEqual(
    await adapter.listFiles?.({ root: "/run", recursive: true }),
    ["files/a.csv", "files/nested/b.csv"],
  );
  assert.deepEqual(listedRequest, { root: "/run", recursive: true });
  await assert.rejects(
    () =>
      adapter.listFiles?.({ root: "/outside", recursive: true }) ??
      Promise.resolve([]),
    /路径不在生成工程内/,
  );
  assert.deepEqual(await adapter.readFile("/run/files/report.txt"), {
    path: "/run/files/report.txt",
    content: "result = 17\n",
  });
});
