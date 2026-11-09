// Preloaded only in the selected test-file children. A spawned fixture that inherits execArgv
// but is not itself a test file under the layer's root emits nothing.
import path from "node:path";
import { performance } from "node:perf_hooks";
import { writeSync } from "node:fs";
import { FILE_TIMING_EVENT_SCHEMA, FILE_TIMING_PREFIX } from "./quick-layer-runtime.mjs";

const token = process.env.AP_LW_TEST_FILE_TIMING_TOKEN;
const root = process.env.AP_LW_TEST_FILE_TIMING_ROOT;
if (token && root && process.argv[1]) {
  const relative = path.relative(root, path.resolve(process.argv[1]));
  if (!relative.startsWith("..") && !path.isAbsolute(relative) && /\.test\.(?:ts|mjs|js)$/.test(relative)) {
    const file = relative.split(path.sep).join("/");
    // exit listeners cannot wait for asynchronous pipe writes. Each small record is synchronous,
    // and start is the process time origin, not the later instant when this preload ran.
    const write = (event, extra = {}) => writeSync(1, `${FILE_TIMING_PREFIX}${JSON.stringify({ schema: FILE_TIMING_EVENT_SCHEMA, token, file, event,
      at: event === "start" ? performance.timeOrigin : performance.timeOrigin + performance.now(), ...extra })}\n`);
    write("start");
    // CPU is this process's lifetime user/system use, including startup, not its wall time
    // and not any separately spawned fixture's CPU. No fs hook or test operation changes.
    process.once("exit", exitCode => write("end", { exitCode, selfCpuMicroseconds: process.cpuUsage() }));
  }
}
